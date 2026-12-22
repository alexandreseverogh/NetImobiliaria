/**
 * Fila genérica de jobs do Mensageria (E2 de docs/PLANO_MENSAGERIA_ESCALA.md).
 *
 * Tira do caminho da ingestão o trabalho lento ou externo (hoje: a resposta do bot, que chama
 * o LLM). O enfileiramento é barato; a drenagem roda logo depois, em segundo plano, e um cron de
 * 1 minuto cobre o que sobrar (processo caiu, falha transitória).
 *
 * Garantias:
 * - Serialização por conversa: nunca dois jobs da mesma conversa rodam ao mesmo tempo, então a
 *   ordem das respostas dentro de uma conversa é preservada.
 * - Nada se perde: falha reagenda com backoff; após MAX_ATTEMPTS fica 'failed', visível.
 * - Travado recuperado: job em 'processing' há mais que LOCK_TIMEOUT_MIN volta a 'pending'.
 */
import pool from '@/lib/database/connection'
import { maybeRunBot } from '@/lib/mensageria/botAdapter'
import { executeOutbound, isOutboundDeferred } from '@/lib/mensageria/outbound'

const MAX_ATTEMPTS = 5
const LOCK_TIMEOUT_MIN = 5

export type MensageriaJobType = 'bot_reply' | 'send_outbound'

interface BotReplyPayload {
  botContext?: string | null
}

/**
 * Enfileira um job e dispara a drenagem em segundo plano. Nunca lança: falha ao enfileirar não
 * deve derrubar a ingestão (o cron não recupera um job que nem chegou a ser gravado, então o
 * erro é registrado para investigação).
 */
export async function enqueueJob(input: {
  tenantId: string
  conversationId: string | null
  type: MensageriaJobType
  payload?: BotReplyPayload
  /** true = o chamador interativo espera o job terminar (widget, teste do admin). */
  awaitCompletion?: boolean
}): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO mensageria.jobs (tenant_id, conversation_id, type, payload)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [input.tenantId, input.conversationId, input.type, JSON.stringify(input.payload ?? {})],
    )
  } catch (err) {
    console.error('[mensageria/jobs] falha ao enfileirar job', input.type, err)
    return
  }
  if (input.awaitCompletion) {
    await drainJobs({ batch: 20 }).catch((err) => console.error('[mensageria/jobs] drenagem falhou:', err))
    return
  }
  // Drenagem imediata, fora do caminho da requisição.
  setImmediate(() => {
    drainJobs({ batch: 20 }).catch((err) => console.error('[mensageria/jobs] drenagem falhou:', err))
  })
}

interface ClaimedJob {
  id: string
  tenant_id: string
  conversation_id: string | null
  type: MensageriaJobType
  payload: BotReplyPayload
  attempts: number
}

/**
 * Reivindica jobs prontos. Regras de seleção:
 * - run_after já chegou;
 * - no máximo UM job por conversa no lote (o mais antigo), e nenhuma conversa com job já em
 *   processamento: isso serializa respostas dentro da mesma conversa;
 * - FOR UPDATE SKIP LOCKED: duas drenagens concorrentes nunca pegam o mesmo job.
 */
async function claimJobs(batch: number): Promise<ClaimedJob[]> {
  const { rows } = await pool.query<ClaimedJob>(
    `UPDATE mensageria.jobs
        SET status = 'processing', locked_at = now(), attempts = attempts + 1
      WHERE id IN (
        SELECT x.id FROM mensageria.jobs x
         WHERE x.id IN (
           SELECT DISTINCT ON (j.conversation_id) j.id
             FROM mensageria.jobs j
            WHERE j.status = 'pending'
              AND j.run_after <= now()
              AND NOT EXISTS (
                SELECT 1 FROM mensageria.jobs p
                 WHERE p.conversation_id = j.conversation_id AND p.status = 'processing'
              )
            ORDER BY j.conversation_id, j.created_at, j.id
         )
         ORDER BY x.created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, tenant_id, conversation_id, type, payload, attempts`,
    [batch],
  )
  return rows
}

async function runJob(job: ClaimedJob): Promise<void> {
  if (job.type === 'send_outbound') {
    await executeOutbound(job as any)
    return
  }
  if (job.type === 'bot_reply') {
    if (!job.conversation_id) throw new Error('bot_reply sem conversation_id')
    await maybeRunBot(job.conversation_id, job.tenant_id, job.payload?.botContext ?? null)
    return
  }
  throw new Error(`tipo de job desconhecido: ${job.type}`)
}

export interface DrainResult {
  claimed: number
  done: number
  retry: number
  failed: number
}

/** Drena um lote de jobs prontos. Seguro para chamadas concorrentes (SKIP LOCKED). */
export async function drainJobs({ batch = 20 }: { batch?: number } = {}): Promise<DrainResult> {
  // Recupera jobs travados (processo caiu no meio) antes de reivindicar.
  await pool.query(
    `UPDATE mensageria.jobs
        SET status = 'pending', locked_at = NULL
      WHERE status = 'processing'
        AND locked_at < now() - ($1::int * interval '1 minute')`,
    [LOCK_TIMEOUT_MIN],
  )

  const jobs = await claimJobs(batch)
  const result: DrainResult = { claimed: jobs.length, done: 0, retry: 0, failed: 0 }

  for (const job of jobs) {
    try {
      await runJob(job)
      await pool.query(
        `UPDATE mensageria.jobs SET status = 'done', processed_at = now(), locked_at = NULL, last_error = NULL WHERE id = $1`,
        [job.id],
      )
      result.done++
    } catch (err: any) {
      // Limite de envio estourado: reagenda para o próximo minuto SEM gastar tentativa.
      if (isOutboundDeferred(err)) {
        await pool.query(
          `UPDATE mensageria.jobs
              SET status = 'pending', locked_at = NULL, attempts = attempts - 1,
                  run_after = now() + interval '60 seconds'
            WHERE id = $1`,
          [job.id],
        )
        result.retry++
        continue
      }
      const message = String(err?.message || err)
      console.error(`[mensageria/jobs] job ${job.id} (${job.type}) falhou (tentativa ${job.attempts}):`, message)
      if (job.attempts >= MAX_ATTEMPTS) {
        await pool.query(
          `UPDATE mensageria.jobs SET status = 'failed', processed_at = now(), locked_at = NULL, last_error = $2 WHERE id = $1`,
          [job.id, message.slice(0, 1000)],
        )
        result.failed++
      } else {
        // Backoff exponencial: 30s, 60s, 120s, 240s... teto de 1h.
        const delaySec = Math.min(30 * 2 ** (job.attempts - 1), 3600)
        await pool.query(
          `UPDATE mensageria.jobs
              SET status = 'pending', locked_at = NULL, last_error = $2,
                  run_after = now() + ($3::int * interval '1 second')
            WHERE id = $1`,
          [job.id, message.slice(0, 1000), delaySec],
        )
        result.retry++
      }
    }
  }
  return result
}
