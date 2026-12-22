/**
 * Bot do Mensageria (M4.1 + M4.2) — docs/PLANO_MENSAGERIA.md seções 4.3, 7, 14.5, 14.6-A, 18.1.
 *
 * O bot é só mais um sender_type: cada resposta dele é uma message normal via
 * ingestMessage(), então já aparece no painel e no analytics automaticamente.
 * Chamado por ingestMessage() a cada mensagem inbound de contato (best-effort —
 * uma falha aqui nunca deve quebrar a ingestão da mensagem original).
 */
import pool from '@/lib/database/connection'
import { resolveSegment } from '@/lib/intelligence/segmentResolver'
import { resolvePromptTemplate } from '@/lib/intelligence/promptResolver'
import { renderPrompt } from '@/lib/intelligence/promptRenderer'
import { loadBotTexts, fillBotText } from '@/lib/mensageria/botTexts'
import { getLlmClient } from '@/lib/marketing/services/llmClient'
import type { LlmClient, LlmMessage, LlmToolDef } from '@/lib/marketing/services/llmClient'
import { getToolsForSegment, resolveEntity, compareEntity, aggregateEntity, type SegmentDataEntity } from '@/lib/mensageria/tools/genericResolver'
import { hasKnowledgeBase, searchKnowledge } from '@/lib/mensageria/tools/knowledgeBase'
import { ingestMessage } from '@/lib/mensageria/ingest'
import { sendWhatsAppMessage, sendWhatsAppMedia, type WhatsAppSendConfig } from '@/lib/mensageria/channels/dispatch'
import { logAiAtividade } from '@/lib/crm/atividades/logAiAtividade'
import { hasMensageriaModule } from '@/lib/crm/leadTimeline'

const SCHEMA = 'mensageria'
const MAX_HISTORY = 20
const MAX_TOOL_ITERATIONS = 3
/**
 * Todo texto de instrução ou mensagem do bot vem do editor de prompts (system_prompt_templates,
 * cascata Cliente → Tenant → Segmento → Global). Nada fica fixo no código. Se o template não
 * existir, devolve null e quem chama decide o que fazer (aviso omitido, ou erro registrado).
 */
async function botText(
  templateKey: string,
  tenantId: string,
  clientId: string | null,
  vars: Record<string, string> = {},
): Promise<string | null> {
  const segment = await resolveSegment(tenantId, clientId)
  const template = await resolvePromptTemplate(templateKey, { segmentId: segment?.id ?? null, tenantId, clientId })
  if (!template) {
    console.error(`[mensageria/bot] template '${templateKey}' ausente — cadastre em /admin/master/prompts`)
    return null
  }
  return renderPrompt(template, vars)
}

interface HandoffRules {
  keywords?: string[]
  maxTurns?: number
}

interface ConversationContact {
  name: string | null
  phone: string | null
  email: string | null
}

function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function matchesHandoffKeyword(text: string, keywords: string[]): boolean {
  const norm = normalizeText(text)
  return keywords.some((k) => norm.includes(normalizeText(k)))
}

async function loadContact(conversationId: string): Promise<ConversationContact | null> {
  const { rows } = await pool.query(
    `SELECT ct.name, ct.phone, ct.email
       FROM ${SCHEMA}.contacts ct
       JOIN ${SCHEMA}.conversations c ON c.contact_id = ct.id
      WHERE c.id = $1`,
    [conversationId],
  )
  return rows[0] ?? null
}

async function loadHistory(conversationId: string): Promise<LlmMessage[]> {
  // Inclui 'card' junto com 'text' — os cartões (agrupamento por item) carregam o dado real
  // (bairro, preço, IPTU etc.) no `content`; excluí-los da história deixava o LLM sem nenhuma
  // memória do que "esses imóveis" significava no turno seguinte, forçando-o a pedir
  // esclarecimento em vez de reaproveitar/calcular sobre o que já tinha mostrado. Mensagens de
  // imagem pura (`content IS NULL`) continuam fora — não têm texto útil pro contexto.
  const { rows } = await pool.query(
    `SELECT direction, sender_type, content
       FROM ${SCHEMA}.messages
      WHERE conversation_id = $1 AND is_private = false AND content_type IN ('text', 'card') AND content IS NOT NULL
      ORDER BY created_at DESC
      LIMIT $2`,
    [conversationId, MAX_HISTORY],
  )
  return rows.reverse().map((r: any): LlmMessage => (
    r.direction === 'inbound' && r.sender_type === 'contact'
      ? { role: 'user', content: r.content }
      : { role: 'assistant', content: r.content }
  ))
}

