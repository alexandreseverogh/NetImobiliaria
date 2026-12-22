-- E2 do docs/PLANO_MENSAGERIA_ESCALA.md: fila genérica de jobs do Mensageria.
-- Tira o bot (LLM, lento e externo) do caminho da ingestão. Aditivo e idempotente.
-- Decisões: drenagem imediata após cada enfileiramento + cron de 1 min de segurança;
-- jobs 'done' são mantidos 30 dias (limpeza em E4/manutenção).

CREATE TABLE IF NOT EXISTS mensageria.jobs (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  conversation_id UUID,
  type            VARCHAR(40) NOT NULL,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          VARCHAR(12) NOT NULL DEFAULT 'pending',
  attempts        INTEGER NOT NULL DEFAULT 0,
  run_after       TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at       TIMESTAMPTZ,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at    TIMESTAMPTZ,
  CONSTRAINT jobs_status_check CHECK (status IN ('pending', 'processing', 'done', 'failed'))
);

-- Drenagem: só o que está pendente e pronto para rodar.
CREATE INDEX IF NOT EXISTS idx_mensageria_jobs_drain
  ON mensageria.jobs (run_after, created_at)
  WHERE status = 'pending';

-- Serialização por conversa: checa se já existe job em processamento para a mesma conversa.
CREATE INDEX IF NOT EXISTS idx_mensageria_jobs_conversation_active
  ON mensageria.jobs (conversation_id)
  WHERE status = 'processing';

-- Retenção e auditoria por tenant.
CREATE INDEX IF NOT EXISTS idx_mensageria_jobs_tenant_created
  ON mensageria.jobs (tenant_id, created_at);
