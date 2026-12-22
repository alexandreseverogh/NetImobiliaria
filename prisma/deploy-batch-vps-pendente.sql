-- LOTE DE DEPLOY VPS — tudo que NÃO foi aplicado na VPS desde 2026-11-06.
-- Aplicar em prod_db e staging_db ANTES de subir o código novo.
-- Ordem: a de cada arquivo abaixo (dependências internas já respeitadas).
-- PRÉ-REQUISITO: migration-2026-11-05-metric-catalog-tenant-client-cascade.sql deve já estar
-- na VPS (o seed de métricas de 11-06 depende dela). Confirmar antes de rodar.
BEGIN;

-- ===== migration-2026-11-06-parametros-imoveis-seed-all-tenants.sql =====
-- Fase 0 (regras configuráveis): todo tenant precisa de sua linha em parametros_imoveis.
-- Antes, o DistributionEngine caía em valores fixos no código quando a linha faltava (10 dos 12
-- tenants ativos não tinham linha). Esta migração cria a linha com os DEFAULTS da própria
-- tabela, então o comportamento de roteamento não muda para ninguém. Idempotente.
INSERT INTO public.parametros_imoveis (tenant_id)
SELECT t.id
  FROM public.tenants t
 WHERE NOT EXISTS (
   SELECT 1 FROM public.parametros_imoveis p WHERE p.tenant_id = t.id
 )
ON CONFLICT (tenant_id) DO NOTHING;

-- ===== migration-2026-11-06-seed-marketing-digital-metrics.sql =====
-- Catálogo de Métricas Dinâmico — seed das 19 métricas reais já curadas no ambiente local
-- para o segmento "Gestão de Marketing Digital" (slug: marketing-digital).
--
-- Rodar DEPOIS de migration-2026-11-05-metric-catalog-tenant-client-cascade.sql — depende das
-- colunas tenant_id/client_id e do índice parcial idx_smc_segment_unique já existirem (é o
-- arbiter do ON CONFLICT abaixo).
--
-- Idempotente: pode ser re-executado sem duplicar nem perder dado (replace por metric_key).
-- Resolve segment_id pelo SLUG (não por UUID literal) — mais seguro caso o segmento tenha sido
-- criado com um UUID diferente no banco do VPS.

INSERT INTO campanhasmarketingdigital.segment_metric_catalog
  (segment_id, metric_key, meta_field, label, unit, better_direction, chart_type, category,
   benchmark_key, action_type, is_kpi_card, sort_order, is_active)
SELECT ss.id, v.metric_key, v.meta_field, v.label, v.unit, v.better_direction, v.chart_type,
       v.category, v.benchmark_key, v.action_type, v.is_kpi_card, v.sort_order, true
  FROM public.system_segments ss
  JOIN (VALUES
    ('video_p25',               'video_p25_watched_actions',      'Reproduções 25% do vídeo',           'count',    'higher_is_better', 'bar',  'video',       NULL,         NULL,                            false, 0),
    ('post_engagement',         'actions',                        'Engajamentos com o post',             'count',    'higher_is_better', 'area', 'engajamento', NULL,         'post_engagement',               false, 1),
    ('reach',                   'reach',                          'Alcance',                              'count',    'higher_is_better', 'line', 'distribuicao',NULL,         NULL,                            false, 2),
    ('video_p95',               'video_p95_watched_actions',      'Reproduções 95% do vídeo',           'count',    'higher_is_better', 'bar',  'video',       NULL,         NULL,                            false, 3),
    ('video_avg_watch_time',    'video_avg_time_watched_actions',  'Tempo médio de reprodução do vídeo', 'count',    'higher_is_better', 'line', 'video',       NULL,         NULL,                            false, 4),
    ('quality_ranking',         'quality_ranking',                'Classificação de qualidade',          'score',    'higher_is_better', 'line', 'diagnostico', NULL,         NULL,                            false, 5),
    ('engagement_rate_ranking', 'engagement_rate_ranking',        'Classificação de engajamento',        'score',    'higher_is_better', 'line', 'diagnostico', NULL,         NULL,                            false, 6),
    ('conversion_rate_ranking', 'conversion_rate_ranking',        'Classificação de conversão',          'score',    'higher_is_better', 'line', 'diagnostico', NULL,         NULL,                            false, 7),
    ('view_content',            'actions',                        'Visualizações de conteúdo',           'count',    'higher_is_better', 'bar',  'conversoes',  NULL,         'omni_view_content',             false, 8),
    ('purchase_roas',           'purchase_roas',                  'ROAS de compras',                      'ratio',    'higher_is_better', 'line', 'conversoes',  NULL,         NULL,                            false, 9),
    ('subscribe',               'actions',                        'Assinaturas',                          'count',    'higher_is_better', 'bar',  'conversoes',  NULL,         'subscribe_total',               false, 10),
    ('submit_application',      'actions',                        'Inscrições enviadas',                  'count',    'higher_is_better', 'bar',  'conversoes',  NULL,         'submit_application_total',      false, 11),
    ('cost_per_lead',           'cost_per_action_type',           'Custo por lead',                       'currency', 'lower_is_better',  'line', 'conversoes',  'cpl_ideal',  'lead',                          true,  12),
    ('inline_link_clicks',      'inline_link_clicks',             'Cliques no link',                      'count',    'higher_is_better', 'bar',  'cliques',     NULL,         NULL,                            false, 13),
    ('inline_link_click_ctr',   'inline_link_click_ctr',          'CTR (taxa de cliques no link)',       'percent',  'higher_is_better', 'line', 'cliques',     NULL,         NULL,                            false, 14),
    ('website_purchase_roas',   'website_purchase_roas',          'ROAS de compras no site',             'ratio',    'higher_is_better', 'line', 'conversoes',  NULL,         NULL,                            false, 15),
    ('page_engagement',         'actions',                        'Engajamento com a Página',            'count',    'higher_is_better', 'bar',  'engajamento', NULL,         'page_engagement',               false, 16),
    ('cost_per_outbound_click', 'cost_per_outbound_click',        'Custo por clique de saída',           'currency', 'lower_is_better',  'line', 'cliques',     NULL,         NULL,                            false, 17),
    ('initiate_checkout',       'actions',                        'Finalizações de compra iniciadas',    'count',    'higher_is_better', 'bar',  'conversoes',  NULL,         'omni_initiated_checkout',       false, 18)
  ) AS v(metric_key, meta_field, label, unit, better_direction, chart_type, category, benchmark_key, action_type, is_kpi_card, sort_order)
    ON true
 WHERE ss.slug = 'marketing-digital'
ON CONFLICT (segment_id, metric_key) WHERE segment_id IS NOT NULL DO UPDATE SET
  meta_field = EXCLUDED.meta_field, label = EXCLUDED.label, unit = EXCLUDED.unit,
  better_direction = EXCLUDED.better_direction, chart_type = EXCLUDED.chart_type,
  category = EXCLUDED.category, benchmark_key = EXCLUDED.benchmark_key,
  action_type = EXCLUDED.action_type, is_kpi_card = EXCLUDED.is_kpi_card,
  sort_order = EXCLUDED.sort_order, is_active = true, updated_at = now();

-- ===== migration-2026-11-07-efficiency-bands.sql =====
-- Faixas de eficiência do cross-insights e fator de "CPL bom" (plano REGRAS_CONFIGURAVEIS §4.1).
-- Antes estavam escritos no código (0,6 / 1 / 1,5 / 0,85). Valores iguais aos que o código usava.
-- Idempotente.

INSERT INTO public.system_benchmarks (segment_id, metric_key, metric_label, value, unit, description)
SELECT s.id, v.k, v.label, v.val, 'ratio', v.descr
FROM public.system_segments s
CROSS JOIN (VALUES
  ('efficiency_good_max', 'Eficiência: limite de "ótimo"', 0.6::numeric,
   'Índice CPL ÷ CPL crítico abaixo disto é ótimo (verde). Valor atual do código: 0,6.'),
  ('efficiency_warn_max', 'Eficiência: limite de "atenção"', 1.0::numeric,
   'Índice CPL ÷ CPL crítico abaixo disto é atenção (âmbar); igual ou acima é crítico. Valor atual: 1.'),
  ('efficiency_bar_max', 'Eficiência: escala da barra', 1.5::numeric,
   'Índice acima disto preenche a barra inteira. Valor atual do código: 1,5.'),
  ('good_cpl_factor', 'Fator de "CPL bom"', 0.85::numeric,
   'CPL abaixo de ideal × este fator é considerado bom na inteligência de segmento. Valor atual: 0,85.')
) AS v(k, label, val, descr)
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_benchmarks b
  WHERE b.segment_id = s.id AND b.metric_key = v.k AND b.network_id IS NULL
);

-- ===== migration-2026-11-07-parametros-imoveis-permissions.sql =====
-- Corrige permissões da feature parametros_imoveis (id 54).
-- A rota /api/admin/parametros/imoveis exige READ (GET) e UPDATE (PUT), mas a feature só tinha
-- 'execute' para o perfil 42. Resultado: administradores de tenant recebiam 403 ao salvar a
-- chave PIX (a tela mostrava o erro e nada era persistido).
-- Idempotente: pode ser executada mais de uma vez.

INSERT INTO permissions (feature_id, action)
SELECT 54, a FROM (VALUES ('read'), ('update')) AS v(a)
ON CONFLICT (feature_id, action) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.role_id, p.id
FROM (VALUES (42), (47)) AS r(role_id)
JOIN permissions p ON p.feature_id = 54 AND p.action IN ('read', 'update')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- ===== migration-2026-11-07-rules-core.sql =====
-- Fase 2 — Núcleo de regras (docs/PLANO_REGRAS_CONFIGURAVEIS.md §2.2).
-- Aditiva e idempotente. Nenhum consumidor usa estas chaves ainda: zero mudança de comportamento.

