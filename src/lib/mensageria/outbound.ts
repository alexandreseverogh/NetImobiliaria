/**
 * Envio de saída pela fila, com limite de taxa (E3 de docs/PLANO_MENSAGERIA_ESCALA.md).
 *
 * Quem envia (bot ou atendente) grava a mensagem como delivery_status='pending' e enfileira o
 * envio. O job chama o provedor depois, respeitando o limite de mensagens por minuto da instância.
 * Ao exceder o limite, o job é reagendado para o próximo minuto, sem gastar tentativa.
 *
 * Segredos (chave da API etc.) NUNCA vão para a fila: o job relê a configuração da inbox no
 * momento do envio. A fila guarda só o que é preciso para enviar (texto ou URL da mídia).
 *
 * Ordem: a fila serializa por conversa, então as mensagens de uma conversa saem na ordem certa.
 */
import pool from '@/lib/database/connection'
import { getRedisClient } from '@/lib/cache/redis-client'
import { sendWhatsAppMessage, sendWhatsAppMedia, sendWhatsAppAudio } from '@/lib/mensageria/channels/dispatch'

export type OutboundSpec =
  | { mode: 'text'; text: string }
  | { mode: 'media'; url: string; caption?: string; kind?: 'image' | 'document'; fileName?: string; mimetype?: string }
  | { mode: 'audio'; url: string }

/** Lançado quando o limite de envio da instância estourou. O drenador reagenda sem gastar tentativa. */
export class OutboundDeferred extends Error {
  constructor() {
    super('limite de envio por minuto atingido')
    this.name = 'OutboundDeferred'
  }
}

export function isOutboundDeferred(err: unknown): boolean {
  return err instanceof OutboundDeferred || (err as any)?.name === 'OutboundDeferred'
}

/**
 * Token de envio por instância e por minuto (janela fixa). Sem Redis, libera o envio: a falta de
 * Redis não pode parar a mensageria (mesma tolerância do restante do tempo real).
 */
async function consumeOutboundToken(tenantId: string, inboxId: string): Promise<boolean> {
  const client = getRedisClient()
  if (!client) return true
  const { rows } = await pool.query(
    `SELECT mensageria_send_limit_per_min AS lim FROM public.tenants WHERE id = $1::uuid`,
    [tenantId],
  )
  const limit = Number(rows[0]?.lim) || 20
  const minute = Math.floor(Date.now() / 60000)
  const key = `mensageria:out:${tenantId}:${inboxId}:${minute}`
  // Tempo limite: se o Redis não responder, o envio não pode ficar travado esperando.
  const withTimeout = <T,>(p: Promise<T>): Promise<T> =>
    Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('redis timeout')), 500))])
  try {
    const count = await withTimeout(client.incr(key))
    if (count === 1) withTimeout(client.expire(key, 120)).catch(() => {})
    return count <= limit
  } catch {
    return true
  }
}

/** Grava o status pendente e enfileira o envio. Chamado no lugar do envio síncrono. */
export async function enqueueOutbound(input: {
  tenantId: string
  conversationId: string
  messageId: string
  spec: OutboundSpec
}): Promise<void> {
  await pool.query(
    `UPDATE mensageria.messages SET delivery_status = 'pending' WHERE id = $1`,
    [input.messageId],
  )
  await pool.query(
    `INSERT INTO mensageria.jobs (tenant_id, conversation_id, type, payload)
     VALUES ($1, $2, 'send_outbound', $3::jsonb)`,
    [input.tenantId, input.conversationId, JSON.stringify({ messageId: input.messageId, spec: input.spec })],
  )
  // Drenagem imediata em segundo plano (import dinâmico evita dependência circular com jobs.ts).
  setImmediate(() => {
    import('@/lib/mensageria/jobs')
      .then((m) => m.drainJobs({ batch: 20 }))
      .catch((err) => console.error('[mensageria/outbound] drenagem falhou:', err))
  })
}

/** Executa um job de envio. Lança OutboundDeferred quando o limite estourou. */
export async function executeOutbound(job: { tenant_id: string; payload: any }): Promise<void> {
  const messageId: string = job.payload?.messageId
  const spec: OutboundSpec = job.payload?.spec
  if (!messageId || !spec) throw new Error('send_outbound sem messageId/spec')

  const { rows } = await pool.query(
    `SELECT c.id AS conversation_id, i.channel_type, i.id AS inbox_id, i.provider, i.config,
            COALESCE(ct.phone, ct.attributes->>'lid') AS phone
       FROM mensageria.messages m
       JOIN mensageria.conversations c ON c.id = m.conversation_id
       JOIN mensageria.inboxes i ON i.id = c.inbox_id
       JOIN mensageria.contacts ct ON ct.id = c.contact_id
      WHERE m.id = $1`,
    [messageId],
  )
  const conv = rows[0]
  if (!conv) throw new Error(`mensagem ${messageId} não encontrada`)

  if (conv.channel_type !== 'whatsapp' || !conv.config || !conv.phone) {
    await pool.query(`UPDATE mensageria.messages SET delivery_status = 'failed' WHERE id = $1`, [messageId])
    return
  }

  if (!(await consumeOutboundToken(job.tenant_id, conv.inbox_id))) throw new OutboundDeferred()

  const cfg = conv.config as any
  let result: { ok: boolean; externalId?: string; error?: string }
  if (spec.mode === 'text') {
    result = await sendWhatsAppMessage(conv.provider, cfg, conv.phone, spec.text, conv.conversation_id)
  } else if (spec.mode === 'audio') {
    result = await sendWhatsAppAudio(conv.provider, cfg, conv.phone, spec.url, conv.conversation_id)
  } else {
    result = await sendWhatsAppMedia(conv.provider, cfg, conv.phone, spec.url, spec.caption, conv.conversation_id, {
      kind: spec.kind,
      fileName: spec.fileName,
      mimetype: spec.mimetype,
    })
  }

  await pool.query(
    `UPDATE mensageria.messages
        SET delivery_status = $1, external_id = COALESCE($2, external_id)
      WHERE id = $3`,
    [result.ok ? 'sent' : 'failed', result.externalId ?? null, messageId],
  )
  if (!result.ok) console.error(`[mensageria/outbound] falha de envio (msg ${messageId}):`, result.error)
}