// Persona (template `mensageria_bot_persona`) + regras gerais (`mensageria_bot_regras`), ambas
// curadas no editor de prompts com a cascata Cliente → Tenant → Segmento → Global.
// Sem a persona, o bot NÃO responde: é erro de configuração, não se inventa uma persona no código.
async function resolvePersona(tenantId: string, clientId: string | null, segmentId: string | null): Promise<string | null> {
  const { rows } = await pool.query(`SELECT name FROM public.tenants WHERE id = $1`, [tenantId])
  const tenantName = rows[0]?.name || ''

  const persona = await resolvePromptTemplate('mensageria_bot_persona', { segmentId, tenantId, clientId })
  if (!persona) {
    console.error('[mensageria/bot] template mensageria_bot_persona ausente — cadastre em /admin/master/prompts')
    return null
  }
  const regras = await resolvePromptTemplate('mensageria_bot_regras', { segmentId, tenantId, clientId })
  return renderPrompt(persona, { tenant_name: tenantName }) + (regras ? `\n\n${regras}` : '')
}

interface BotCard {
  header: string
  text: string
  images: string[]
}

// Resposta do bot: ou plana (texto + fotos em lote) ou agrupada em cartões por item (premium).
type BotReply =
  | { kind: 'flat'; text: string | null; images: string[] }
  | { kind: 'cards'; intro: string | null; outro: string | null; cards: BotCard[] }

const MAX_IMAGES_PER_REPLY = 4

/**
 * Colhe as URLs de imagem reais de UMA linha, a partir dos nomes das relations marcadas
 * `is_image` (Master → Segmentos → Dados do Bot). Genérico: não amarra a nome de campo/segmento.
 */
function collectRowImages(row: any, imageFields: string[]): string[] {
  const urls: string[] = []
  for (const field of imageFields) {
    const val = row?.[field]
    if (!Array.isArray(val)) continue
    for (const url of val) {
      if (typeof url === 'string' && url.trim()) urls.push(url)
    }
  }
  return urls
}

/**
 * Troca os campos de imagem (arrays de URL) por um flag textual antes de mandar pro LLM — ele
 * sabe QUEM tem foto (pra descrever/agrupar) mas nunca recebe a URL crua pra colar no texto.
 * As URLs reais ficam só no código, pro envio de mídia de verdade.
 */
function sanitizeRowForLlm(row: any, imageFields: string[]): any {
  if (imageFields.length === 0) return row
  const out: any = { ...row }
  for (const field of imageFields) {
    const has = collectRowImages(row, [field]).length > 0
    out[field] = has ? '<foto disponível — enviada automaticamente pela plataforma>' : '<sem foto disponível>'
  }
  return out
}

/** Extrai o 1º objeto JSON de uma resposta do LLM (tolera cercas ``` e texto ao redor). */
function parseJsonObject(raw: string): Record<string, any> | null {
  let s = (raw || '').trim()
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) s = fence[1].trim()
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    const obj = JSON.parse(s.slice(start, end + 1))
    return obj && typeof obj === 'object' ? obj : null
  } catch {
    return null
  }
}

/**
 * Chamada de formatação dedicada (sem tools): o código fornece as chaves exatas (ids) e o LLM
 * devolve JSON com o texto das infos pedidas por item. Casamento por chave = robusto (sem parsing
 * frágil de prosa livre). Retorna null se o JSON não vier válido → chamador cai no fluxo plano.
 */