-- 1) Tabela de regras de decisão por segmento (§2.2.2). Vazia até a migração dos consumidores.
CREATE TABLE IF NOT EXISTS public.segment_decision_rules (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  segment_id        uuid NOT NULL REFERENCES public.system_segments(id) ON DELETE CASCADE,
  rule_key          varchar(60) NOT NULL,
  is_active         boolean NOT NULL DEFAULT true,
  priority          integer NOT NULL DEFAULT 0,
  thresholds        jsonb NOT NULL DEFAULT '{}'::jsonb,
  confidence_base   numeric(4,2),
  confidence_slope  numeric(4,2),
  confidence_cap    numeric(4,2),
  action_type       varchar(40),
  requires_approval boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT segment_decision_rules_unique UNIQUE (segment_id, rule_key)
);

-- 2) Chaves numéricas novas em system_benchmarks, uma linha por segmento.
--    Só chaves cujo valor atual foi verificado no código, ou chaves novas sem consumidor.
INSERT INTO public.system_benchmarks (segment_id, metric_key, metric_label, value, unit, description)
SELECT s.id, v.k, v.label, v.val, v.unit, v.descr
FROM public.system_segments s
CROSS JOIN (VALUES
  ('cpl_critical_multiplier', 'Múltiplo do CPL crítico', 2.5::numeric, 'ratio', 'CPL acima de N vezes o ideal é crítico (DOWNSCALE). Valor atual do código: 2.5.'),
  ('realloc_window_days', 'Janela de realocação (dias)', 14::numeric, 'days', 'Janela de métricas para avaliar realocação. Valor atual do código: 14.'),
  ('realloc_circuit_threshold', 'Propostas BACKFIRED para desligar realocação', 3::numeric, 'count', 'Circuit breaker: N propostas BACKFIRED na janela desliga a sugestão. Valor atual: 3.'),
  ('realloc_circuit_window_days', 'Janela do circuit breaker (dias)', 90::numeric, 'days', 'Período de contagem do circuit breaker. Valor atual: 90.'),
  ('fit_public_weak_max', 'Fit máximo de lead fraco', 45::numeric, 'score', 'Fit abaixo disto indica ajuste de público. Novo, sem consumidor ainda.'),
  ('fit_queue_strong_min', 'Fit mínimo de lead forte', 65::numeric, 'score', 'Fit igual ou acima disto sobe na fila de atendimento. Novo, sem consumidor ainda.')
) AS v(k, label, val, unit, descr)
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_benchmarks b
  WHERE b.segment_id = s.id AND b.metric_key = v.k AND b.network_id IS NULL
);

-- ===== migration-2026-11-07-segment-required.sql =====
-- Segmento obrigatório para tenant (exceto Master Platform) e para cliente do tipo conta_gerenciada.
-- Consumidores PF (consumidor_pf) continuam sem segmento.
-- Decisões aprovadas em 2026-11-07. Idempotente.

-- 1) Preenchimento dos registros que hoje estão sem segmento.
UPDATE public.tenants
   SET segment_id = (SELECT id FROM public.system_segments WHERE slug = 'imobiliaria')
 WHERE id = 'c828d003-6213-4464-aa38-6c5d10a0aa9a' AND segment_id IS NULL;   -- Net Imobiliária

UPDATE public.clientes
   SET segment_id = (SELECT id FROM public.system_segments WHERE slug = 'marketing-digital')
 WHERE segment_id IS NULL AND tipo_cliente = 'conta_gerenciada'
   AND uuid IN ('f85178d9-88e5-42c4-8ee0-f829c1adff85',   -- Cliente Marcelo 1
                'da9f31ca-fe5e-49dc-8216-49d611d0ce24',   -- Cliente Marcelo 3
                'a3ad232d-9dad-4a85-9434-8b8336644f12',   -- Cliente de Marcelo
                'd1f06a24-c3d8-4104-9cd6-88122c0f0f52');  -- Frank Aguiar

UPDATE public.clientes
   SET segment_id = (SELECT id FROM public.system_segments WHERE slug = 'carros')
 WHERE uuid = '4fd85c83-b362-4597-850d-e7361f6e9359' AND segment_id IS NULL;  -- Old Cars

-- 2) Regras no banco. Master Platform é isento.
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_segment_required;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_segment_required
  CHECK (segment_id IS NOT NULL OR id = '00000000-0000-0000-0000-000000000001');

ALTER TABLE public.clientes DROP CONSTRAINT IF EXISTS clientes_segment_required;
ALTER TABLE public.clientes ADD CONSTRAINT clientes_segment_required
  CHECK (tipo_cliente <> 'conta_gerenciada' OR segment_id IS NOT NULL);

-- 3) Ajuste da regra de cliente: segmento obrigatório para TODO tipo, exceto consumidor_pf (decisão 2b).
ALTER TABLE public.clientes DROP CONSTRAINT IF EXISTS clientes_segment_required;
ALTER TABLE public.clientes ADD CONSTRAINT clientes_segment_required
  CHECK (tipo_cliente = 'consumidor_pf' OR segment_id IS NOT NULL);

