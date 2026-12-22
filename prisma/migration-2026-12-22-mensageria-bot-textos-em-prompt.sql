-- Mensageria — textos do bot saem do código e viram prompts editáveis (editor em /admin/master/prompts).
-- Regra do projeto: nenhum texto de instrução do bot fica hardcoded no código.
-- Idempotente: cria cada template global SOMENTE se ainda não existir (não sobrescreve edições do editor).
-- Os segmentos podem sobrepor qualquer um destes templates pelo mesmo editor (cascata já existente).

BEGIN;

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

COMMIT;