async function buildCards(
  llm: LlmClient,
  persona: string,
  messages: LlmMessage[],
  items: { key: string; header: string; images: string[] }[],
  tenantId: string,
  clientId: string | null,
): Promise<{ intro: string | null; outro: string | null; cards: BotCard[] } | null> {
  const keys = items.map((it) => it.key)
  const T = await loadBotTexts(tenantId, clientId)
  const instruction = fillBotText(T.mensageria_bot_formatar_cards, { chaves: keys.join(', ') })

  let raw = ''
  try {
    const res = await llm.completeWithTools(persona, [...messages, { role: 'user', content: instruction }], [], 800)
    raw = res.content || ''
  } catch (err) {
    console.error('[mensageria/botAdapter] falha na formatação de cartões:', err)
    return null
  }

  const parsed = parseJsonObject(raw)
  if (!parsed) return null

  // Só vira card o item que o LLM de fato incluiu no JSON — uma pergunta de comparação/seleção
  // (ex.: "qual tem o menor preço?") deve resultar em 1 (ou poucos) cards, não um por item
  // retornado pela ferramenta. Sem esse filtro, a resposta sempre mostrava TODOS os itens, mesmo
  // quando o visitante pediu uma escolha específica entre eles.
  const cards: BotCard[] = items
    .filter((it) => typeof parsed[it.key] === 'string' && parsed[it.key].trim())
    .map((it) => ({ header: it.header || 'Item', text: parsed[it.key].trim(), images: it.images }))
  if (cards.length === 0) return null // formatação não selecionou nada válido → cai no fluxo plano

  const intro = typeof parsed._intro === 'string' && parsed._intro.trim() ? parsed._intro.trim() : null
  const outro = typeof parsed._outro === 'string' && parsed._outro.trim() ? parsed._outro.trim() : null
  return { intro, outro, cards }
}

