-- E3 (docs/PLANO_MENSAGERIA_ESCALA.md): limite de envio por minuto por instância/número.
-- Padrão 20 msg/min, ajustável por tenant. Idempotente.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS mensageria_send_limit_per_min INTEGER NOT NULL DEFAULT 20;