-- ===== migration-2026-11-07-tenant-public-domain.sql =====
-- Domínio do site público de cada empresa (2026-11-07).
-- As rotas públicas (/api/public/corretor/*) descobrem a empresa pelo domínio da requisição.
-- Idempotente. Não preenche valores: cada empresa cadastra o próprio domínio no Master.

ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS public_domain VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS tenants_public_domain_key
  ON public.tenants (public_domain)
  WHERE public_domain IS NOT NULL;

-- ===== migration-2026-11-07-warn-cpl-factor.sql =====
-- Fator de alerta de CPL (decisão aprovada: 1,15). CPL > cpl_ideal × warn_cpl_factor = warn.
INSERT INTO public.system_benchmarks (segment_id, metric_key, metric_label, value, unit, description)
SELECT s.id, 'warn_cpl_factor', 'Fator de alerta de CPL', 1.15::numeric, 'ratio',
       'CPL acima de ideal × este fator dispara alerta (warn). Abaixo do crítico. Aprovado em 2026-11-07.'
FROM public.system_segments s
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_benchmarks b
  WHERE b.segment_id = s.id AND b.metric_key = 'warn_cpl_factor' AND b.network_id IS NULL
);

-- ===== migration-2026-11-08-audit-score-thresholds.sql =====
-- Cortes de score da auditoria (status ok/atenção/crítico) saíam do código.
-- Valores iguais aos que o código usava. Idempotente.
--   audit_score_ok_min    : score >= isto é "ok" (verde)            — era 70
--   audit_score_warn_min  : score >= isto é "atenção" (âmbar)        — era 45
--   audit_score_spend_warn_min : corte de atenção de "Eficiência de Verba" — era 40 (único corte diferente)

INSERT INTO public.system_benchmarks (segment_id, metric_key, metric_label, value, unit, description)
SELECT s.id, v.k, v.label, v.val, 'score', v.descr
FROM public.system_segments s
CROSS JOIN (VALUES
  ('audit_score_ok_min', 'Auditoria: corte de "saudável"', 70::numeric,
   'Score de auditoria a partir do qual a dimensão é considerada saudável (ok). Valor atual: 70.'),
  ('audit_score_warn_min', 'Auditoria: corte de "atenção"', 45::numeric,
   'Score de auditoria a partir do qual a dimensão está em atenção; abaixo disto é crítico. Valor atual: 45.'),
  ('audit_score_spend_warn_min', 'Auditoria: corte de atenção em Eficiência de Verba', 40::numeric,
   'Corte de atenção só da dimensão Eficiência de Verba (as demais usam o corte de atenção geral). Valor atual do código: 40.')
) AS v(k, label, val, descr)
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_benchmarks b
  WHERE b.segment_id = s.id AND b.metric_key = v.k AND b.network_id IS NULL
);

-- ===== migration-2026-11-08-audit-scoring-bands.sql =====
-- Faixas de pontuação da auditoria de campanhas (plano REGRAS_CONFIGURAVEIS — opção 2).
-- Substitui os números fixos de auditReportService (pesos, notas, faixas de CPL/desperdício/
-- funil/criativo, cortes de status). Seed com os valores atuais do código, por segmento.
-- Idempotente.
--
-- Modelo:
--   dimension  : dimensão do scorecard (performance, spend_efficiency, funnel_health,
--                tracking, creative), ou 'reference' (fallback de benchmark) / 'opportunity'.
--   rule_key   : conjunto de faixas dentro da dimensão (ex.: cpl_ratio, waste_pct).
--   sort_order : ordem de avaliação — a primeira faixa que casa vence.
--   comparison : lte | lt | gte | gt | any ('any' = faixa de fallback, sem limite).
--   bound_value: limite. Para razões (CPL ÷ ideal, CTR ÷ mínimo) é o múltiplo.
--   score      : nota (ou peso, corte de status, valor de referência, conforme rule_key).

CREATE TABLE IF NOT EXISTS campanhasmarketingdigital.audit_scoring_bands (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  segment_id  UUID NOT NULL REFERENCES public.system_segments(id) ON DELETE CASCADE,
  dimension   VARCHAR(40) NOT NULL,
  rule_key    VARCHAR(60) NOT NULL,
  sort_order  INTEGER NOT NULL,
  comparison  VARCHAR(4)  NOT NULL CHECK (comparison IN ('lte','lt','gte','gt','any')),
  bound_value NUMERIC(12,4),
  score       NUMERIC(8,2) NOT NULL,
  label       VARCHAR(200),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_bands_unique UNIQUE (segment_id, dimension, rule_key, sort_order),
  CONSTRAINT audit_bands_bound_ck CHECK (
    (comparison = 'any' AND bound_value IS NULL) OR (comparison <> 'any' AND bound_value IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_audit_bands_segment ON campanhasmarketingdigital.audit_scoring_bands (segment_id, rule_key);

INSERT INTO campanhasmarketingdigital.audit_scoring_bands
  (segment_id, dimension, rule_key, sort_order, comparison, bound_value, score, label)
SELECT s.id, v.dimension, v.rule_key, v.sort_order, v.comparison, v.bound_value, v.score, v.label
FROM public.system_segments s
CROSS JOIN (VALUES
  -- Referências de fallback (usadas só quando o benchmark do segmento não existe)
  ('reference','cpl_ideal',          1,'any',NULL::numeric, 50::numeric,  'CPL ideal de fallback'),
  ('reference','cpl_critical',       1,'any',NULL,          999,          'CPL crítico de fallback'),
  ('reference','ctr_min',            1,'any',NULL,          1.5,          'CTR mínimo de fallback'),
  ('reference','frequency_max',      1,'any',NULL,          3.5,          'Frequência máxima de fallback'),
  ('reference','hook_rate_critical', 1,'any',NULL,          8,            'Hook rate crítico de fallback'),

  -- Performance (CPL ÷ CPL ideal)
  ('performance','weight',          1,'any',NULL, 30,  'Peso da dimensão'),
  ('performance','status_ok_min',   1,'any',NULL, 70,  'Nota mínima para "saudável"'),
  ('performance','status_warn_min', 1,'any',NULL, 45,  'Nota mínima para "atenção"'),
  ('performance','base',            1,'any',NULL, 60,  'Sem dados suficientes'),
  ('performance','no_leads',        1,'any',NULL, 10,  'Gasto sem nenhum lead'),
  ('performance','cpl_ratio',       1,'lte',1,    90,  'CPL até o ideal'),
  ('performance','cpl_ratio',       2,'lte',1.5,  70,  'CPL ligeiramente acima do ideal'),
  ('performance','cpl_ratio',       3,'lte',2.5,  45,  'CPL em atenção'),
  ('performance','cpl_ratio',       4,'any',NULL, 20,  'CPL crítico'),

  -- Eficiência de verba (% do gasto em desperdício)
  ('spend_efficiency','weight',          1,'any',NULL, 25, 'Peso da dimensão'),
  ('spend_efficiency','status_ok_min',   1,'any',NULL, 70, 'Nota mínima para "saudável"'),
  ('spend_efficiency','status_warn_min', 1,'any',NULL, 40, 'Nota mínima para "atenção"'),
  ('spend_efficiency','base',            1,'any',NULL, 80, 'Sem dados de desperdício'),
  ('spend_efficiency','waste_pct',       1,'lte',0,    95, 'Nenhum desperdício'),
  ('spend_efficiency','waste_pct',       2,'lte',10,   80, 'Desperdício dentro do aceitável'),
  ('spend_efficiency','waste_pct',       3,'lte',25,   55, 'Desperdício recuperável'),
  ('spend_efficiency','waste_pct',       4,'lte',50,   30, 'Desperdício em risco alto'),
  ('spend_efficiency','waste_pct',       5,'any',NULL, 10, 'Desperdício crítico'),

  -- Saúde do funil (CTR, lead rate, conversão)
  ('funnel_health','weight',          1,'any',NULL, 20,   'Peso da dimensão'),
  ('funnel_health','status_ok_min',   1,'any',NULL, 70,   'Nota mínima para "saudável"'),
  ('funnel_health','status_warn_min', 1,'any',NULL, 45,   'Nota mínima para "atenção"'),
  ('funnel_health','base',            1,'any',NULL, 60,   'Sem dados suficientes'),
  ('funnel_health','weight_tof',      1,'any',NULL, 0.35, 'Peso do CTR (topo)'),
  ('funnel_health','weight_mof',      1,'any',NULL, 0.35, 'Peso do lead rate (meio)'),
  ('funnel_health','weight_bof',      1,'any',NULL, 0.30, 'Peso da conversão (fundo)'),
  ('funnel_health','ctr_ratio',       1,'gte',2,    100,  'CTR ≥ 2× o mínimo'),
  ('funnel_health','ctr_ratio',       2,'gte',1,    70,   'CTR ≥ mínimo'),
  ('funnel_health','ctr_ratio',       3,'gt', 0,    35,   'CTR abaixo do mínimo'),
  ('funnel_health','ctr_ratio',       4,'any',NULL, 50,   'Sem CTR'),
  ('funnel_health','lead_rate',       1,'gte',5,    100,  'Lead rate ≥ 5%'),
  ('funnel_health','lead_rate',       2,'gte',2,    70,   'Lead rate ≥ 2%'),
  ('funnel_health','lead_rate',       3,'gt', 0,    35,   'Lead rate abaixo de 2%'),
  ('funnel_health','lead_rate',       4,'any',NULL, 50,   'Sem lead rate'),
  ('funnel_health','conv_rate',       1,'gte',3,    100,  'Conversão ≥ 3%'),
  ('funnel_health','conv_rate',       2,'gte',1,    70,   'Conversão ≥ 1%'),
  ('funnel_health','conv_rate',       3,'gt', 0,    35,   'Conversão abaixo de 1%'),
  ('funnel_health','conv_rate',       4,'any',NULL, 50,   'Sem conversão'),

  -- Rastreamento (a nota vem do health check; fallback se não houver)
  ('tracking','weight',          1,'any',NULL, 15, 'Peso da dimensão'),
  ('tracking','status_ok_min',   1,'any',NULL, 70, 'Nota mínima para "saudável"'),
  ('tracking','status_warn_min', 1,'any',NULL, 45, 'Nota mínima para "atenção"'),
  ('tracking','fallback',        1,'any',NULL, 50, 'Sem health check disponível'),

  -- Saúde criativa (frequência e hook rate)
  ('creative','weight',          1,'any',NULL, 10,  'Peso da dimensão'),
  ('creative','status_ok_min',   1,'any',NULL, 70,  'Nota mínima para "saudável"'),
  ('creative','status_warn_min', 1,'any',NULL, 45,  'Nota mínima para "atenção"'),
  ('creative','base',            1,'any',NULL, 65,  'Sem métricas de criativo'),
  ('creative','weight_freq',     1,'any',NULL, 0.6, 'Peso da frequência'),
  ('creative','weight_hook',     1,'any',NULL, 0.4, 'Peso do hook rate'),
  ('creative','freq_ratio',      1,'lte',1,    90,  'Frequência dentro do máximo'),
  ('creative','freq_ratio',      2,'lte',1.5,  55,  'Frequência até 1,5× o máximo'),
  ('creative','freq_ratio',      3,'any',NULL, 20,  'Frequência saturada'),
  ('creative','hook_ratio',      1,'lte',0,    60,  'Sem hook rate'),
  ('creative','hook_ratio',      2,'gte',1.5,  90,  'Hook rate ≥ 1,5× o crítico'),
  ('creative','hook_ratio',      3,'gte',1,    60,  'Hook rate ≥ crítico'),
  ('creative','hook_ratio',      4,'any',NULL, 25,  'Hook rate abaixo do crítico'),

  -- Oportunidades
  ('opportunity','ctr_factor',   1,'any',NULL, 2,   'Múltiplo do CTR mínimo para a meta de oportunidade')
) AS v(dimension, rule_key, sort_order, comparison, bound_value, score, label)
ON CONFLICT (segment_id, dimension, rule_key, sort_order) DO NOTHING;

-- ===== migration-2026-11-08-audit-scoring-bands-thresholds.sql =====
-- Limiares de decisão de problemas/oportunidades da auditoria (complemento de
-- migration-2026-11-08-audit-scoring-bands). Valores atuais do código. Idempotente.

INSERT INTO campanhasmarketingdigital.audit_scoring_bands
  (segment_id, dimension, rule_key, sort_order, comparison, bound_value, score, label)
SELECT s.id, v.dimension, v.rule_key, v.sort_order, 'any', NULL, v.score, v.label
FROM public.system_segments s
CROSS JOIN (VALUES
  ('problem','trigger_min',          1, 50::numeric, 'Nota abaixo disto vira problema (tracking e criativo)'),
  ('problem','tracking_high_below',  1, 30::numeric, 'Nota de tracking abaixo disto é impacto alto'),
  ('problem','waste_high_brl',       1, 500::numeric,'Desperdício acima disto (R$) é impacto alto'),
  ('opportunity','tracking_below',   1, 80::numeric, 'Nota de tracking abaixo disto gera oportunidade')
) AS v(dimension, rule_key, sort_order, score, label)
ON CONFLICT (segment_id, dimension, rule_key, sort_order) DO NOTHING;

-- ===== migration-2026-11-09-audit-texts.sql =====
-- Textos e limites da auditoria por segmento.
-- Substitui números embutidos em auditReportService.ts (estimativas, limites de exibição,
-- faixas de LLA e de campanhas por cliente). Cada linha é um parâmetro de um segmento.
-- Estimativas usam min/max; limites de exibição usam só value_min.
-- Idempotente: cria a tabela se não existir e semeia os valores padrão para segmentos ativos
-- que ainda não os têm (ON CONFLICT DO NOTHING).

CREATE TABLE IF NOT EXISTS campanhasmarketingdigital.audit_text_settings (
  segment_id  UUID NOT NULL REFERENCES public.system_segments(id) ON DELETE CASCADE,
  param_key   VARCHAR(60) NOT NULL,
  value_min   NUMERIC(12,4) NOT NULL,
  value_max   NUMERIC(12,4),
  updated_at  TIMESTAMP NOT NULL DEFAULT now(),
  PRIMARY KEY (segment_id, param_key)
);

-- Valores padrão atuais (os mesmos que estavam fixos no código).
-- lead_gain_factor       : fração do CTR usada na estimativa de leads adicionais (0.8)
-- cpl_reduction          : redução estimada de CPL ao ativar MOF, em % (15–30)
-- tracking_gain          : eficiência estimada com tracking limpo, em % (10–20)
-- scale_gain             : escala estimada de leads com LLA, em % (40–80)
-- lla_range              : faixa de LLA sugerida, em % (1–3)
-- problem_dimensions     : quantas dimensões piores são avaliadas para problemas (5)
-- max_problems           : máximo de problemas exibidos (3)
-- max_opportunities      : máximo de oportunidades exibidas (3)
-- client_campaigns_top   : campanhas exibidas por cliente no ranking (2)
-- tenant_campaigns_top   : campanhas exibidas na empresa principal (3)
INSERT INTO campanhasmarketingdigital.audit_text_settings (segment_id, param_key, value_min, value_max)
SELECT s.id, p.param_key, p.value_min, p.value_max
FROM public.system_segments s
CROSS JOIN (VALUES
  ('lead_gain_factor',     0.8,  NULL::numeric),
  ('cpl_reduction',       15,    30),
  ('tracking_gain',       10,    20),
  ('scale_gain',          40,    80),
  ('lla_range',            1,     3),
  ('problem_dimensions',   5,  NULL::numeric),
  ('max_problems',         3,  NULL::numeric),
  ('max_opportunities',    3,  NULL::numeric),
  ('client_campaigns_top', 2,  NULL::numeric),
  ('tenant_campaigns_top', 3,  NULL::numeric)
) AS p(param_key, value_min, value_max)
WHERE s.is_active = true
ON CONFLICT (segment_id, param_key) DO NOTHING;

-- ===== migration-2026-11-10-insight-meta-whatsapp-signals.sql =====
-- Sinais de WhatsApp reportados pela Meta, gravados por dia/campanha no Insight.
-- Motivo: campanhas importadas (ou com CTA de WhatsApp direto) não passam pelo nosso rastreio,
-- então leads/CPL internos ficam zerados. Estes números vêm da própria Meta:
--   meta_link_clicks              = action_type 'link_click' (cliques no anúncio, incl. botão WhatsApp)
--   meta_conversations_started    = action_type 'onsite_conversion.messaging_conversation_started_7d'
-- Aditiva e idempotente: colunas novas com default 0, nada existente é alterado.

ALTER TABLE campanhasmarketingdigital."Insight"
  ADD COLUMN IF NOT EXISTS meta_link_clicks INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS meta_conversations_started INTEGER NOT NULL DEFAULT 0;

-- ===== migration-2026-11-10-unify-warn-threshold-40.sql =====
-- Unifica o corte de "atenção" (status_warn_min) em 40 em todas as dimensões da auditoria.
-- Antes: 45 em creative, funnel_health, performance e tracking; 40 em spend_efficiency.
UPDATE campanhasmarketingdigital.audit_scoring_bands
SET score = 40, updated_at = now()
WHERE rule_key = 'status_warn_min' AND score <> 40;

-- ===== migration-2026-11-11-ad-insights.sql =====
-- Métricas por ANÚNCIO e por dia (feedback real da Meta sobre cada criativo).
-- Tabela separada de "Insight" de propósito: "Insight" é agregado por campanha e é somado
-- pelos dashboards; gravar linhas por anúncio ali duplicaria os totais.
-- Aditiva e idempotente.
CREATE TABLE IF NOT EXISTS campanhasmarketingdigital."AdInsight" (
  id                      TEXT PRIMARY KEY,
  "adId"                  TEXT NOT NULL REFERENCES campanhasmarketingdigital."Ad"(id) ON DELETE CASCADE,
  "campaignId"            TEXT NOT NULL,
  "tenantId"              UUID,
  date                    DATE NOT NULL,
  impressions             INTEGER NOT NULL DEFAULT 0,
  reach                   INTEGER NOT NULL DEFAULT 0,
  clicks                  INTEGER NOT NULL DEFAULT 0,
  spend                   DOUBLE PRECISION NOT NULL DEFAULT 0,
  frequency               DOUBLE PRECISION NOT NULL DEFAULT 0,
  "messagingConversations" INTEGER NOT NULL DEFAULT 0,
  "qualityRanking"        TEXT,
  "engagementRateRanking" TEXT,
  "conversionRateRanking" TEXT,
  "videoViews3s"          INTEGER NOT NULL DEFAULT 0,
  "videoViewsP25"         INTEGER NOT NULL DEFAULT 0,
  "videoViewsP50"         INTEGER NOT NULL DEFAULT 0,
  "videoViewsP75"         INTEGER NOT NULL DEFAULT 0,
  "videoViewsP100"        INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "AdInsight_adId_date_key" UNIQUE ("adId", date)
);
CREATE INDEX IF NOT EXISTS "AdInsight_campaignId_date_idx" ON campanhasmarketingdigital."AdInsight" ("campaignId", date);

-- ===== mensageria.contact_profiles / public.lead_timeline / tenants (10/11) =====
-- 1) mensageria.contact_profiles: nome e foto do WhatsApp por número.
--    Se existir a antiga agenda_contacts com dados, copia antes de descartar.
CREATE TABLE IF NOT EXISTS mensageria.contact_profiles (
  tenant_id  UUID NOT NULL,
  phone      TEXT NOT NULL,
  name       TEXT,
  avatar_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, phone)
);
DO $$
BEGIN
  IF to_regclass('mensageria.agenda_contacts') IS NOT NULL THEN
    INSERT INTO mensageria.contact_profiles (tenant_id, phone, name, updated_at)
      SELECT tenant_id, phone, name, updated_at FROM mensageria.agenda_contacts
    ON CONFLICT (tenant_id, phone) DO NOTHING;
    DROP TABLE mensageria.agenda_contacts;
  END IF;
END $$;

-- 2) public.lead_timeline: referências do histórico do lead (sem conteúdo duplicado).
CREATE TABLE IF NOT EXISTS public.lead_timeline (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL,
  lead_uuid    UUID NOT NULL,
  tipo_origem  VARCHAR(30) NOT NULL,
  origem_id    TEXT NOT NULL,
  occurred_at  TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT lead_timeline_tipo_origem_valores
    CHECK (tipo_origem IN ('mensageria_message', 'atividade')),
  CONSTRAINT lead_timeline_unica_referencia
    UNIQUE (tipo_origem, origem_id)
);
CREATE INDEX IF NOT EXISTS idx_lead_timeline_lead
  ON public.lead_timeline (tenant_id, lead_uuid, occurred_at DESC);

-- 3) public.tenants: tipo de atividade que representa mensagens no histórico (opcional).
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS tipo_atividade_mensagem_id INTEGER
    REFERENCES public.tipos_atividade(id) ON DELETE SET NULL;


-- ===== migration-2026-11-12-ad-thumbnails.sql =====
-- Miniaturas dos criativos (lista) separadas das imagens originais (modal).
-- Aditiva e idempotente: nenhum dado existente é alterado.
ALTER TABLE campanhasmarketingdigital."Ad"
  ADD COLUMN IF NOT EXISTS thumbnails TEXT[] NOT NULL DEFAULT '{}';

-- ===== migration-2026-11-13-leads-dono-user.sql =====
-- Dono do lead (primeiro usuário que atua nele). Idempotente; backfill só nos leads com
-- atividade humana já registrada.
ALTER TABLE public.leads_staging
  ADD COLUMN IF NOT EXISTS dono_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leads_staging_dono_user
  ON public.leads_staging (dono_user_id)
  WHERE dono_user_id IS NOT NULL;

UPDATE public.leads_staging l
   SET dono_user_id = sub.usuario_id
  FROM (
    SELECT DISTINCT ON (lead_uuid) lead_uuid, usuario_id
      FROM public.atividades_lead
     WHERE origem = 'humano' AND usuario_id IS NOT NULL AND deleted_at IS NULL
     ORDER BY lead_uuid, created_at ASC
  ) sub
 WHERE l.lead_uuid = sub.lead_uuid
   AND l.dono_user_id IS NULL;

-- ===== migration-2026-11-14-temas.sql =====
-- ============================================================
-- CRM — Temas do ciclo de vendas (por tenant)
-- 2026-11-14
-- ============================================================
-- Ex.: imobiliária com "Venda de Imóveis" e "Aluguel de Imóveis" como temas.
-- Idempotente: pode rodar mais de uma vez.

-- 1. Tabela de temas, por tenant
CREATE TABLE IF NOT EXISTS public.temas (
  id          SERIAL PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  nome        VARCHAR(120) NOT NULL,
  ativo       BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_temas_tenant_nome_ativo
  ON public.temas (tenant_id, nome)
  WHERE ativo = true;

CREATE INDEX IF NOT EXISTS idx_temas_tenant
  ON public.temas (tenant_id);

-- 2. Tema do lead (nulo = lead sem tema, ex.: leads antigos)
ALTER TABLE public.leads_staging
  ADD COLUMN IF NOT EXISTS tema_id INTEGER REFERENCES public.temas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leads_staging_tema
  ON public.leads_staging (tema_id)
  WHERE tema_id IS NOT NULL;

-- 3. Item na sidebar: categoria "Configurações CRM" (id 25), abaixo de "Catálogo de Atividades"
INSERT INTO public.system_features
  (name, description, category_id, url, is_active, slug, sort_order, icon, created_at, updated_at)
SELECT
  'Temas do Ciclo de Vendas',
  'Cadastra os temas do ciclo de vendas do tenant (ex.: Venda de Imóveis, Aluguel de Imóveis) usados para filtrar o Kanban e a lista de leads',
  25,
  '/crm/config/temas',
  true,
  'crm-temas-config',
  2,
  'clipboarddocumentlisticon',
  NOW(),
  NOW()
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_features WHERE url = '/crm/config/temas'
);

-- 4. Permissions
INSERT INTO public.permissions (feature_id, action, description, requires_2fa, created_at)
SELECT sf.id, action.name, action.description, false, NOW()
FROM public.system_features sf
CROSS JOIN (VALUES
  ('read',   'Visualizar temas do ciclo de vendas'),
  ('write',  'Criar/editar temas do ciclo de vendas'),
  ('delete', 'Desativar temas do ciclo de vendas'),
  ('admin',  'Administração completa dos temas do ciclo de vendas')
) AS action(name, description)
WHERE sf.url = '/crm/config/temas'
  AND NOT EXISTS (
    SELECT 1 FROM public.permissions p WHERE p.feature_id = sf.id AND p.action = action.name
  );

-- 5. role_permissions — mesmos roles que já acessam o Catálogo de Atividades
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT DISTINCT src_rp.role_id, new_p.id
FROM public.permissions new_p
JOIN public.system_features new_sf ON new_sf.id = new_p.feature_id
  AND new_sf.url = '/crm/config/temas'
CROSS JOIN (
    SELECT DISTINCT rp.role_id
    FROM public.role_permissions rp
    JOIN public.permissions p ON p.id = rp.permission_id
    JOIN public.system_features sf ON sf.id = p.feature_id
      AND sf.url = '/crm/config/atividades'
) src_rp
WHERE NOT EXISTS (
    SELECT 1 FROM public.role_permissions x
    WHERE x.role_id = src_rp.role_id AND x.permission_id = new_p.id
);

-- 6. tenant_feature_overrides — provisiona para os tenants que já têm o Catálogo de Atividades
INSERT INTO public.tenant_feature_overrides (tenant_id, feature_id, is_active, created_at, updated_at)
SELECT DISTINCT src_tfo.tenant_id, new_sf.id, true, NOW(), NOW()
FROM public.tenant_feature_overrides src_tfo
JOIN public.system_features src_sf ON src_sf.id = src_tfo.feature_id
  AND src_sf.url = '/crm/config/atividades'
JOIN public.system_features new_sf ON new_sf.url = '/crm/config/temas'
WHERE NOT EXISTS (
    SELECT 1 FROM public.tenant_feature_overrides x
    WHERE x.tenant_id = src_tfo.tenant_id AND x.feature_id = new_sf.id
);

-- 7. Provisionamento explícito do tenant "Artemis9 - Testes"
INSERT INTO public.tenant_feature_overrides (tenant_id, feature_id, is_active, created_at, updated_at)
SELECT t.id, sf.id, true, NOW(), NOW()
FROM public.tenants t
JOIN public.system_features sf ON sf.url = '/crm/config/temas'
WHERE t.name = 'Artemis9 - Testes'
  AND NOT EXISTS (
    SELECT 1 FROM public.tenant_feature_overrides x
    WHERE x.tenant_id = t.id AND x.feature_id = sf.id
  );

-- ===== migration-2026-11-15-campaign-tema.sql =====
-- ============================================================
-- Campanha → Tema do ciclo de vendas
-- 2026-11-15
-- ============================================================
-- Tema definido na criação da campanha (wizard). Só é exigido/exibido quando o tenant
-- contratou o módulo de CRM; sem CRM a coluna fica sempre NULL.
-- Leads captados pela campanha herdam o tema (ver /api/crm/leads). Idempotente.

ALTER TABLE campanhasmarketingdigital."Campaign"
  ADD COLUMN IF NOT EXISTS tema_id INTEGER REFERENCES public.temas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_campaign_tema
  ON campanhasmarketingdigital."Campaign" (tema_id)
  WHERE tema_id IS NOT NULL;


-- 2026-11-16: tenants.gera_mensagens_whatsapp (histórico WhatsApp por tenant, editável só pelo Master)

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS gera_mensagens_whatsapp BOOLEAN NOT NULL DEFAULT false;

UPDATE public.tenants t
   SET gera_mensagens_whatsapp = true
 WHERE t.gera_mensagens_whatsapp = false
   AND EXISTS (
     SELECT 1
       FROM public.tenant_modules tm
       JOIN public.system_modules sm ON sm.id = tm.module_id
      WHERE tm.tenant_id = t.id AND sm.slug = 'mensageria' AND tm.is_enabled = true
   );

-- 2026-11-17 — parâmetro do bot por tenant (ativação liberada pelo Master). Idempotente.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS bot_ativacao_liberada BOOLEAN NOT NULL DEFAULT false;

-- ===== migration-2026-11-15-tenants-whatsapp-alerta.sql =====
-- 2026-11-15 — número dedicado para ALERTAS (SLA e agentes). Antes, os alertas usavam
-- tenants.numero_whatsapp, que também é o número do canal da Mensageria (inboxes.ts); por isso
-- um mesmo número não podia servir aos dois. Idempotente.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS whatsapp_alerta VARCHAR(20);


-- ===== migration-2026-11-17-mensageria-conversa-unica-aberta.sql =====
-- Garante uma única conversa ABERTA (open/pending) por contato + inbox.
-- Motivo: mensagens chegando em paralelo passavam pela checagem de "existe conversa aberta"
-- antes de qualquer INSERT, e cada uma criava a sua. Resultado: várias conversas abertas
-- para o mesmo contato. O índice único parcial torna a criação idempotente no banco.
--
-- Idempotente: pode ser executada mais de uma vez com o mesmo efeito.


-- 1) Mapa de duplicadas: para cada (contato, inbox) com mais de uma conversa aberta,
--    a mais recente é mantida (keep_id) e as demais viram duplicadas (dup_id).
CREATE TEMP TABLE conv_dup_map ON COMMIT DROP AS
SELECT id AS dup_id, keep_id
  FROM (
    SELECT id,
           ROW_NUMBER() OVER w AS rn,
           FIRST_VALUE(id) OVER w AS keep_id
      FROM mensageria.conversations
     WHERE status IN ('open', 'pending')
    WINDOW w AS (PARTITION BY contact_id, inbox_id ORDER BY last_message_at DESC NULLS LAST, created_at DESC)
  ) r
 WHERE rn > 1;

-- 2) Move mensagens, eventos e etiquetas para a conversa mantida
UPDATE mensageria.messages m
   SET conversation_id = d.keep_id
  FROM conv_dup_map d
 WHERE m.conversation_id = d.dup_id;

UPDATE mensageria.conversation_events e
   SET conversation_id = d.keep_id
  FROM conv_dup_map d
 WHERE e.conversation_id = d.dup_id;

INSERT INTO mensageria.conversation_labels (conversation_id, label_id)
SELECT DISTINCT d.keep_id, cl.label_id
  FROM conv_dup_map d
  JOIN mensageria.conversation_labels cl ON cl.conversation_id = d.dup_id
ON CONFLICT DO NOTHING;

-- 3) Remove as conversas duplicadas (ON DELETE CASCADE cuida do que sobrou delas)
DELETE FROM mensageria.conversations c
 USING conv_dup_map d
 WHERE c.id = d.dup_id;

-- 4) Recalcula a última mensagem da conversa mantida a partir das mensagens reais
UPDATE mensageria.conversations c
   SET last_message_at = sub.max_at
  FROM (
    SELECT conversation_id, MAX(created_at) AS max_at
      FROM mensageria.messages
     GROUP BY conversation_id
  ) sub
 WHERE c.id = sub.conversation_id
   AND c.status IN ('open', 'pending')
   AND (c.last_message_at IS NULL OR c.last_message_at < sub.max_at);

-- 5) Índice único parcial: no máximo UMA conversa aberta por (tenant, inbox, contato)
CREATE UNIQUE INDEX IF NOT EXISTS ux_conversations_open_per_contact
  ON mensageria.conversations (tenant_id, inbox_id, contact_id)
  WHERE status IN ('open', 'pending');



-- === 2026-11-17: bola de atendimento + auditoria de resolução (Mensageria) ===
-- Mensageria: "de quem é a bola" + auditoria de resolução (2026-11-17).
--
-- 1) Colunas bola_com/bola_desde em mensageria.conversations, mesma semântica do CRM
--    (leads_staging.bola_com/bola_desde, docs/PLANO_PENDENCIA_ATENDIMENTO.md):
--      'nos'     → a última mensagem pública é do contato e ainda não foi respondida por nós
--      'cliente' → nossa última resposta pública é mais recente; a bola está com o contato
--      NULL      → conversa resolvida (ou sem nenhuma mensagem de contato ainda)
--    Resolvida é decisão humana (status='resolved'), nunca calculada por tempo.
-- 2) Três parâmetros de auditoria de resolução por segmento (system_benchmarks, mesma cascata
--    cliente → tenant → segmento usada pelos demais parâmetros do Master):
--      audit_fast_resolve_min     — resolvida em menos de N min após mensagem do cliente sem resposta
--      audit_reopen_days          — mesmo contato voltou em menos de N dias após resolução
--      audit_long_silence_hours   — resolvida N horas ou mais após mensagem do cliente sem resposta
--    Valores iniciais iguais para todos os segmentos (defaults para testes; o Master ajusta).
--
-- Idempotente: pode ser executada mais de uma vez com o mesmo efeito.


ALTER TABLE mensageria.conversations ADD COLUMN IF NOT EXISTS bola_com VARCHAR(10);
ALTER TABLE mensageria.conversations ADD COLUMN IF NOT EXISTS bola_desde TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_conversations_bola_com'
  ) THEN
    ALTER TABLE mensageria.conversations
      ADD CONSTRAINT chk_conversations_bola_com CHECK (bola_com IN ('nos', 'cliente'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conversations_bola_pendente
  ON mensageria.conversations (tenant_id, bola_desde)
  WHERE bola_com = 'nos' AND status IN ('open', 'pending');

-- Backfill: mesma regra do recompute em src/lib/mensageria/pendency.ts.
WITH s AS (
  SELECT c.id, c.status,
         (SELECT max(m.created_at) FROM mensageria.messages m
           WHERE m.conversation_id = c.id AND m.direction = 'inbound') AS last_in,
         (SELECT max(m.created_at) FROM mensageria.messages m
           WHERE m.conversation_id = c.id AND m.direction = 'outbound' AND m.is_private = false) AS last_out
    FROM mensageria.conversations c
)
UPDATE mensageria.conversations c
   SET bola_com = CASE
                    WHEN s.status = 'resolved' OR s.last_in IS NULL THEN NULL
                    WHEN s.last_out IS NULL OR s.last_out < s.last_in THEN 'nos'
                    ELSE 'cliente' END,
       bola_desde = CASE
                    WHEN s.status = 'resolved' OR s.last_in IS NULL THEN NULL
                    WHEN s.last_out IS NULL OR s.last_out < s.last_in THEN s.last_in
                    ELSE s.last_out END
  FROM s
 WHERE c.id = s.id;

-- Parâmetros de auditoria: uma linha por segmento ativo e por chave, sem sobrescrever valor já curado.
INSERT INTO public.system_benchmarks (segment_id, metric_key, metric_label, value, unit, description)
SELECT ss.id, v.metric_key, v.metric_label, v.value, v.unit, v.description
  FROM public.system_segments ss
 CROSS JOIN (VALUES
   ('audit_fast_resolve_min',   'Resolução rápida suspeita (min)',      15::numeric, 'NUM',
      'Conversa resolvida em menos de N minutos após mensagem do cliente sem resposta nossa.'),
   ('audit_reopen_days',        'Reincidência suspeita (dias)',          3::numeric,  'NUM',
      'Mesmo contato voltou em menos de N dias após a conversa ser resolvida.'),
   ('audit_long_silence_hours', 'Resolução após longo silêncio (horas)', 48::numeric, 'NUM',
      'Conversa resolvida N horas ou mais após mensagem do cliente sem resposta nossa.')
 ) AS v(metric_key, metric_label, value, unit, description)
 WHERE ss.is_active = true
   AND NOT EXISTS (
     SELECT 1 FROM public.system_benchmarks sb
      WHERE sb.segment_id = ss.id AND sb.metric_key = v.metric_key AND sb.network_id IS NULL
   );


-- 2026-11-18 — Fila durável de eventos da Evolution (mensageria.webhook_inbox). Idempotente.
CREATE TABLE IF NOT EXISTS mensageria.webhook_inbox (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  owner_client_id UUID NULL,
  dedupe_key      VARCHAR(64) NOT NULL,
  payload         JSONB NOT NULL,
  status          VARCHAR(12) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts        INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at       TIMESTAMPTZ NULL,
  last_error      TEXT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at    TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_webhook_inbox_dedupe
  ON mensageria.webhook_inbox (tenant_id, dedupe_key);

CREATE INDEX IF NOT EXISTS idx_webhook_inbox_drain
  ON mensageria.webhook_inbox (status, next_attempt_at)
  WHERE status IN ('pending', 'processing');

-- ── migration-2026-11-18-avatar-ttl-cascade.sql ──
-- Foto de perfil sob demanda com TTL em cascata: cliente > tenant > segmento.
-- Idempotente. O valor padrão (7 dias) vive no banco (system_segments), nunca no código.

ALTER TABLE public.system_segments
  ADD COLUMN IF NOT EXISTS avatar_ttl_days_default INTEGER NOT NULL DEFAULT 7;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS avatar_ttl_days INTEGER NULL;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS avatar_ttl_days INTEGER NULL;

ALTER TABLE mensageria.contact_profiles
  ADD COLUMN IF NOT EXISTS avatar_fetched_at TIMESTAMPTZ NULL;

-- Garante o intervalo válido (1 a 365 dias) para os três níveis.
DO $$ BEGIN
  ALTER TABLE public.system_segments ADD CONSTRAINT chk_system_segments_avatar_ttl
    CHECK (avatar_ttl_days_default BETWEEN 1 AND 365);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.tenants ADD CONSTRAINT chk_tenants_avatar_ttl
    CHECK (avatar_ttl_days IS NULL OR avatar_ttl_days BETWEEN 1 AND 365);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.clientes ADD CONSTRAINT chk_clientes_avatar_ttl
    CHECK (avatar_ttl_days IS NULL OR avatar_ttl_days BETWEEN 1 AND 365);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── migration-2026-11-18-evolution-servers.sql ──
-- Servidores Evolution gerenciados pelo Master. A chave GLOBAL de administração fica só aqui.
-- Cada tenant guarda: o servidor (evolution_server_id), a URL, o nome da instância e o TOKEN
-- DA PRÓPRIA INSTÂNCIA (devolvido pela Evolution ao criá-la). O token da instância não dá
-- controle sobre o servidor, por isso ele pode ser guardado no tenant.
-- Idempotente. Os campos legados (evolution_api_url/key/instance) continuam sendo lidos.

CREATE TABLE IF NOT EXISTS public.evolution_servers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  api_url     TEXT NOT NULL,
  api_key     TEXT NOT NULL,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Só um servidor padrão por vez.
CREATE UNIQUE INDEX IF NOT EXISTS ux_evolution_servers_default
  ON public.evolution_servers (is_default) WHERE is_default = true;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS evolution_server_id UUID NULL REFERENCES public.evolution_servers(id);

-- Backfill: se houver configuração legada, vira o servidor padrão (uma única vez).
INSERT INTO public.evolution_servers (name, api_url, api_key, is_default)
SELECT 'Servidor principal', t.evolution_api_url, t.evolution_api_key, true
  FROM public.tenants t
 WHERE t.evolution_api_url IS NOT NULL AND t.evolution_api_url <> ''
   AND t.evolution_api_key IS NOT NULL AND t.evolution_api_key <> ''
   AND NOT EXISTS (SELECT 1 FROM public.evolution_servers WHERE is_default = true)
 ORDER BY t.created_at NULLS LAST
 LIMIT 1;

-- Vincula os tenants legados ao servidor que tem a mesma URL e a mesma chave.
UPDATE public.tenants t
   SET evolution_server_id = s.id
  FROM public.evolution_servers s
 WHERE t.evolution_server_id IS NULL
   AND t.evolution_api_url = s.api_url
   AND t.evolution_api_key = s.api_key;

-- ── migration-2026-11-18-master-evolution-sidebar.sql ──
-- Registra a tela "Servidores WhatsApp (Evolution)" no menu do Master, na mesma categoria da
-- "IA da Plataforma". Idempotente.
INSERT INTO public.system_features (name, slug, url, category_id, sort_order, is_active)
SELECT 'Servidores WhatsApp', 'master-evolution-servers', '/admin/master/evolution', f.category_id, 1, true
  FROM public.system_features f
 WHERE f.slug = 'master-ia-plataforma'
   AND NOT EXISTS (SELECT 1 FROM public.system_features WHERE slug = 'master-evolution-servers');

-- ── migration-2026-11-18-whatsapp-connection-health.sql ──
-- Saúde da conexão de WhatsApp: estado por empresa e disponibilidade por servidor Evolution.
-- Idempotente.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS evolution_state VARCHAR(20) NULL,
  ADD COLUMN IF NOT EXISTS evolution_checked_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS evolution_disconnected_at TIMESTAMPTZ NULL;

ALTER TABLE public.evolution_servers
  ADD COLUMN IF NOT EXISTS last_reachable BOOLEAN NULL,
  ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ NULL;

-- 2026-11-19: SLA de continuidade (prazo para responder quando a bola volta para nós)
-- SLA de continuidade: prazo para o atendente responder sempre que a bola volta para nós.
-- Nulo = sem SLA de continuidade (comportamento atual preservado).
ALTER TABLE mensageria.sla_policies
  ADD COLUMN IF NOT EXISTS continuity_target_min INTEGER;


-- 2026-11-19: mapa @lid -> numero (mensagens da Evolution sem numero real)
CREATE TABLE IF NOT EXISTS mensageria.lid_phone_map (
  tenant_id   UUID        NOT NULL,
  lid         VARCHAR(64) NOT NULL,
  phone       VARCHAR(32) NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, lid)
);


-- 2026-11-19: pendências de mensagens @lid sem número (aviso ao administrador)
CREATE TABLE IF NOT EXISTS mensageria.lid_unresolved (
  tenant_id     UUID         NOT NULL,
  lid           VARCHAR(64)  NOT NULL,
  push_name     VARCHAR(255),
  last_text     TEXT,
  hits          INTEGER      NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, lid)
);


-- 2026-11-19: índice para contato pelo @lid
CREATE INDEX IF NOT EXISTS idx_contacts_tenant_lid
  ON mensageria.contacts (tenant_id, (attributes->>'lid'))
  WHERE attributes ? 'lid';


-- 2026-11-19: tempo de download de mídia @lid por tenant
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS lid_media_timeout_ms INTEGER NOT NULL DEFAULT 15000;

ALTER TABLE public.tenants
  DROP CONSTRAINT IF EXISTS chk_tenants_lid_media_timeout;
ALTER TABLE public.tenants
  ADD CONSTRAINT chk_tenants_lid_media_timeout CHECK (lid_media_timeout_ms BETWEEN 1000 AND 120000);

UPDATE public.tenants SET lid_media_timeout_ms = 15000 WHERE id = 'efbf62cf-9e28-4b31-a4f6-82a037412353';

-- ===== migration-2026-11-23-insight-breakdown.sql =====
-- Quebras de desempenho (idade+gênero, região, horário). Aditiva e idempotente.
CREATE TABLE IF NOT EXISTS campanhasmarketingdigital."InsightBreakdown" (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  campaign_id     text NOT NULL REFERENCES campanhasmarketingdigital."Campaign"(id) ON DELETE CASCADE,
  date            date NOT NULL,
  breakdown_type  varchar(20) NOT NULL,
  breakdown_key   varchar(100) NOT NULL,
  impressions     integer NOT NULL DEFAULT 0,
  clicks          integer NOT NULL DEFAULT 0,
  reach           integer NOT NULL DEFAULT 0,
  leads           integer NOT NULL DEFAULT 0,
  spend           numeric(12,2) NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_insight_breakdown_type CHECK (breakdown_type IN ('age_gender', 'region', 'hour')),
  CONSTRAINT uq_insight_breakdown UNIQUE (campaign_id, date, breakdown_type, breakdown_key)
);

CREATE INDEX IF NOT EXISTS idx_insight_breakdown_tenant
  ON campanhasmarketingdigital."InsightBreakdown" (tenant_id, breakdown_type, date);

-- ── 2026-11-24: prompt da narrativa de Insights de Segmentação (idempotente) ──
INSERT INTO public.system_prompt_templates
  (segment_id, template_key, version, title, content, variables, is_active)
SELECT NULL, 'segmentation_insights', 1,
  'Insights de Segmentação (público, região e horário)',
  'Você é um especialista sênior em tráfego pago. Abaixo estão FATOS já calculados sobre a segmentação de público, região e horário das campanhas nos últimos {{period_days}} dias.

Regras obrigatórias:
- Use APENAS os fatos listados. Não invente números, percentuais, públicos ou regiões.
- Não recalcule nada: os valores já estão prontos.
- Escreva em português do Brasil, em linguagem de gestor (direta, sem jargão).

Formato da resposta:
1. Um parágrafo curto explicando o que os fatos mostram no conjunto.
2. Uma lista de no máximo 3 recomendações práticas e acionáveis, cada uma ligada a um fato específico.
3. Se algum fato for de tom "warn", priorize-o nas recomendações.

Fatos:
{{facts}}',
  '["period_days","facts"]'::jsonb,
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_prompt_templates
   WHERE template_key = 'segmentation_insights' AND segment_id IS NULL
);

-- ===== migration-2026-07-27-creative-video.sql =====
-- ============================================================
-- Criativos em vídeo — Fase 1 (armazenamento e metadados)
-- Reaproveita CreativeAsset (format = 'video') em vez de criar outra tabela.
-- Idempotente: pode rodar mais de uma vez sem efeito colateral.
-- Aditiva: nenhuma coluna existente é alterada.
-- ============================================================


ALTER TABLE campanhasmarketingdigital."CreativeAsset"
  ADD COLUMN IF NOT EXISTS duration_seconds NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS meta_video_id    VARCHAR(64),
  ADD COLUMN IF NOT EXISTS upload_status    VARCHAR(20) NOT NULL DEFAULT 'ready',
  ADD COLUMN IF NOT EXISTS upload_id        TEXT;

-- Itens já existentes são imagens prontas: 'ready' (default acima) é o estado correto.

CREATE INDEX IF NOT EXISTS idx_creative_asset_tenant_format
  ON campanhasmarketingdigital."CreativeAsset" (tenant_id, format);


-- ===== migration-2026-11-27-ad-video-url.sql =====
-- Player de vídeo pro criativo na aba "Criativos" do dashboard (/admin/campanhas/dashboard).
-- Aditiva e idempotente.
ALTER TABLE campanhasmarketingdigital."Ad"
  ADD COLUMN IF NOT EXISTS "videoUrl" TEXT;

-- Backfill: anúncio de vídeo lançado pelo próprio wizard ANTES desta correção já tem o
-- arquivo real guardado permanentemente no nosso storage (CreativeAsset.storage_url, vinculado
-- via ad_id na própria criação) — só nunca tinha sido copiado pro Ad. Idempotente (WHERE
-- "videoUrl" IS NULL) e nunca sobrescreve um valor já preenchido por outro caminho.
UPDATE campanhasmarketingdigital."Ad" a
   SET "videoUrl" = ca.storage_url
  FROM campanhasmarketingdigital."CreativeAsset" ca
 WHERE ca.ad_id = a.id
   AND ca.format = 'video'
   AND a."videoUrl" IS NULL
   AND a."creativeType" = 'VIDEO';

-- Alerta de queda da conexão WhatsApp: marca quando a conexão esteve ativa (idempotente).
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS evolution_connected_at TIMESTAMP NULL;

-- Aprovações do Agente: a página fica em /admin/campanhas/aprovacoes (a URL antiga dava 404).
-- Idempotente: só atualiza se ainda estiver no endereço antigo.
UPDATE public.system_features
   SET url = '/admin/campanhas/aprovacoes', updated_at = NOW()
 WHERE slug = 'master-aprovacoes-agente'
   AND url = '/admin/master/aprovacoes';

-- ===== migration-2026-12-04-cta-submission-lead-index.sql =====
-- Índice composto para a consulta de leads de campanha (leadEvents.ts). Aditivo e idempotente.
CREATE INDEX IF NOT EXISTS idx_cta_submission_tenant_campaign_lead
  ON campanhasmarketingdigital."CtaSubmission" (tenant_id, campaign_id, created_at)
  WHERE lead_uuid IS NOT NULL;

-- ===== migration-2026-12-22-mensageria-jobs.sql =====
-- E2 do docs/PLANO_MENSAGERIA_ESCALA.md: fila de jobs do Mensageria (bot fora da ingestão). Aditivo.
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
CREATE INDEX IF NOT EXISTS idx_mensageria_jobs_drain
  ON mensageria.jobs (run_after, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_mensageria_jobs_conversation_active
  ON mensageria.jobs (conversation_id) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS idx_mensageria_jobs_tenant_created
  ON mensageria.jobs (tenant_id, created_at);

-- ===== migration-2026-12-22-mensageria-bot-textos-em-prompt.sql =====
-- Mensageria — textos do bot saem do código e viram prompts editáveis (editor em /admin/master/prompts).
-- Regra do projeto: nenhum texto de instrução do bot fica hardcoded no código.
-- Idempotente: cria cada template global SOMENTE se ainda não existir (não sobrescreve edições do editor).
-- Os segmentos podem sobrepor qualquer um destes templates pelo mesmo editor (cascata já existente).


-- 1. Regras gerais de comportamento (antes: 3 constantes no botAdapter.ts).
INSERT INTO public.system_prompt_templates (template_key, title, content, variables, is_active, created_at, updated_at)
SELECT 'mensageria_bot_regras',
       'Mensageria — Regras gerais do bot',
       E'- Antes de chamar qualquer ferramenta de consulta, confirme que a pergunta do visitante corresponde CLARAMENTE ao que aquela ferramenta cobre (conforme a descrição dela). Se a pergunta usar um termo que você não reconhece, for ambígua, ou não tiver uma correspondência clara e direta com nenhuma ferramenta disponível, NÃO chame nenhuma ferramenta baseado num palpite — diga que não entendeu ou que não tem essa informação, e peça ao visitante para explicar melhor o que ele quer saber. Nunca responda com o dado de uma ferramenta que só parece relacionado por semelhança solta com a pergunta.\n\n- Para qualquer pergunta que peça um dado concreto e verificável (localização, disponibilidade, preço, características, existência de um item específico), você DEVE chamar a ferramenta de consulta correspondente ANTES de responder — mesmo que a pergunta pareça repetir algo já discutido antes na conversa. NUNCA afirme "não encontramos" ou "não temos" algo sem ter acabado de consultar a ferramenta NESTE turno.\n\n- Se existir a ferramenta buscar_conhecimento, consulte-a ANTES de dizer que não tem informação sobre um assunto, qualquer que seja o tema da empresa. Só afirme que não há informação depois que a busca não retornar trechos relevantes.\n\n- Se o visitante perguntar sobre foto(s)/imagem(ns) a qualquer momento da conversa, sempre chame de novo a ferramenta de consulta pedindo a foto explicitamente; nunca responda sobre fotos só de memória do histórico. Você NUNCA deve dizer que "não pode exibir imagens" ou "não pode mostrar fotos diretamente aqui" — quando existir foto real, a plataforma envia automaticamente como mensagem separada. Se, depois de consultar, não houver foto disponível, diga isso claramente.',
       '[]'::jsonb, true, NOW(), NOW()
 WHERE NOT EXISTS (SELECT 1 FROM public.system_prompt_templates WHERE template_key = 'mensageria_bot_regras' AND segment_id IS NULL AND tenant_id IS NULL AND client_id IS NULL);

-- 2. Avisos devolvidos ao LLM junto dos resultados das ferramentas.
INSERT INTO public.system_prompt_templates (template_key, title, content, variables, is_active, created_at, updated_at)
SELECT v.k, v.t, v.c, v.vars, true, NOW(), NOW()
  FROM (VALUES
    ('mensageria_bot_aviso_kb_vazio', 'Mensageria — Aviso: base de conhecimento sem resultado',
     'Nada foi encontrado na base de conhecimento sobre isso. NÃO afirme uma regra/condição que não veio aqui; diga que não tem essa informação e sugira falar com um atendente.', '[]'::jsonb),
    ('mensageria_bot_aviso_kb_trechos', 'Mensageria — Aviso: trechos da base de conhecimento',
     'Use APENAS o texto abaixo pra responder sobre políticas/condições/regras — nunca invente ou complete com conhecimento geral. Se o texto não cobrir exatamente o que foi perguntado, diga que não tem certeza e sugira falar com um atendente.', '[]'::jsonb),
    ('mensageria_bot_aviso_agregado_vazio', 'Mensageria — Aviso: contagem sem categorias',
     'Nenhuma categoria encontrada com esses critérios. NÃO afirme que existe o que foi pedido; diga com clareza que não encontrou nada.', '[]'::jsonb),
    ('mensageria_bot_aviso_agregado', 'Mensageria — Aviso: contagem real por categoria',
     'Contagem real por "{{campo}}", cobrindo TODAS as categorias que existem (não é uma amostra). Cite os valores exatamente como vieram — NUNCA invente uma categoria que não está nesta lista, nem omita uma que está.', '["campo"]'::jsonb),
    ('mensageria_bot_aviso_campos', 'Mensageria — Aviso: campos disponíveis',
     'Os únicos campos disponíveis nestes dados são: {{campos}}. Se o visitante perguntar algo fora dessa lista, diga claramente que não tem essa informação disponível no momento e sugira falar com um atendente — nunca estime, calcule ou invente um valor pra um campo que não veio aqui.', '["campos"]'::jsonb)
  ) AS v(k, t, c, vars)
 WHERE NOT EXISTS (SELECT 1 FROM public.system_prompt_templates p WHERE p.template_key = v.k AND p.segment_id IS NULL AND p.tenant_id IS NULL AND p.client_id IS NULL);

-- 3. Mensagens enviadas ao visitante pelo próprio sistema.
INSERT INTO public.system_prompt_templates (template_key, title, content, variables, is_active, created_at, updated_at)
SELECT v.k, v.t, v.c, '[]'::jsonb, true, NOW(), NOW()
  FROM (VALUES
    ('mensageria_bot_handoff', 'Mensageria — Mensagem de transferência para atendente',
     'Claro! Vou te conectar com um de nossos atendentes — só um instante. 🙂'),
    ('mensageria_bot_erro', 'Mensageria — Mensagem de erro do bot',
     'Desculpe, tive um problema para processar sua mensagem agora. Pode tentar de novo em instantes?')
  ) AS v(k, t, c)
 WHERE NOT EXISTS (SELECT 1 FROM public.system_prompt_templates p WHERE p.template_key = v.k AND p.segment_id IS NULL AND p.tenant_id IS NULL AND p.client_id IS NULL);

-- 4. Persona de último recurso: o fallback global da persona já existe (migração de 2026-07-08).
--    Se por algum motivo não existir, o bot não responde e registra erro, em vez de usar texto fixo.


-- ===== migration-2026-12-22-mensageria-bot-textos-em-prompt-2.sql =====
-- Mensageria — 2ª leva de textos do bot que saíram do código (ver migration-...-textos-em-prompt.sql).
-- Avisos que orientam o LLM sobre resultados de consultas (vazio, comparação, sem foto, paginação).
-- Idempotente: cria cada template global SOMENTE se ainda não existir.


INSERT INTO public.system_prompt_templates (template_key, title, content, variables, is_active, created_at, updated_at)
SELECT v.k, v.t, v.c, v.vars, true, NOW(), NOW()
  FROM (VALUES
    ('mensageria_bot_aviso_consulta_vazia', 'Mensageria — Aviso: consulta sem resultados',
     'A consulta não retornou nenhum resultado com esses critérios. NÃO afirme que existe o que foi pedido; diga com clareza que não encontrou nada que combine e ofereça ajustar os critérios da busca.', '[]'::jsonb),
    ('mensageria_bot_aviso_comparacao', 'Mensageria — Aviso: resultado de comparação já calculado',
     'O(s) item(ns) abaixo JÁ FORAM selecionados pelo sistema como resultado da comparação pedida (campo(s): {{campos}}; critério: {{criterio}}). O campo "_total_calculado" já traz o valor real somado/combinado de cada item — CITE esse valor exatamente como veio, NUNCA recalcule, arredonde ou estime por conta própria.', '["campos","criterio"]'::jsonb),
    ('mensageria_bot_aviso_sem_foto', 'Mensageria — Aviso: itens sem foto',
     'Nenhum dos itens abaixo tem foto disponível no momento. Diga, de forma natural, que não há fotos DESSES itens disponíveis agora. NUNCA diga que você "não pode exibir imagens" ou "não tem acesso a imagens" — você PODE mostrar fotos (a plataforma envia automaticamente quando existem); é só que estes itens específicos não têm foto agora.', '[]'::jsonb),
    ('mensageria_bot_aviso_paginacao', 'Mensageria — Aviso: resultado paginado',
     'Estes são {{quantidade}} de {{total}} resultados reais que combinam com os critérios (mostrando até o item {{mostrados}} de {{total}}). Informe isso ao visitante de forma natural e pergunte se ele quer ver mais — se ele confirmar, chame esta mesma ferramenta de novo com os mesmos critérios e "pagina": "{{proxima_pagina}}".', '["quantidade","total","mostrados","proxima_pagina"]'::jsonb)
  ) AS v(k, t, c, vars)
 WHERE NOT EXISTS (SELECT 1 FROM public.system_prompt_templates p WHERE p.template_key = v.k AND p.segment_id IS NULL AND p.tenant_id IS NULL AND p.client_id IS NULL);


-- ===== migration-2026-12-22-mensageria-bot-textos-em-prompt-3.sql =====
-- Mensageria — 3ª leva: descrições de ferramentas, prompts de formatação e contexto de página
-- saem do código (são instruções lidas pelo LLM). Idempotente: cria só o que ainda não existe.
-- Variáveis entre {{chaves}}, preenchidas pelo código no momento da chamada.


INSERT INTO public.system_prompt_templates (template_key, title, content, variables, is_active, created_at, updated_at)
SELECT v.k, v.t, v.c, v.vars, true, NOW(), NOW()
  FROM (VALUES
    ('mensageria_bot_tool_kb_descricao', 'Mensageria — Ferramenta: base de conhecimento (descrição)',
     'Busca em políticas, condições comerciais, FAQ e outros textos livres cadastrados pela empresa (regras, prazos, formas de pagamento, garantias etc.) — use para perguntas sobre COMO funciona algo ou QUAIS são as regras/condições, não para dados de itens específicos (isso é outra ferramenta).', '[]'::jsonb),
    ('mensageria_bot_tool_kb_pergunta', 'Mensageria — Ferramenta: base de conhecimento (parâmetro pergunta)',
     'A pergunta do visitante, no formato mais próximo possível do que ele perguntou.', '[]'::jsonb),
    ('mensageria_bot_tool_buscar_fallback', 'Mensageria — Ferramenta: busca (descrição padrão)',
     'Consulta dados de {{entidade}}', '["entidade"]'::jsonb),
    ('mensageria_bot_tool_comparar', 'Mensageria — Ferramenta: comparação (descrição)',
     'Compara/ordena os resultados de "{{entidade}}" por um ou mais campos numéricos (somados, subtraídos ou em média) e retorna só o(s) item(ns) com o MENOR ou MAIOR valor. Use quando o visitante pedir uma comparação, ranking ou seleção entre vários itens (ex.: "qual tem o menor preço somando X e Y", "qual tem mais quartos") — a conta é feita de verdade pelo sistema, nunca por você.', '["entidade"]'::jsonb),
    ('mensageria_bot_tool_comparar_campos', 'Mensageria — Ferramenta: comparação (parâmetro campos)',
     'Campo(s) numérico(s) a comparar, separados por vírgula se for mais de um. Valores válidos: {{valores}}.{{dica_combinar}}', '["valores","dica_combinar"]'::jsonb),
    ('mensageria_bot_tool_comparar_dica_combinar', 'Mensageria — Ferramenta: comparação (regra de combinação)',
     ' Só é permitido informar mais de um campo em "campos" se todos forem de moeda ({{campos_moeda}}) — campos de quantidade só podem ser comparados um de cada vez.', '["campos_moeda"]'::jsonb),
    ('mensageria_bot_tool_comparar_operacao', 'Mensageria — Ferramenta: comparação (parâmetro operacao)',
     'Como combinar os campos quando houver mais de um: "soma" (padrão), "subtracao" (1º campo menos os demais) ou "media".', '[]'::jsonb),
    ('mensageria_bot_tool_comparar_criterio', 'Mensageria — Ferramenta: comparação (parâmetro criterio)',
     '"menor" (padrão) ou "maior" — qual extremo selecionar.', '[]'::jsonb),
    ('mensageria_bot_tool_agrupar', 'Mensageria — Ferramenta: agrupamento (descrição)',
     'Agrupa e conta os resultados de "{{entidade}}" por categoria, cobrindo TODAS as categorias reais (não uma amostra). Use SOMENTE pra perguntas exploratórias sobre QUAIS categorias existem ou QUANTOS itens há por categoria (ex.: "em quais bairros vocês têm imóveis", "quantos imóveis por bairro") — NÃO use pra ver os itens individuais de uma categoria (nesse caso use {{ferramenta_busca}} com o filtro correspondente).', '["entidade"]'::jsonb),
    ('mensageria_bot_tool_agrupar_campo_multi', 'Mensageria — Ferramenta: agrupamento (campo, várias opções)',
     'Qual campo usar pra agrupar/contar. Valores válidos: {{valores}}.', '["valores"]'::jsonb),
    ('mensageria_bot_tool_agrupar_campo_fixo', 'Mensageria — Ferramenta: agrupamento (campo, opção única)',
     'Campo usado pra agrupar/contar (fixo: "{{valor}}").', '["valor"]'::jsonb),
    ('mensageria_bot_tool_foto', 'Mensageria — Ferramenta: busca (parâmetro incluir_fotos)',
     'Marque "true" SOMENTE se o visitante pediu explicitamente por foto/imagem NESTA pergunta (ex.: "manda foto", "quero ver imagens desse"). Para qualquer outra pergunta — localização, preço, comparação, cálculo, características, listagem geral — deixe "false". NÃO envie fotos sem pedido explícito na pergunta atual, mesmo que já tenha enviado fotos desses itens antes.', '[]'::jsonb),
    ('mensageria_bot_tool_pagina', 'Mensageria — Ferramenta: busca (parâmetro pagina)',
     'Número da página de resultados, começando em "1". Use "2", "3" etc. SOMENTE quando o visitante pedir explicitamente para ver mais itens além dos que você já mostrou nesta mesma busca (ex.: "mostra mais", "tem outros?"). Não informe este campo na primeira consulta.', '[]'::jsonb),
    ('mensageria_bot_tool_filtro', 'Mensageria — Ferramenta: busca (parâmetro de filtro)',
     '{{descricao}} — {{tipo}}', '["descricao","tipo"]'::jsonb),
    ('mensageria_bot_tipo_texto', 'Mensageria — Rótulo de tipo: texto', 'texto', '[]'::jsonb),
    ('mensageria_bot_tipo_numero', 'Mensageria — Rótulo de tipo: número', 'número', '[]'::jsonb),
    ('mensageria_bot_tipo_booleano', 'Mensageria — Rótulo de tipo: booleano', 'booleano (true/false)', '[]'::jsonb),
    ('mensageria_bot_formatar_cards', 'Mensageria — Formatação de cartões (instrução ao LLM)',
     'Analise a pergunta mais recente do visitante e os dados reais de cada item abaixo (identificados pela chave): {{chaves}}. Se a pergunta pedir uma LISTAGEM geral (ex.: "quais imóveis vocês têm", "mostre os imóveis disponíveis"), inclua TODOS os itens, um cabeçalho+texto cada. Se a pergunta pedir uma COMPARAÇÃO, CÁLCULO ou SELEÇÃO entre os itens (ex.: "qual tem o menor preço", "qual é mais barato somando preço e IPTU", "qual tem mais quartos") — calcule/compare usando os valores REAIS de cada item (nunca estime) e inclua card SOMENTE do(s) item(ns) que respondem à pergunta (pode ser 1 só, ou vários em caso de empate exato) — nesse caso "_intro" é OBRIGATÓRIO e deve explicar o cálculo/critério usado e citar os valores comparados. Para cada item que você decidir incluir, escreva um texto curto e natural com as informações relevantes — SEM repetir o nome/cabeçalho do item e SEM nenhum link ou URL de foto. Responda SOMENTE com um objeto JSON, sem nenhum texto fora dele, no formato: {"_intro": "<frase de abertura>", "<chave>": "<texto do item>", "_outro": "<frase de fechamento opcional>"}. Inclua no JSON APENAS as chaves dos itens que você decidiu manter — NÃO inclua chave de item que você descartou da resposta.', '["chaves"]'::jsonb),
    ('mensageria_bot_contexto_pagina', 'Mensageria — Contexto da página atual (instrução ao LLM)',
     'O visitante está atualmente vendo a página deste item específico ({{entidade}}): {{dados}}. Se ele disser "esse", "este", "esse aqui" ou similar sem especificar outro item, ele está se referindo A ESTE item — use estes dados reais pra responder, não invente nem diga que falta informação.', '["entidade","dados"]'::jsonb)
  ) AS v(k, t, c, vars)
 WHERE NOT EXISTS (SELECT 1 FROM public.system_prompt_templates p WHERE p.template_key = v.k AND p.segment_id IS NULL AND p.tenant_id IS NULL AND p.client_id IS NULL);


-- Escala E3: limite de envio por minuto por tenant
-- E3 (docs/PLANO_MENSAGERIA_ESCALA.md): limite de envio por minuto por instância/número.
-- Padrão 20 msg/min, ajustável por tenant. Idempotente.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS mensageria_send_limit_per_min INTEGER NOT NULL DEFAULT 20;

COMMIT;