/** Uma resposta do bot, com tool-use quando o segmento tiver ferramentas de dados (M4.2). */
async function runBotReply(
  conversationId: string,
  tenantId: string,
  clientId: string | null,
  extraContext?: string | null,
): Promise<BotReply> {
  const segment = await resolveSegment(tenantId, clientId)
  const T = await loadBotTexts(tenantId, clientId)
  const personaBase = await resolvePersona(tenantId, clientId, segment?.id ?? null)
  // Sem persona curada no editor, o bot não responde: vira erro e o chamador envia a mensagem de erro (template).
  if (!personaBase) throw new Error('template mensageria_bot_persona ausente')
  let persona = personaBase
  // Contexto de página (M4.4 — widget público embutido numa página de item específico, ex.:
  // detalhe de imóvel) — hint textual só pra ESTE turno, resolvido fresco a cada chamada (nunca
  // fica obsoleto). Nunca vira mensagem visível na thread, só é lido pelo LLM.
  if (extraContext) persona += `\n\n- Contexto da página atual: ${extraContext}`
  const { tools, entities, compareEntities, aggregateEntities } = await getToolsForSegment(segment?.id ?? null, tenantId, clientId)

  // Ferramenta de RAG (M4.3) — só aparece quando o tenant/cliente TEM alguma base de
  // conhecimento cadastrada (mesmo princípio das ferramentas de dados estruturados: nada de
  // ferramenta "sempre presente e sempre vazia", que só engana o LLM a tentar usá-la à toa).
  const knowledgeAvailable = await hasKnowledgeBase(tenantId, clientId)
  if (knowledgeAvailable) {
    tools.push({
      name: 'buscar_conhecimento',
      description: T.mensageria_bot_tool_kb_descricao,
      parameters: {
        type: 'object',
        properties: {
          pergunta: { type: 'string', description: T.mensageria_bot_tool_kb_pergunta },
        },
        required: ['pergunta'],
      },
    })
  }

  const history = await loadHistory(conversationId)
  // Bot é por-tenant/cliente (cascata Cliente → Tenant → Segmento → Global, docs/
  // CHECKPOINT.md 2026-08-28), não a config global de campanhas — usava
  // getLlmClientForCampaigns() por engano numa sessão anterior (bug real: sempre caía no
  // modelo Groq global, ignorando o Gemini configurado pra este tenant especificamente).
  const llm = await getLlmClient(tenantId, clientId)

  const messages: LlmMessage[] = [...history]
  let finalText = ''
  // Itens retornados (na ordem de 1ª aparição), por chave — cabeçalho + fotos reais de cada um.
  // Alimenta os cartões (agrupamento premium por item) e o envio de mídia.
  const itemsByKey = new Map<string, { header: string; images: string[] }>()
  let anyImages = false

  for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
    const { content, toolCalls: rawToolCalls } = await llm.completeWithTools(persona, messages, tools, 1024)

    if (rawToolCalls.length === 0) {
      finalText = content
      break
    }

    // Defesa contra nome de ferramenta inventado/com erro de digitação (ex.: "agrupart_imovel"
    // em vez de "agrupar_imovel") — bug real observado com modelo Groq gpt-oss-120b: ecoar essa
    // chamada de volta no histórico faz a PRÓXIMA chamada à API falhar com 400 ("tool call
    // validation failed"), porque o nome não existe em `tools`. Filtra ANTES de ecoar — o
    // histórico nunca carrega uma referência a ferramenta que não existe.
    const validNames = new Set<string>(
      Array.from(entities.keys()).concat(Array.from(compareEntities.keys()), Array.from(aggregateEntities.keys())),
    )
    if (knowledgeAvailable) validNames.add('buscar_conhecimento')
    const toolCalls = rawToolCalls.filter((c) => validNames.has(c.name))
    const invalidCalls = rawToolCalls.filter((c) => !validNames.has(c.name))
    if (invalidCalls.length > 0) {
      console.error('[mensageria/botAdapter] ferramenta inexistente chamada pelo LLM, descartada:', invalidCalls.map((c) => c.name))
    }

    messages.push({ role: 'assistant', content, toolCalls: toolCalls.length > 0 ? toolCalls : undefined })

    for (const call of toolCalls) {
      const entity = entities.get(call.name)
      const cmpEntity = compareEntities.get(call.name)
      const aggEntity = aggregateEntities.get(call.name)
      const activeEntity = entity ?? cmpEntity

      if (call.name === 'buscar_conhecimento') {
        // RAG — busca híbrida sobre markdown livre, escopo de tenant/cliente forçado no
        // servidor (searchKnowledge). Ramo próprio: não tem linhas/fotos/paginação, o
        // resultado já é o texto pronto pra citar.
        try {
          const pergunta = typeof call.input?.pergunta === 'string' ? call.input.pergunta : ''
          const results = await searchKnowledge(tenantId, clientId, pergunta || '', 5)
          if (results.length === 0) {
            messages.push({
              role: 'tool_result', toolCallId: call.id,
              content: JSON.stringify({ aviso: (await botText('mensageria_bot_aviso_kb_vazio', tenantId, clientId)) ?? '' }),
            })
          } else {
            messages.push({
              role: 'tool_result', toolCallId: call.id,
              content: JSON.stringify({
                aviso: (await botText('mensageria_bot_aviso_kb_trechos', tenantId, clientId)) ?? '',
                trechos: results.map((r) => ({ documento: r.documentTitle, secao: r.headingPath, texto: r.text })),
              }),
            })
          }
        } catch (err) {
          messages.push({ role: 'tool_result', toolCallId: call.id, content: JSON.stringify({ error: 'knowledge_unavailable' }) })
          console.error('[mensageria/botAdapter] falha na ferramenta', call.name, err)
        }
        continue
      }

      if (aggEntity) {
        // Agrupamento/contagem: não é uma listagem de itens (sem foto, sem cabeçalho de cartão,
        // sem paginação — GROUP BY já cobre 100% das categorias reais numa chamada só). Ramo
        // próprio, separado do fluxo de linhas normal.
        try {
          const agg = await aggregateEntity(aggEntity, call.input, { tenantId })
          if ('error' in agg) {
            messages.push({ role: 'tool_result', toolCallId: call.id, content: JSON.stringify({ erro: agg.error, detalhes: agg.detalhes }) })
          } else if (agg.grupos.length === 0) {
            messages.push({
              role: 'tool_result', toolCallId: call.id,
              content: JSON.stringify({ aviso: (await botText('mensageria_bot_aviso_agregado_vazio', tenantId, clientId)) ?? '' }),
            })
          } else {
            messages.push({
              role: 'tool_result', toolCallId: call.id,
              content: JSON.stringify({
                aviso: (await botText('mensageria_bot_aviso_agregado', tenantId, clientId, { campo: agg.campo })) ?? '',
                grupos: agg.grupos,
              }),
            })
          }
        } catch (err) {
          messages.push({ role: 'tool_result', toolCallId: call.id, content: JSON.stringify({ error: 'data_query_failed' }) })
          console.error('[mensageria/botAdapter] falha na ferramenta', call.name, err)
        }
        continue
      }

      let resultText: string
      try {
        let rows: any[]
        let compareInfo: { camposUsados: string[]; operacao: string; criterio: string } | null = null
        let pagingInfo: { totalCount: number; page: number; pageSize: number } | null = null

        if (entity) {
          const resolved = await resolveEntity(entity, call.input, { tenantId })
          rows = resolved.rows
          pagingInfo = { totalCount: resolved.totalCount, page: resolved.page, pageSize: resolved.pageSize }
        } else if (cmpEntity) {
          // Comparação/ranking: a aritmética roda em compareEntity() (código, não LLM) — o
          // resultado já vem com o(s) item(ns) vencedor(es) e o campo _total_calculado pronto.
          const cmp = await compareEntity(cmpEntity, call.input, { tenantId })
          if ('error' in cmp) {
            messages.push({ role: 'tool_result', toolCallId: call.id, content: JSON.stringify({ erro: cmp.error, detalhes: cmp.detalhes }) })
            continue
          }
          rows = cmp.rows
          compareInfo = { camposUsados: cmp.camposUsados, operacao: cmp.operacao, criterio: cmp.criterio }
        } else {
          rows = []
        }

        let resultPayload: any = rows
        if (activeEntity) {
          const imageFields = activeEntity.relations.filter((r) => r.is_image).map((r) => r.name)
          // Intenção do visitante pra ESTA pergunta, extraída pelo LLM (nunca hardcoded por
          // palavra-chave) — ver addPhotoIntentParam. Sem pedido explícito, não coleta/envia
          // nenhuma foto, mesmo que a entidade tenha relations de imagem disponíveis.
          const wantsPhotos = call.input?.incluir_fotos === true || call.input?.incluir_fotos === 'true'
          // Cabeçalho/rótulo do item: coluna marcada is_group_header; fallback = 1ª coluna texto
          // selecionável. Tudo dirigido por config — genérico p/ qualquer segmento.
          const headerCol = activeEntity.columns.find((c) => c.is_group_header)?.name
            ?? activeEntity.columns.find((c) => c.selectable && c.type === 'text')?.name

          let idx = 0
          let foundImagesInCall = false
          for (const row of rows) {
            idx++
            const urls = wantsPhotos ? collectRowImages(row, imageFields) : []
            if (urls.length > 0) { anyImages = true; foundImagesInCall = true }
            const key = String(row?.[activeEntity.identityColumn] ?? (headerCol ? row?.[headerCol] : undefined) ?? `item_${idx}`)
            if (!itemsByKey.has(key)) {
              const header = headerCol && row?.[headerCol] != null ? String(row[headerCol]) : ''
              itemsByKey.set(key, { header, images: urls })
            }
          }

          // Sanitiza as URLs de imagem antes de mostrar ao LLM (ele nunca cola link — não recebe).
          const sanitized = rows.map((r) => sanitizeRowForLlm(r, imageFields))

          // Avisos explícitos DENTRO dos dados, não só na persona — uma regra abstrata escrita
          // antes (ex.: "não invente campo não mapeado") não é seguida com confiabilidade. O
          // modelo segue muito melhor um aviso textual que chega junto com o resultado.
          const avisos: string[] = []
          if (rows.length === 0) {
            // Resultado vazio: o aviso de "campos disponíveis" NÃO entra — listar os nomes dos
            // campos com resultado vazio faz o LLM inferir "a entidade existe → temos o produto"
            // e responder "sim, temos" contradizendo o zero resultados.
            avisos.push((await botText('mensageria_bot_aviso_consulta_vazia', tenantId, clientId)) ?? '')
          } else {
            if (compareInfo) {
              // O item já foi selecionado pelo CÓDIGO — o LLM só narra, nunca recalcula.
              avisos.push(
                (await botText('mensageria_bot_aviso_comparacao', tenantId, clientId, {
                  campos: compareInfo.camposUsados.join(' + '),
                  criterio: compareInfo.criterio,
                })) ?? '',
              )
            }
            if (imageFields.length > 0 && wantsPhotos && !foundImagesInCall) {
              avisos.push((await botText('mensageria_bot_aviso_sem_foto', tenantId, clientId)) ?? '')
            }
            if (pagingInfo && pagingInfo.totalCount > pagingInfo.page * pagingInfo.pageSize) {
              // Resultado cortado por paginação — o LLM precisa saber o total real pra nunca dar
              // a entender que isso é tudo que existe, e saber como pedir a próxima leva.
              const shown = Math.min(pagingInfo.page * pagingInfo.pageSize, pagingInfo.totalCount)
              avisos.push(
                (await botText('mensageria_bot_aviso_paginacao', tenantId, clientId, {
                  quantidade: String(rows.length),
                  total: String(pagingInfo.totalCount),
                  mostrados: String(shown),
                  proxima_pagina: String(pagingInfo.page + 1),
                })) ?? '',
              )
            }
            const availableFields = [
              ...activeEntity.columns.filter((c) => c.selectable).map((c) => c.name),
              ...activeEntity.relations.map((r) => r.name),
            ]
            avisos.push(
              (await botText('mensageria_bot_aviso_campos', tenantId, clientId, { campos: availableFields.join(', ') })) ?? '',
            )
          }
          resultPayload = { aviso: avisos.join(' '), resultados: sanitized }
        }
        resultText = JSON.stringify(resultPayload)
      } catch (err) {
        resultText = JSON.stringify({ error: 'Falha ao consultar os dados.' })
        console.error('[mensageria/botAdapter] falha na ferramenta', call.name, err)
      }
      messages.push({ role: 'tool_result', toolCallId: call.id, content: resultText })
    }

    if (i === MAX_TOOL_ITERATIONS - 1) {
      // Última iteração já usada em tool calls — força uma resposta final sem novas ferramentas.
      const final = await llm.completeWithTools(persona, messages, [], 1024)
      finalText = final.content
    }
  }

  const items = Array.from(itemsByKey.entries()).map(([key, v]) => ({ key, header: v.header, images: v.images }))
  const allImages: string[] = []
  for (const it of items) for (const u of it.images) if (!allImages.includes(u)) allImages.push(u)

  // Modo cartão: vários itens E pelo menos uma foto real → agrupa por item (cabeçalho + info + fotos
  // daquele item). Item único ou sem foto nenhuma → fluxo plano (texto + eventuais fotos em lote).
  if (items.length > 1 && anyImages) {
    const cards = await buildCards(llm, persona, messages, items, tenantId, clientId)
    if (cards) return { kind: 'cards', intro: cards.intro, outro: cards.outro, cards: cards.cards }
    // formatação falhou → cai no plano abaixo, sem quebrar
  }

  return { kind: 'flat', text: finalText || null, images: allImages.slice(0, MAX_IMAGES_PER_REPLY) }
}

