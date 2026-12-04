-- ============================================================
-- FASE 0 — Plano "Dashboard 3 Camadas" (docs/PLANO_DASHBOARD_3_CAMADAS.md)
-- Arquivo: prisma/migration-2026-12-03-ga4-config.sql
-- Execução:
--   docker exec -i netimobiliaria-db psql -U postgres -d net_imobiliaria \
--     < prisma/migration-2026-12-03-ga4-config.sql
-- IDEMPOTENTE: pode ser re-executado sem efeitos colaterais
-- ============================================================

BEGIN;

-- ────────────────────────────────────────────────────────────
-- 1. tenants → ADD ga4_property_id TEXT
--    Property ID numérico da propriedade GA4 (ex: "123456789")
--    que o tenant já configurou no Google Analytics, apontando
--    pro website dele (tenants.website). Diferente do Measurement
--    ID (G-XXXXXXX, usado só no client-side gtag) — a GA4 Data
--    API, que esta plataforma consome pra LER dado, exige o
--    Property ID. website preenchido NÃO implica GA4 configurado.
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS ga4_property_id TEXT;

COMMENT ON COLUMN public.tenants.ga4_property_id IS
  'Property ID (numérico) da propriedade GA4 do tenant, usada pela GA4 Data API para ler
   sessões/audiência do website (tenants.website). Presença = hasGa4Configured() true.';

-- ────────────────────────────────────────────────────────────
-- 2. clientes → ADD ga4_property_id TEXT
--    Override por cliente, mesma cascata já usada em page_id/
--    pixel_id/instagram_actor_id: cliente > tenant quando
--    presente.
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS ga4_property_id TEXT;

COMMENT ON COLUMN public.clientes.ga4_property_id IS
  'Override por cliente do Property ID GA4 (ver tenants.ga4_property_id). Cascata:
   clientes.ga4_property_id > tenants.ga4_property_id.';

COMMIT;

-- ── Verificação pós-execução ──────────────────────────────────
SELECT '=== VERIFICAÇÃO migration-2026-12-03-ga4-config ===' AS info;

SELECT
  'tenants.ga4_property_id exists' AS check,
  COUNT(*) AS total_tenants,
  COUNT(ga4_property_id) AS com_ga4
FROM public.tenants;

SELECT
  'clientes.ga4_property_id exists' AS check,
  COUNT(*) AS total_clientes,
  COUNT(ga4_property_id) AS com_ga4
FROM public.clientes;

SELECT '=== FIM DA VERIFICAÇÃO ===' AS info;
