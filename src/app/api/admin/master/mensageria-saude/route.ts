import { NextRequest, NextResponse } from 'next/server'
import { verifyToken } from '@/lib/auth/jwt'
import { getMensageriaHealth } from '@/lib/mensageria/metrics'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/master/mensageria-saude
 * Saúde do Mensageria (E1 de docs/PLANO_MENSAGERIA_ESCALA.md): fila do webhook e latência de
 * ingestão. Só o Master acessa, pelo mesmo critério de evolution-alert.
 */
export async function GET(request: NextRequest) {
  const token = request.cookies.get('admin_auth_token')?.value
  const decoded = token ? await verifyToken(token) : null
  if (!decoded || !decoded.is_system_role) {
    return NextResponse.json({ error: 'Acesso Master Requerido' }, { status: 403 })
  }
  try {
    return NextResponse.json(await getMensageriaHealth())
  } catch (err: any) {
    console.error('[mensageria-saude]', err?.message)
    return NextResponse.json({ error: 'Falha ao consultar a saúde do Mensageria' }, { status: 500 })
  }
}