/**
 * Envio real pelo canal — hoje só WhatsApp (Evolution API). Falha aqui nunca derruba a
 * ingestão: a mensagem já está gravada e visível na plataforma; delivery_status registra
 * se o envio real deu certo, pro atendente ver e poder reagir a uma falha.
 */
async function deliverIfWhatsApp(
  messageId: string | null,
  channelType: string,
  provider: string | null,
  config: WhatsAppSendConfig | null,
  phone: string | null,
  payload: { kind: 'text'; text: string } | { kind: 'image'; url: string },
): Promise<void> {
  if (!messageId || channelType !== 'whatsapp' || !config || !phone) return
  try {
    const { rows: convRows } = await pool.query(
      `SELECT conversation_id FROM ${SCHEMA}.messages WHERE id = $1`,
      [messageId],
    )
    const conversationId: string | null = convRows[0]?.conversation_id ?? null
    const result = payload.kind === 'text'
      ? await sendWhatsAppMessage(provider, config, phone, payload.text, conversationId)
      : await sendWhatsAppMedia(provider, config, phone, payload.url, undefined, conversationId)
    await pool.query(
      `UPDATE ${SCHEMA}.messages SET delivery_status = $1, external_id = COALESCE($2, external_id) WHERE id = $3`,
      [result.ok ? 'sent' : 'failed', result.externalId ?? null, messageId],
    )
    if (!result.ok) console.error('[mensageria/botAdapter] falha no envio real Evolution:', result.error)
  } catch (err) {
    console.error('[mensageria/botAdapter] exceção no envio real Evolution:', err)
  }
}

