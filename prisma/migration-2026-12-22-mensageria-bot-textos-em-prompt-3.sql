-- Mensageria — 3ª leva: descrições de ferramentas, prompts de formatação e contexto de página
-- saem do código (são instruções lidas pelo LLM). Idempotente: cria só o que ainda não existe.
-- Variáveis entre {{chaves}}, preenchidas pelo código no momento da chamada.

BEGIN;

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

COMMIT;
