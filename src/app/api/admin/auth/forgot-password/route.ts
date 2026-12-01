import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/database/connection';
import bcrypt from 'bcryptjs';
import { logAuditEvent } from '@/lib/audit/auditLogger';
import { isLoginBlocked, registerFailedLogin } from '@/lib/security/rate-limiter';

/**
 * API DE "ESQUECI MINHA SENHA" — sem sessão prévia (usuário ainda na tela de login).
 *
 * Identifica o usuário por username/email + redefine a senha direto, sem fluxo de
 * e-mail/token (decisão de produto: o modal pede usuário + nova senha + confirmação).
 * Reaproveita o MESMO rate limiter do login (por IP) para não virar vetor de força
 * bruta, já que esta rota não exige nenhuma credencial válida para ser chamada.
 */
export async function POST(request: NextRequest) {
  try {
    const rateLimitResponse = await isLoginBlocked(request);
    if (rateLimitResponse) return rateLimitResponse;

    const { username, newPassword, confirmPassword } = await request.json();

    if (!username || typeof username !== 'string' || !username.trim()) {
      return NextResponse.json({ error: 'Informe o usuário ou e-mail de acesso' }, { status: 400 });
    }

    if (!newPassword || newPassword.length < 6) {
      return NextResponse.json({ error: 'A senha deve ter pelo menos 6 caracteres' }, { status: 400 });
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json({ error: 'As senhas não coincidem' }, { status: 400 });
    }

    const userResult = await pool.query(
      `SELECT id, nome, email, username, ativo FROM users WHERE username = $1 OR email = $1 LIMIT 1`,
      [username.trim()]
    );

    if (userResult.rows.length === 0) {
      await registerFailedLogin(request);
      return NextResponse.json({ error: 'Usuário não encontrado' }, { status: 404 });
    }

    const user = userResult.rows[0];

    if (!user.ativo) {
      await registerFailedLogin(request);
      return NextResponse.json({ error: 'Conta desativada' }, { status: 403 });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await pool.query(
      `UPDATE users
          SET password = $1,
              require_password_change = false,
              updated_at = NOW()
        WHERE id = $2`,
      [hashedPassword, user.id]
    );

    await logAuditEvent({
      userId: user.id,
      action: 'FORGOT_PASSWORD_RESET',
      resource: 'users',
      resourceId: user.id,
      details: { message: 'Senha redefinida via "Esqueci minha senha" na tela de login' },
      ipAddress: request.ip || 'unknown'
    });

    return NextResponse.json({
      success: true,
      message: 'Senha redefinida com sucesso. Faça login com a nova senha.'
    });
  } catch (error) {
    console.error('Erro ao redefinir senha (esqueci minha senha):', error);
    return NextResponse.json({ error: 'Erro ao processar redefinição de senha' }, { status: 500 });
  }
}