async function handoffToHuman(
  conversationId: string,
  tenantId: string,
  clientId: string | null,
  inboxId: string,
  channelType: string,
  provider: string | null,
  config: WhatsAppSendConfig | null,
  phone: string | null,
  reason: string,
): Promise<void> {
  await pool.query(`UPDATE ${SCHEMA}.conversations SET handled_by_bot = false WHERE id = $1`, [conversationId])
  await pool.query(
    `INSERT INTO ${SCHEMA}.conversation_events (conversation_id, event_type, actor_id, payload)
     VALUES ($1, 'bot_handoff', NULL, $2::jsonb)`,
    [conversationId, JSON.stringify({ reason })],
  )
  await pool.query(`UPDATE ${SCHEMA}.bot_sessions SET active = false, updated_at = now() WHERE conversation_id = $1`, [conversationId])

  const contact = await loadContact(conversationId)
  if (!contact) return
  const text = await botText('mensageria_bot_handoff', tenantId, clientId)
  if (!text) return // sem o template não se envia mensagem inventada pelo código
  const { messageId } = await ingestMessage({
    tenantId,
    clientId,
    inboxId,
    contact,
    direction: 'outbound',
    senderType: 'bot',
    content: text,
  })
  await deliverIfWhatsApp(messageId, channelType, provider, config, phone, { kind: 'text', text })
}

