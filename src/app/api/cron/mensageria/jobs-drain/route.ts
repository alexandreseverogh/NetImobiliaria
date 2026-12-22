import { NextRequest, NextResponse } from 'next/server'
import { drainJobs } from '@/lib/mensageria/jobs'
import { verifyCronSecret } from '@/lib/security/cronAuth'

export const dynamic = 'force-dynamic'

/**
 * POST /api/cron/mensageria/jobs-drain
 * Rede de segurança da fila de jobs do Mensageria (mensageria.jobs, E2): drena o que ficou
 * pendente quando a drenagem imediata não rodou (processo reiniciado, falha, backoff vencido).
 * Chamado a cada minuto pelo feed-cron-scheduler. Protegido por CRON_SECRET.
 */
export async function POST(request: NextRequest) {
  const secret = request.headers.get('x-cron-secret')
  if (!verifyCronSecret(secret)) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }
  const result = await drainJobs({ batch: 50 })
  return NextResponse.json({ success: true, ...result })
}
