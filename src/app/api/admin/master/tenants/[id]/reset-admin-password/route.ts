import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/lib/auth/jwt';
import pool from '@/lib/database/connection';
import bcrypt from 'bcryptjs';

const DEFAULT_FIRST_ACCESS_PASSWORD = '123456';

/**
 * POST /api/admin/master/tenants/[id]/reset-admin-password
 * Redefine a senha do administrador (dono) do tenant para 123456 e exige a troca no próximo login.
 * O Master nunca define a senha: só dispara este reset.
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const token = request.cookies.get('admin_auth_token')?.value;
  const decoded = token ? await verifyToken(token) : null;

  if (!decoded || !decoded.is_system_role) {
    return NextResponse.json({ error: 'Acesso Master Requerido' }, { status: 403 });
  }

  const { id } = params;

  try {
    const ownerRes = await pool.query(
      'SELECT user_id FROM user_tenant_membership WHERE tenant_id = $1 AND is_owner = true',
      [id],
    );

    if (ownerRes.rows.length === 0) {
      return NextResponse.json({ error: 'Esta unidade não possui administrador responsável.' }, { status: 404 });
    }

    const hashed = await bcrypt.hash(DEFAULT_FIRST_ACCESS_PASSWORD, 10);
    await pool.query(
      `UPDATE users SET password = $1, require_password_change = true, updated_at = NOW() WHERE id = $2`,
      [hashed, ownerRes.rows[0].user_id],
    );

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error resetting tenant admin password:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
