/**
 * GET/PUT /api/admin/campanhas/settings/ga4
 *
 * Fase 6 (docs/PLANO_DASHBOARD_3_CAMADAS.md) — config de Google Analytics do tenant.
 * Escopo tenant-level nesta fase (override por cliente já existe em `clientes.
 * ga4_property_id` desde a Fase 0, mas sem UI própria ainda — fora de escopo).
 */
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/database/connection';
import { getTokenPayload } from '@/lib/auth/jwt-node';
import { requireAnyApiPermission } from '@/lib/auth/apiPermissions';
import { getGa4ServiceAccountEmail } from '@/lib/marketing/services/ga4Service';

const GA4_RESOURCES = ['configuracoes-campanhas', 'dados-empresa'];

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const payload = getTokenPayload(request);
    if (!payload?.tenantId) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }
    const { rows } = await pool.query(
      `SELECT website, ga4_property_id FROM public.tenants WHERE id = $1::uuid LIMIT 1`,
      [payload.tenantId],
    );
    const tenant = rows[0] || {};
    return NextResponse.json({
      website: tenant.website || '',
      ga4PropertyId: tenant.ga4_property_id || '',
      serviceAccountEmail: getGa4ServiceAccountEmail(),
    });
  } catch (error: any) {
    console.error('[settings/ga4] GET error:', error);
    return NextResponse.json({ error: 'Erro ao buscar configuração GA4' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const payload = getTokenPayload(request);
    if (!payload?.tenantId) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }
    const denied = await requireAnyApiPermission(request, GA4_RESOURCES, 'UPDATE');
    if (denied) return denied;

    const { ga4PropertyId } = (await request.json()) as { ga4PropertyId?: string };
    await pool.query(
      `UPDATE public.tenants SET ga4_property_id = $1, updated_at = NOW() WHERE id = $2::uuid`,
      [ga4PropertyId?.trim() || null, payload.tenantId],
    );
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[settings/ga4] PUT error:', error);
    return NextResponse.json({ error: 'Erro ao salvar configuração GA4' }, { status: 500 });
  }
}
