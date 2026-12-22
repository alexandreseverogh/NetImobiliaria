/**
 * Teste de carga LOCAL da ingestão do Mensageria (E1/E2 de docs/PLANO_MENSAGERIA_ESCALA.md).
 *
 * Passa pela função real ingestMessage(), com mensagens inbound de contatos sintéticos, e depois
 * drena a fila de jobs medindo o tempo. Usa um tenant de teste SEM o módulo Mensageria, então o
 * bot não roda e nenhuma chamada de LLM é feita. Nunca aponte para produção.
 *
 * Uso (na raiz do projeto, com o banco local no ar):
 *   npx ts-node -r tsconfig-paths/register scripts/load/ingest-load.ts [mensagens=500] [concorrencia=10]
 *
 * Ao final remove todos os dados que criou (prefixo de telefone 'LOAD').
 */
import { performance } from 'perf_hooks'
import pool from '@/lib/database/connection'
import { ingestMessage } from '@/lib/mensageria/ingest'
import { drainJobs } from '@/lib/mensageria/jobs'

const TENANT_ID = '11111111-2222-3333-4444-555555555555' // Teste RAG — sem módulo Mensageria (sem bot/LLM)
const PHONE_PREFIX = 'LOAD'

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
}

async function main() {
  const total = Number(process.argv[2] ?? 500)
  const concurrency = Number(process.argv[3] ?? 10)

  const { rows: inboxRows } = await pool.query(
    `SELECT id FROM mensageria.inboxes WHERE tenant_id = $1 AND is_active = true ORDER BY created_at LIMIT 1`,
    [TENANT_ID],
  )
  const inboxId: string = inboxRows[0]?.id
  if (!inboxId) throw new Error('Tenant de teste sem inbox ativa — crie uma inbox antes do teste.')

  console.log(`Carga: ${total} mensagens inbound, concorrência ${concurrency}, tenant de teste.`)

  // Contatos distintos: cada mensagem vem de um contato novo ou de um dos 50 contatos repetidos,
  // para medir também o caminho de contato existente (dedupe por telefone).
  const latencies: number[] = []
  let next = 0
  let errors = 0
  const started = performance.now()

  async function worker() {
    while (true) {
      const i = next++
      if (i >= total) return
      const phone = `${PHONE_PREFIX}${String(i % 50).padStart(8, '0')}`
      const t0 = performance.now()
      try {
        await ingestMessage({
          tenantId: TENANT_ID,
          inboxId,
          contact: { name: `Carga ${i % 50}`, phone },
          direction: 'inbound',
          senderType: 'contact',
          content: `mensagem de carga ${i}`,
          externalId: `LOAD-${Date.now()}-${i}`,
        })
      } catch {
        errors++
      }
      latencies.push(performance.now() - t0)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  const ingestSeconds = (performance.now() - started) / 1000

  const sorted = [...latencies].sort((a, b) => a - b)
  console.log('\n== Ingestão ==')
  console.log(`tempo total: ${ingestSeconds.toFixed(1)} s`)
  console.log(`vazão: ${(total / ingestSeconds).toFixed(1)} msg/s`)
  console.log(`latência p50: ${percentile(sorted, 50).toFixed(0)} ms | p95: ${percentile(sorted, 95).toFixed(0)} ms | p99: ${percentile(sorted, 99).toFixed(0)} ms`)
  console.log(`erros: ${errors}`)

  // Fila: os jobs de bot_reply foram criados pela ingestão; mede a drenagem.
  const { rows: queued } = await pool.query(
    `SELECT count(*)::int AS n FROM mensageria.jobs WHERE tenant_id = $1 AND status = 'pending'`,
    [TENANT_ID],
  )
  // As drenagens imediatas disparadas pela ingestão ainda podem estar rodando em segundo plano.
  // Espera a fila esvaziar (ou estourar 60 s) antes de medir a drenagem.
  const drainStart = performance.now()
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const { rows: left } = await pool.query(
      `SELECT count(*)::int AS n FROM mensageria.jobs WHERE tenant_id = $1 AND status IN ('pending','processing')`,
      [TENANT_ID],
    )
    if (left[0].n === 0) break
    // Drena o que sobrou (a drenagem em segundo plano pode ter pausado num job com retry adiado).
    await drainJobs({ batch: 200 })
    await new Promise((r) => setTimeout(r, 100))
  }
  const drainSeconds = (performance.now() - drainStart) / 1000
  const { rows: outcome } = await pool.query(
    `SELECT count(*) FILTER (WHERE status = 'done')::int AS done,
            count(*) FILTER (WHERE status = 'failed')::int AS failed,
            count(*) FILTER (WHERE status = 'pending' AND attempts > 0)::int AS retry
       FROM mensageria.jobs WHERE tenant_id = $1`,
    [TENANT_ID],
  )
  const o = outcome[0]
  console.log('\n== Fila de jobs ==')
  console.log(`jobs gerados pela ingestão: ${total}`)
  console.log(`pendentes logo após a ingestão: ${queued[0].n}`)
  console.log(`concluídos: ${o.done} | falhas: ${o.failed} | reagendados: ${o.retry}`)
  console.log(`fila esvaziada em ${drainSeconds.toFixed(1)} s após o fim da ingestão`)

  // Limpeza: remove apenas o que este teste criou.
  await pool.query(
    `DELETE FROM mensageria.jobs WHERE conversation_id IN (
       SELECT c.id FROM mensageria.conversations c JOIN mensageria.contacts k ON k.id = c.contact_id
        WHERE k.tenant_id = $1 AND k.phone LIKE $2)`,
    [TENANT_ID, `${PHONE_PREFIX}%`],
  )
  await pool.query(
    `DELETE FROM mensageria.conversations WHERE contact_id IN (
       SELECT id FROM mensageria.contacts WHERE tenant_id = $1 AND phone LIKE $2)`,
    [TENANT_ID, `${PHONE_PREFIX}%`],
  )
  await pool.query(`DELETE FROM mensageria.contacts WHERE tenant_id = $1 AND phone LIKE $2`, [TENANT_ID, `${PHONE_PREFIX}%`])
  console.log('\nDados de teste removidos.')
  await pool.end()
}

main().catch(async (err) => {
  console.error('Falha no teste de carga:', err)
  await pool.end().catch(() => {})
  process.exit(1)
})
