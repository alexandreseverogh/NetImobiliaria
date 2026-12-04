/**
 * GET /api/admin/campanhas/dashboard/ga4-audience
 *
 * Fase 6 (docs/PLANO_DASHBOARD_3_CAMADAS.md) — Audiência do site via GA4 Data API.
 * Nunca finge dado: `getGa4AudienceSummary` sempre devolve `available:false` com motivo
 * explícito quando falta website/Property ID/credencial da plataforma, ou quando a própria
 * API do Google falha (ex.: service account sem acesso à propriedade).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getTokenPayload } from '@/lib/auth/jwt-node';
import { getGa4AudienceSummary } from '@/lib/marketing/services/ga4Service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const payload = getTokenPayload(request);
    if (!payload?.tenantId) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    let clientId: string | null = searchParams.get('clientId');
    if (clientId === 'own' || clientId === 'segment' || clientId === 'all') clientId = null;
    const periodDays = Math.max(1, Math.min(365, parseInt(searchParams.get('period') || '30', 10)));

    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - (periodDays - 1));
    const iso = (d: Date) => d.toISOString().slice(0, 10);

    const result = await getGa4AudienceSummary(payload.tenantId, clientId, iso(start), iso(end));
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('GET /dashboard/ga4-audience error:', error);
    return NextResponse.json({ error: error.message || 'Erro ao buscar audiência GA4' }, { status: 500 });
  }
}
