import { NextRequest, NextResponse } from 'next/server'
import pool from '@/lib/database/connection'
import { verifyCronSecret } from '@/lib/security/cronAuth'

export const dynamic = 'force-dynamic'

/**
 * POST /api/cron/mensageria/housekeeping (decisão 4 de docs/PLANO_MENSAGERIA_ESCALA.md).
 * Retenção: remove eventos e jobs já processados com mais de 30 dias. Só o que terminou
 * (done/failed) é apagado; nada pendente é tocado.
 */
const RETENTION_DAYS = 30

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request.headers.get('x-cron-secret'))) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }
  const webhooks = await pool.query(
    `DELETE FROM mensageria.webhook_inbox
      WHERE status = 'done' AND processed_at < now() - ($1::int * interval '1 day')`,
    [RETENTION_DAYS],
  )
  const jobs = await pool.query(
    `DELETE FROM mensageria.jobs
      WHERE status IN ('done','failed') AND processed_at < now() - ($1::int * interval '1 day')`,
    [RETENTION_DAYS],
  )
  return NextResponse.json({
    success: true,
    retentionDays: RETENTION_DAYS,
    webhookInboxRemoved: webhooks.rowCount ?? 0,
    jobsRemoved: jobs.rowCount ?? 0,
  })
}
