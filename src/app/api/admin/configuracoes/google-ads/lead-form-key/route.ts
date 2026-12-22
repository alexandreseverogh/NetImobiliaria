import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import pool from '@/lib/database/connection';
import { getTokenPayload } from '@/lib/auth/jwt-node';

// Chave do webhook de Lead Form do Google Ads (POST /api/public/google-leads/webhook).
// Fica dentro de tenant_network_credentials.credentials, sem tocar nas demais credenciais.
// Só pode ser criada depois que a conta Google Ads do tenant estiver configurada.

async function googleRow(tenantId: string) {
  const { rows } = await pool.query(
    `SELECT tnc.id, tnc.credentials
       FROM public.tenant_network_credentials tnc
       JOIN public.ad_networks n ON n.id = tnc.network_id
      WHERE tnc.tenant_id = $1::uuid AND n.code = 'google'
      LIMIT 1`,
    [tenantId],
  );
  return rows[0] ?? null;
}

function webhookUrl(request: NextRequest): string {
  const base = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
  return `${base.replace(/\/$/, '')}/api/public/google-leads/webhook`;
}

function mask(key: string): string {
  return `${key.slice(0, 4)}${'•'.repeat(12)}${key.slice(-4)}`;
}

export async function GET(request: NextRequest) {
  const payload = getTokenPayload(request);
  if (!payload?.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await googleRow(payload.tenantId);
  const key: string | undefined = row?.credentials?.lead_form_webhook_key;
  return NextResponse.json({
    accountConfigured: !!row,
    hasKey: !!key,
    maskedKey: key ? mask(key) : null,
    webhookUrl: webhookUrl(request),
  });
}

/** Gera uma nova chave. A chave completa é devolvida só nesta resposta; depois fica mascarada. */
export async function POST(request: NextRequest) {
  const payload = getTokenPayload(request);
  if (!payload?.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await googleRow(payload.tenantId);
  if (!row) {
    return NextResponse.json(
      { error: 'Configure primeiro a conta Google Ads deste tenant.' },
      { status: 400 },
    );
  }

  const key = randomBytes(24).toString('hex');
  await pool.query(
    `UPDATE public.tenant_network_credentials
        SET credentials = jsonb_set(credentials, '{lead_form_webhook_key}', to_jsonb($2::text)),
            updated_at = now()
      WHERE id = $1`,
    [row.id, key],
  );
  return NextResponse.json({ key, maskedKey: mask(key), webhookUrl: webhookUrl(request) });
}

export async function DELETE(request: NextRequest) {
  const payload = getTokenPayload(request);
  if (!payload?.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await googleRow(payload.tenantId);
  if (row) {
    await pool.query(
      `UPDATE public.tenant_network_credentials
          SET credentials = credentials - 'lead_form_webhook_key', updated_at = now()
        WHERE id = $1`,
      [row.id],
    );
  }
  return NextResponse.json({ success: true });
}
