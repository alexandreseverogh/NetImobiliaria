/**
 * Textos do bot (descrições de ferramentas, prompts de formatação, avisos, contexto de página).
 *
 * Regra do projeto: nenhum texto de instrução do bot fica no código. Tudo vem do editor de prompts
 * (system_prompt_templates), com a cascata Cliente → Tenant → Segmento → Global. Este módulo só
 * carrega os templates e preenche as variáveis. Cache curto (60 s) pra não consultar o banco a
 * cada turno; uma edição no editor vale em até 1 minuto.
 */
import { resolveSegment } from '@/lib/intelligence/segmentResolver'
import { resolvePromptTemplate } from '@/lib/intelligence/promptResolver'
import { renderPrompt } from '@/lib/intelligence/promptRenderer'

export type BotTexts = Record<string, string>

/** Todos os templates de ferramenta/formatação/contexto usados pelo bot (ver migrações 2026-12-22). */
export const BOT_TOOL_TEXT_KEYS = [
  'mensageria_bot_tool_kb_descricao',
  'mensageria_bot_tool_kb_pergunta',
  'mensageria_bot_tool_buscar_fallback',
  'mensageria_bot_tool_comparar',
  'mensageria_bot_tool_comparar_campos',
  'mensageria_bot_tool_comparar_dica_combinar',
  'mensageria_bot_tool_comparar_operacao',
  'mensageria_bot_tool_comparar_criterio',
  'mensageria_bot_tool_agrupar',
  'mensageria_bot_tool_agrupar_campo_multi',
  'mensageria_bot_tool_agrupar_campo_fixo',
  'mensageria_bot_tool_foto',
  'mensageria_bot_tool_pagina',
  'mensageria_bot_tool_filtro',
  'mensageria_bot_tipo_texto',
  'mensageria_bot_tipo_numero',
  'mensageria_bot_tipo_booleano',
  'mensageria_bot_formatar_cards',
  'mensageria_bot_contexto_pagina',
] as const

const TTL_MS = 60_000
const cache = new Map<string, { at: number; texts: BotTexts }>()

/**
 * Carrega os templates (cru, com {{variáveis}} ainda não preenchidas) para o tenant/cliente.
 * Template ausente vira string vazia e um erro no log — nunca um texto inventado no código.
 */
export async function loadBotTexts(
  tenantId: string,
  clientId: string | null,
  keys: readonly string[] = BOT_TOOL_TEXT_KEYS,
): Promise<BotTexts> {
  const cacheKey = `${tenantId}|${clientId ?? ''}|${keys.join(',')}`
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.texts

  const segment = await resolveSegment(tenantId, clientId)
  const texts: BotTexts = {}
  for (const key of keys) {
    const template = await resolvePromptTemplate(key, { segmentId: segment?.id ?? null, tenantId, clientId })
    if (template == null) {
      console.error(`[mensageria/bot] template '${key}' ausente — cadastre em /admin/master/prompts`)
      texts[key] = ''
    } else {
      texts[key] = template
    }
  }
  cache.set(cacheKey, { at: Date.now(), texts })
  return texts
}

/** Preenche as variáveis {{chave}} de um template carregado. */
export function fillBotText(template: string, vars: Record<string, string> = {}): string {
  return renderPrompt(template, vars)
}
