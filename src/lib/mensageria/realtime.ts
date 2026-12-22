/**
 * Tempo real do Mensageria via Redis Pub/Sub → SSE.
 *
 * E5 (docs/PLANO_MENSAGERIA_ESCALA.md): uma ÚNICA conexão Redis de subscribe por processo, com
 * distribuição interna para as conexões SSE locais. Antes, cada aba aberta abria uma conexão
 * Redis própria; com centenas de abas isso esgotava conexões e memória.
 *
 * Fail-safe: sem Redis, publish() é no-op e subscribe devolve null — a aplicação segue funcional,
 * só sem atualização ao vivo (mesmo padrão de tolerância de redis-client.ts).
 *
 * Ver docs/PLANO_MENSAGERIA.md seção 6.
 */
import { getRedisClient } from '@/lib/cache/redis-client'
import type Redis from 'ioredis'

export type MensageriaEvent =
  | { type: 'message.created'; conversationId: string; message: any }
  | { type: 'conversation.updated'; conversationId: string; patch: any }

/** Limites de conexões SSE abertas (E5). Acima disso, a rota responde 429. */
export const MAX_SSE_PER_TENANT = Number(process.env.MENSAGERIA_SSE_MAX_PER_TENANT) || 300
export const MAX_SSE_PER_USER = Number(process.env.MENSAGERIA_SSE_MAX_PER_USER) || 5

function channelFor(tenantId: string): string {
  return `mensageria:${tenantId}`
}

/** Publica um evento para todos os assinantes do tenant (outras abas/atendentes). */
export function publishMensageriaEvent(tenantId: string, event: MensageriaEvent): void {
  const client = getRedisClient()
  if (!client) return
  client.publish(channelFor(tenantId), JSON.stringify(event)).catch(() => {})
}

// ── Estado do processo (uma conexão de subscribe, fan-out local) ──────────────────────────────
let sharedSub: Redis | null = null
const listenersByTenant = new Map<string, Set<(event: MensageriaEvent) => void>>()
const sseCountByTenant = new Map<string, number>()
const sseCountByUser = new Map<string, number>()

function ensureSharedSubscriber(): Redis | null {
  if (sharedSub) return sharedSub
  const base = getRedisClient()
  if (!base) return null
  sharedSub = base.duplicate()
  sharedSub.on('message', (channel, raw) => {
    const tenantId = channel.replace(/^mensageria:/, '')
    const set = listenersByTenant.get(tenantId)
    if (!set || set.size === 0) return
    let event: MensageriaEvent
    try {
      event = JSON.parse(raw)
    } catch {
      return // payload inválido — ignora
    }
    for (const fn of set) fn(event)
  })
  return sharedSub
}

/**
 * Registra um ouvinte para o tenant. A assinatura no canal Redis é feita uma vez por tenant
 * (quando o primeiro ouvinte chega) e desfeita quando o último sai.
 */
export function subscribeMensageriaEvents(
  tenantId: string,
  onMessage: (event: MensageriaEvent) => void,
): { unsubscribe: () => void } | null {
  const sub = ensureSharedSubscriber()
  if (!sub) return null

  let set = listenersByTenant.get(tenantId)
  if (!set) {
    set = new Set()
    listenersByTenant.set(tenantId, set)
    sub.subscribe(channelFor(tenantId)).catch(() => {})
  }
  set.add(onMessage)

  return {
    unsubscribe: () => {
      const current = listenersByTenant.get(tenantId)
      if (!current) return
      current.delete(onMessage)
      if (current.size === 0) {
        listenersByTenant.delete(tenantId)
        sharedSub?.unsubscribe(channelFor(tenantId)).catch(() => {})
      }
    },
  }
}

/**
 * Controle de admissão das conexões SSE. Devolve false quando o tenant ou o usuário já está no
 * limite. Quem recebe true DEVE chamar releaseSseSlot ao fechar a conexão.
 */
export function acquireSseSlot(tenantId: string, userId: string): boolean {
  const tenantCount = sseCountByTenant.get(tenantId) ?? 0
  const userCount = sseCountByUser.get(userId) ?? 0
  if (tenantCount >= MAX_SSE_PER_TENANT || userCount >= MAX_SSE_PER_USER) return false
  sseCountByTenant.set(tenantId, tenantCount + 1)
  sseCountByUser.set(userId, userCount + 1)
  return true
}

export function releaseSseSlot(tenantId: string, userId: string): void {
  const t = (sseCountByTenant.get(tenantId) ?? 1) - 1
  const u = (sseCountByUser.get(userId) ?? 1) - 1
  if (t <= 0) sseCountByTenant.delete(tenantId); else sseCountByTenant.set(tenantId, t)
  if (u <= 0) sseCountByUser.delete(userId); else sseCountByUser.set(userId, u)
}

/** Para testes e diagnóstico: quantas conexões Redis de subscribe este processo mantém (0 ou 1). */
export function sseDiagnostics() {
  return {
    redisSubscriber: sharedSub ? 1 : 0,
    tenantsSubscribed: listenersByTenant.size,
    sseByTenant: Object.fromEntries(sseCountByTenant),
  }
}