/**
 * Ponto de entrada — chamado por ingestMessage() a cada mensagem inbound de contato.
 * Resolve se existe bot_flow ativo pra essa conversa e, se sim, roda uma rodada:
 * ou responde (com tool-use quando aplicável) ou transfere pra fila humana.
 */
export async function maybeRunBot(conversationId: string, tenantId: string, extraContext?: string | null): Promise<void> {
  // Bot só responde com o módulo Mensageria contratado (decisão de 2026-11-16): nos cenários com
  // histórico no CRM sem Mensageria, a mensagem é guardada mas nunca respondida pelo bot.
  if (!(await hasMensageriaModule(tenantId))) return
  const { rows: convRows } = await pool.query(
    `SELECT c.id, c.client_id, c.assignee_id, c.inbox_id, ib.channel_type, ib.provider, ib.config, COALESCE(ct.phone, ct.attributes->>'lid') AS phone, ct.lead_uuid
       FROM ${SCHEMA}.conversations c
       JOIN ${SCHEMA}.inboxes ib ON ib.id = c.inbox_id
       JOIN ${SCHEMA}.contacts ct ON ct.id = c.contact_id
      WHERE c.id = $1`,
    [conversationId],
  )
  const conv = convRows[0]
  if (!conv) return
  if (conv.channel_type === 'manual') return // atendimento manual (registrado pelo próprio atendente) nunca passa pelo bot
  if (conv.assignee_id) return // já está com um humano — bot não interfere

  const { rows: flowRows } = await pool.query(
    `SELECT id, handoff_rules
       FROM ${SCHEMA}.bot_flows
      WHERE tenant_id = $1 AND is_active = true AND (client_id = $2 OR client_id IS NULL)
      ORDER BY client_id NULLS LAST
      LIMIT 1`,
    [tenantId, conv.client_id],
  )
  const flow = flowRows[0]
  if (!flow) return

  const { rows: existingSession } = await pool.query(
    `SELECT state, active FROM ${SCHEMA}.bot_sessions WHERE conversation_id = $1`,
    [conversationId],
  )
  if (existingSession[0] && !existingSession[0].active) return // já foi feito handoff — bot fica quieto até um humano assumir

  const { rows: sessionRows } = await pool.query(
    `INSERT INTO ${SCHEMA}.bot_sessions (conversation_id, flow_id, state)
     VALUES ($1, $2, '{"turns":0}'::jsonb)
     ON CONFLICT (conversation_id) DO UPDATE SET flow_id = $2
     RETURNING state`,
    [conversationId, flow.id],
  )
  const turns = ((sessionRows[0]?.state?.turns as number | undefined) || 0) + 1

  const { rows: lastMsgRows } = await pool.query(
    `SELECT content FROM ${SCHEMA}.messages
      WHERE conversation_id = $1 AND direction = 'inbound' AND sender_type = 'contact'
      ORDER BY created_at DESC LIMIT 1`,
    [conversationId],
  )
  const lastInbound: string = lastMsgRows[0]?.content || ''

  const rules: HandoffRules = flow.handoff_rules || {}
  // maxTurns null/ausente = tenant não sobrepôs; segue o padrão do segmento (editável pelo
  // Master em /admin/master/segments) em vez de nunca disparar handoff por turno.
  const effectiveMaxTurns = rules.maxTurns ?? (await resolveSegment(tenantId, conv.client_id).catch(() => null))?.chatbot_max_turns_default ?? 6
  const keywordHit = !!rules.keywords?.length && matchesHandoffKeyword(lastInbound, rules.keywords)
  const turnsExceeded = turns >= effectiveMaxTurns

  if (keywordHit || turnsExceeded) {
    await handoffToHuman(conversationId, tenantId, conv.client_id, conv.inbox_id, conv.channel_type, conv.provider, conv.config, conv.phone, keywordHit ? 'keyword' : 'max_turns')
    return
  }

  await pool.query(`UPDATE ${SCHEMA}.conversations SET handled_by_bot = true WHERE id = $1`, [conversationId])
  await pool.query(
    `UPDATE ${SCHEMA}.bot_sessions SET state = jsonb_set(state, '{turns}', $2::text::jsonb), updated_at = now() WHERE conversation_id = $1`,
    [conversationId, turns],
  )

  // runBotReply pode falhar de verdade (timeout/erro do provider LLM, não só conteúdo vazio) —
  // nesses casos o contato NÃO pode ficar sem nenhuma resposta; melhor uma mensagem genérica
  // de desculpa do que silêncio total (silêncio parece bot quebrado; a mensagem deixa claro
  // que ele está ativo e convida a tentar de novo).
  let reply: BotReply | null = null
  try {
    reply = await runBotReply(conversationId, tenantId, conv.client_id, extraContext)
  } catch (err) {
    console.error('[mensageria/botAdapter] falha ao gerar resposta do bot:', err)
  }

  const contact = await loadContact(conversationId)
  if (!contact) return

  // Trilha de auditoria pro CRM (Atividades do lead) — só quando este contato já está
  // vinculado a um lead real; conversa de visitante anônimo (webchat sem lead_uuid) não
  // tem onde registrar. Best-effort, nunca bloqueia o envio real da resposta.
  const leadUuid: string | null = conv.lead_uuid || null
  const logBotActivity = (descricao: string) => {
    if (!leadUuid) return
    logAiAtividade({ leadUuid, tenantId, clientId: conv.client_id, descricao }).catch(() => {})
  }

  const sendBotText = async (text: string) => {
    const { messageId } = await ingestMessage({
      tenantId, clientId: conv.client_id, inboxId: conv.inbox_id, contact,
      direction: 'outbound', senderType: 'bot', content: text,
    })
    await deliverIfWhatsApp(messageId, conv.channel_type, conv.provider, conv.config, conv.phone, { kind: 'text', text })
  }

  // Mensagem de erro curada no editor (mensageria_bot_erro). Sem ela, o bot não envia texto inventado.
  const FALLBACK = await botText('mensageria_bot_erro', tenantId, conv.client_id)

  if (!reply) {
    if (FALLBACK) await sendBotText(FALLBACK)
    logBotActivity('Bot respondeu automaticamente (não conseguiu processar a pergunta — mensagem padrão de tentar novamente).')
    return
  }

  if (reply.kind === 'cards') {
    // Agrupamento premium por item: intro → (cabeçalho+info + fotos daquele item) por item → outro.
    if (reply.intro) await sendBotText(reply.intro)
    for (const card of reply.cards) {
      const body = card.text ? `${card.header}\n\n${card.text}` : card.header
      // 1 mensagem 'card' (cabeçalho+info + galeria) — representação premium na plataforma.
      const { messageId } = await ingestMessage({
        tenantId, clientId: conv.client_id, inboxId: conv.inbox_id, contact,
        direction: 'outbound', senderType: 'bot',
        content: body, contentType: 'card', attachments: card.images.map((url) => ({ url })),
      })
      // WhatsApp real não tem cartão: manda o texto e depois cada foto daquele item, em sequência.
      await deliverIfWhatsApp(messageId, conv.channel_type, conv.provider, conv.config, conv.phone, { kind: 'text', text: body })
      for (const url of card.images) {
        await deliverIfWhatsApp(messageId, conv.channel_type, conv.provider, conv.config, conv.phone, { kind: 'image', url })
      }
    }
    if (reply.outro) await sendBotText(reply.outro)
    const resumo = [reply.intro, ...reply.cards.map((c) => c.header), reply.outro].filter(Boolean).join(' | ')
    logBotActivity(`Bot respondeu automaticamente: ${resumo}`)
    return
  }

  // Fluxo plano: texto primeiro, depois as fotos em lote (mesma ordem de um atendente no WhatsApp).
  const images = reply.images
  const finalText = reply.text || (images.length > 0 ? null : FALLBACK)
  if (finalText) await sendBotText(finalText)
  // (sem texto e sem fotos e sem template de erro: nada é enviado, o erro já foi registrado no log)
  for (const url of images) {
    const { messageId } = await ingestMessage({
      tenantId, clientId: conv.client_id, inboxId: conv.inbox_id, contact,
      direction: 'outbound', senderType: 'bot',
      content: null, contentType: 'image', attachments: [{ url }],
    })
    await deliverIfWhatsApp(messageId, conv.channel_type, conv.provider, conv.config, conv.phone, { kind: 'image', url })
  }
  logBotActivity(finalText ? `Bot respondeu automaticamente: ${finalText}` : `Bot enviou ${images.length} foto(s) automaticamente.`)
}
