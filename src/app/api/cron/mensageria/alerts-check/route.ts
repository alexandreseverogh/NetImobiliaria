import { NextRequest, NextResponse } from 'next/server'
import pool from '@/lib/database/connection'
import { verifyCronSecret } from '@/lib/security/cronAuth'
import { notifyAlert } from '@/lib/marketing/services/agentNotificador'
import { getRedisClient } from '@/lib/cache/redis-client'

export const dynamic = 'force-dynamic'

/**
 * POST /api/cron/mensageria/alerts-check (E6 de docs/PLANO_MENSAGERIA_ESCALA.md).
 * Verifica a saúde da fila e avisa pelo canal de alerta já existente (Slack + WhatsApp do Master).
 * Um mesmo alerta não se repete antes de 1 hora (controle no Redis; sem Redis, avisa a cada rodada).
 */
const LIMITS = {
  webhookPendingMin: 5,        // evento da Evolution parado na fila há mais de 5 min
  jobsFailedPerHour: 10,       // jobs em 'failed' na última hora acima de N
  outboundPendingMin: 10,      // envio parado como 'pending' há mais de 10 min
}

async function alreadySent(key: string): Promise<boolean> {
  const client = getRedisClient()
  if (!client) return false
  const set = await client.set(`mensageria:alert:${key}`, '1', 'EX', 3600, 'NX')
  return set === null // já existia → já avisado nesta hora
}

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request.headers.get('x-cron-secret'))) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }

  const [webhook, jobs, outbound] = await Promise.all([
    pool.query<{ n: number; oldest: number }>(
      `SELECT count(*)::int AS n,
              COALESCE(extract(epoch FROM now() - min(received_at)), 0)::int AS oldest
         FROM mensageria.webhook_inbox
        WHERE status = 'pending' AND received_at < now() - ($1::int * interval '1 minute')`,
      [LIMITS.webhookPendingMin],
    ),
    pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mensageria.jobs
        WHERE status = 'failed' AND processed_at > now() - interval '1 hour'`,
    ),
    pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mensageria.messages
        WHERE delivery_status = 'pending' AND created_at < now() - ($1::int * interval '1 minute')`,
      [LIMITS.outboundPendingMin],
    ),
  ])

  const problems: Array<{ key: string; text: string }> = []
  if (webhook.rows[0].n > 0) {
    problems.push({
      key: 'webhook-parado',
      text: `${webhook.rows[0].n} evento(s) do WhatsApp parado(s) na fila há mais de ${LIMITS.webhookPendingMin} min (o mais antigo há ${Math.round(webhook.rows[0].oldest / 60)} min).`,
    })
  }
  if (jobs.rows[0].n > LIMITS.jobsFailedPerHour) {
    problems.push({
      key: 'jobs-falhando',
      text: `${jobs.rows[0].n} jobs da Mensageria falharam na última hora (limite ${LIMITS.jobsFailedPerHour}).`,
    })
  }
  if (outbound.rows[0].n > 0) {
    problems.push({
      key: 'envio-parado',
      text: `${outbound.rows[0].n} mensagem(ns) presa(s) como "pending" há mais de ${LIMITS.outboundPendingMin} min — a fila de envio pode estar parada.`,
    })
  }

  const fired: string[] = []
  for (const p of problems) {
    if (await alreadySent(p.key)) continue
    await notifyAlert({
      campaignName: 'Mensageria (fila)',
      title: 'Alerta da fila de mensagens',
      description: p.text,
      confidence: 1,
    }).catch((err) => console.error('[mensageria/alerts-check] falha ao notificar:', err))
    fired.push(p.key)
  }

  return NextResponse.json({ success: true, problems: problems.map((p) => p.key), fired })
}
