/**
 * Métricas de saúde do Mensageria (E1 do docs/PLANO_MENSAGERIA_ESCALA.md).
 *
 * - Profundidade e idade da fila (mensageria.webhook_inbox) vêm direto do banco: são o
 *   estado real, valem para todos os processos.
 * - Latência de ingestão é um buffer circular em memória por processo. Não é agregado entre
 *   réplicas; serve para detectar degradação do processo que atende o painel.
 */
import pool from '@/lib/database/connection'

const LATENCY_WINDOW = 500
const latencies: number[] = []

/** Registra a duração de uma ingestão (ms). Chamado por ingestMessage. */
export function recordIngestLatency(ms: number): void {
  latencies.push(ms)
  if (latencies.length > LATENCY_WINDOW) latencies.shift()
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return Math.round(sorted[Math.max(0, idx)])
}

export interface MensageriaHealth {
  queue: {
    pending: number
    processing: number
    done24h: number
    failed: number
    failed1h: number
    oldestPendingSeconds: number | null
  }
  ingestLatency: {
    samples: number
    p50Ms: number | null
    p95Ms: number | null
  }
  generatedAt: string
}

export async function getMensageriaHealth(): Promise<MensageriaHealth> {
  const { rows } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE status = 'pending')                                   AS pending,
       count(*) FILTER (WHERE status = 'processing')                                AS processing,
       count(*) FILTER (WHERE status = 'done' AND processed_at >= now() - interval '24 hours') AS done24h,
       count(*) FILTER (WHERE status = 'failed')                                    AS failed,
       count(*) FILTER (WHERE status = 'failed' AND processed_at >= now() - interval '1 hour')  AS failed1h,
       EXTRACT(EPOCH FROM (now() - min(received_at) FILTER (WHERE status = 'pending')))::float AS oldest_pending_s
     FROM mensageria.webhook_inbox`,
  )
  const r = rows[0]
  const sorted = [...latencies].sort((a, b) => a - b)

  return {
    queue: {
      pending: Number(r.pending),
      processing: Number(r.processing),
      done24h: Number(r.done24h),
      failed: Number(r.failed),
      failed1h: Number(r.failed1h),
      oldestPendingSeconds: r.oldest_pending_s == null ? null : Math.round(Number(r.oldest_pending_s)),
    },
    ingestLatency: {
      samples: sorted.length,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
    },
    generatedAt: new Date().toISOString(),
  }
}
