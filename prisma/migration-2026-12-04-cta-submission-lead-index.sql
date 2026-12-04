-- Índice para a consulta de leads de campanha (leadEvents.ts → cta_engagement).
-- A consulta filtra tenant_id + campaign_id = ANY(...) + lead_uuid IS NOT NULL + faixa de created_at.
-- O índice existente idx_cta_submission_tenant cobre só tenant_id + created_at: medido com
-- EXPLAIN ANALYZE, 877 de 909 linhas lidas eram descartadas pelo filtro de campanha/lead, e o
-- custo cresce com todo o histórico do tenant. Este índice parcial serve a consulta diretamente.
-- Idempotente. Aditivo (não altera nem remove nenhum índice existente).
CREATE INDEX IF NOT EXISTS idx_cta_submission_tenant_campaign_lead
  ON campanhasmarketingdigital."CtaSubmission" (tenant_id, campaign_id, created_at)
  WHERE lead_uuid IS NOT NULL;
