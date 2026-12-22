-- Mensageria — 2ª leva de textos do bot que saíram do código (ver migration-...-textos-em-prompt.sql).
-- Avisos que orientam o LLM sobre resultados de consultas (vazio, comparação, sem foto, paginação).
-- Idempotente: cria cada template global SOMENTE se ainda não existir.

BEGIN;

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

COMMIT;
