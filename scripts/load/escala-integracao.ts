import pool from '@/lib/database/connection'
import { enqueueOutbound } from '@/lib/mensageria/outbound'
import { drainJobs } from '@/lib/mensageria/jobs'
import { subscribeMensageriaEvents, publishMensageriaEvent, sseDiagnostics, acquireSseSlot, releaseSseSlot, MAX_SSE_PER_USER } from '@/lib/mensageria/realtime'

const T = 'f85bd520-5455-4c95-a93c-120b52fdfe6a' // Clinica Teste (sem inbox WhatsApp; dados de teste removidos ao final)
let fails = 0
const check = (ok: boolean, label: string) => { console.log(`${ok ? 'OK  ' : 'FALHA'} ${label}`); if (!ok) fails++ }

async function main() {
  const { rows: prev } = await pool.query(`SELECT mensageria_send_limit_per_min AS l FROM public.tenants WHERE id=$1`, [T])
  const prevLimit = prev[0].l
  let inboxId: string | null = null, contactId: string | null = null, convId: string | null = null
  try {
    // ── E3: limite de envio por instância ─────────────────────────────────────────────────
    await pool.query(`UPDATE public.tenants SET mensageria_send_limit_per_min = 2 WHERE id=$1`, [T])
    const ib = await pool.query(
      `INSERT INTO mensageria.inboxes (tenant_id,name,channel_type,provider,config,is_active)
       VALUES ($1,'TESTE ESCALA','whatsapp','evolution','{"apiUrl":"http://127.0.0.1:9","apiKey":"x","instance":"x"}'::jsonb,false) RETURNING id`, [T])
    inboxId = ib.rows[0].id
    const ct = await pool.query(
      `INSERT INTO mensageria.contacts (tenant_id,phone,attributes) VALUES ($1,'5500000000777','{}'::jsonb) RETURNING id`, [T])
    contactId = ct.rows[0].id
    const cv = await pool.query(
      `INSERT INTO mensageria.conversations (tenant_id,inbox_id,contact_id,status,handled_by_bot,unread_count)
       VALUES ($1,$2,$3,'open',false,0) RETURNING id`, [T, inboxId, contactId])
    convId = cv.rows[0].id
    const msgIds: string[] = []
    for (let i = 0; i < 4; i++) {
      const m = await pool.query(
        `INSERT INTO mensageria.messages (tenant_id,conversation_id,direction,sender_type,content,content_type,attachments,delivery_status,is_private)
         VALUES ($1,$2,'outbound','agent',$3,'text','[]'::jsonb,'sent',false) RETURNING id`, [T, convId, `teste ${i}`])
      msgIds.push(m.rows[0].id)
      await enqueueOutbound({ tenantId: T, conversationId: convId!, messageId: m.rows[0].id, spec: { mode: 'text', text: `teste ${i}` } })
    }
    // Cada drenagem pega 1 job por conversa (serialização). Espera a drenagem em segundo plano terminar.
    for (let i = 0; i < 6; i++) await drainJobs({ batch: 20 })
    await new Promise((r) => setTimeout(r, 4000))
    const { rows: st } = await pool.query(`SELECT delivery_status FROM mensageria.messages WHERE id = ANY($1::uuid[]) ORDER BY created_at`, [msgIds])
    const tried = st.filter((r) => r.delivery_status === 'failed').length
    const deferred = st.filter((r) => r.delivery_status === 'pending').length
    check(tried === 2, `E3: exatamente 2 envios tentados dentro do limite de 2/min (tentados=${tried})`)
    check(deferred === 2, `E3: os 2 excedentes ficaram pendentes, sem envio (pendentes=${deferred})`)
    const { rows: jb } = await pool.query(
      `SELECT attempts, status, run_after > now() AS adiado FROM mensageria.jobs WHERE conversation_id=$1 AND status='pending'`, [convId])
    check(jb.length === 2 && jb.every((j) => j.adiado && j.attempts === 0),
      `E3: excedentes reagendados para o próximo minuto SEM gastar tentativa (jobs=${jb.length}, tentativas=${jb.map((j) => j.attempts).join(',')})`)

    // ── E5: uma única conexão Redis de subscribe, fan-out interno ─────────────────────────
    const got: string[] = []
    const a = subscribeMensageriaEvents(T, (e) => got.push('a:' + e.type))
    const b = subscribeMensageriaEvents(T, (e) => got.push('b:' + e.type))
    await new Promise((r) => setTimeout(r, 300))
    const d1 = sseDiagnostics()
    check(d1.redisSubscriber === 1 && d1.tenantsSubscribed === 1, `E5: 2 ouvintes do mesmo tenant usam 1 conexão Redis (${JSON.stringify(d1)})`)
    publishMensageriaEvent(T, { type: 'conversation.updated', conversationId: 'x', patch: {} })
    await new Promise((r) => setTimeout(r, 400))
    check(got.includes('a:conversation.updated') && got.includes('b:conversation.updated'), `E5: evento chega aos 2 ouvintes (${got.join(',')})`)
    a?.unsubscribe(); b?.unsubscribe()
    await new Promise((r) => setTimeout(r, 200))
    check(sseDiagnostics().tenantsSubscribed === 0, `E5: sem ouvintes, o tenant deixa de ser assinado`)

    // ── E5: limite de conexões por usuário ────────────────────────────────────────────────
    let admitted = 0
    for (let i = 0; i < MAX_SSE_PER_USER + 2; i++) if (acquireSseSlot(T, 'user-teste')) admitted++
    check(admitted === MAX_SSE_PER_USER, `E5: limite por usuário respeitado (${admitted}/${MAX_SSE_PER_USER + 2} admitidas)`)
    for (let i = 0; i < admitted; i++) releaseSseSlot(T, 'user-teste')
  } finally {
    await pool.query(`UPDATE public.tenants SET mensageria_send_limit_per_min = $2 WHERE id=$1`, [T, prevLimit])
    if (convId) {
      await pool.query(`DELETE FROM mensageria.jobs WHERE conversation_id=$1`, [convId])
      await pool.query(`DELETE FROM mensageria.messages WHERE conversation_id=$1`, [convId])
      await pool.query(`DELETE FROM mensageria.conversations WHERE id=$1`, [convId])
    }
    if (contactId) await pool.query(`DELETE FROM mensageria.contacts WHERE id=$1`, [contactId])
    if (inboxId) await pool.query(`DELETE FROM mensageria.inboxes WHERE id=$1`, [inboxId])
    console.log(`limpeza ok (limite restaurado para ${prevLimit})`)
  }
  console.log(fails === 0 ? 'TODOS OS TESTES PASSARAM' : `${fails} FALHA(S)`)
  process.exit(fails === 0 ? 0 : 1)
}
main().catch((e) => { console.error(e); process.exit(1) })
