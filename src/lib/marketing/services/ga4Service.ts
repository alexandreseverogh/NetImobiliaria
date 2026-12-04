/**
 * GA4 — Fase 0 (docs/PLANO_DASHBOARD_3_CAMADAS.md).
 *
 * Só o gate de configuração nesta fase — nenhuma chamada à GA4 Data API ainda (fica pra
 * Fase 6). `hasGa4Configured` resolve a mesma cascata já usada por page_id/pixel_id/
 * instagram_actor_id: override do cliente > config do tenant. Presença do Property ID
 * (não o Measurement ID client-side) é o que define "configurado" aqui — é o que a GA4
 * Data API exige pra ler dado de sessão/audiência.
 *
 * `tenants.website`/`clientes.website` (já existentes) nunca implicam GA4 configurado —
 * são campos independentes; GA4 precisa do passo extra e deliberado de colar o Property ID.
 */
import pool from '@/lib/database/connection'

/**
 * Verifica se há um Property ID GA4 configurado no escopo (cliente, com fallback pro
 * tenant; ou só tenant quando clientId é null/undefined). Nunca lança — ausência de
 * configuração é um estado normal e esperado, degradado graciosamente pelos callers.
 */
export async function hasGa4Configured(tenantId: string, clientId?: string | null): Promise<boolean> {
  if (clientId) {
    const { rows } = await pool.query(
      `SELECT COALESCE(c.ga4_property_id, t.ga4_property_id) AS property_id
         FROM public.tenants t
         LEFT JOIN public.clientes c ON c.uuid = $2::uuid AND c.tenant_id = t.id
        WHERE t.id = $1::uuid
        LIMIT 1`,
      [tenantId, clientId],
    )
    const propertyId = rows[0]?.property_id as string | null | undefined
    return !!propertyId && propertyId.trim().length > 0
  }

  const { rows } = await pool.query(
    `SELECT ga4_property_id FROM public.tenants WHERE id = $1::uuid LIMIT 1`,
    [tenantId],
  )
  const propertyId = rows[0]?.ga4_property_id as string | null | undefined
  return !!propertyId && propertyId.trim().length > 0
}

/** Resolve o Property ID efetivo no escopo (cascata cliente>tenant, igual
 *  `hasGa4Configured`) — ou `null` se nenhum estiver configurado. */
export async function resolveGa4PropertyId(tenantId: string, clientId?: string | null): Promise<string | null> {
  const { rows } = await pool.query(
    `SELECT COALESCE(c.ga4_property_id, t.ga4_property_id) AS property_id
       FROM public.tenants t
       LEFT JOIN public.clientes c ON c.uuid = $2::uuid AND c.tenant_id = t.id
      WHERE t.id = $1::uuid
      LIMIT 1`,
    [tenantId, clientId ?? null],
  )
  const propertyId = rows[0]?.property_id as string | null | undefined
  return propertyId && propertyId.trim().length > 0 ? propertyId : null
}

/** E-mail do service account da plataforma — seguro de expor na UI: é exatamente o que o
 *  tenant precisa colar em "Compartilhar acesso" na propriedade GA4 dele (Viewer). `null`
 *  quando a credencial não está configurada nesta instância. */
export function getGa4ServiceAccountEmail(): string | null {
  const keyRaw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY
  if (!keyRaw) return null
  try {
    return JSON.parse(keyRaw).client_email ?? null
  } catch {
    return null
  }
}

/**
 * Token de Service Account pra GA4 Data API — mesmo padrão exato de
 * `getServiceAccountToken()` em `src/lib/google/calendarService.ts` (mesma chave
 * `GOOGLE_SERVICE_ACCOUNT_KEY` já usada pro Calendário da empresa — este é o MESMO service
 * account da plataforma, só com escopo diferente). Pré-requisito real, fora do nosso
 * controle: o tenant precisa ter adicionado o e-mail deste service account como "Viewer" na
 * propriedade GA4 dele (mesma mecânica de compartilhamento já usada no Calendar).
 */
async function getGa4ServiceAccountToken(): Promise<string> {
  const keyRaw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY
  if (!keyRaw) throw new Error('GOOGLE_SERVICE_ACCOUNT_KEY não configurada')
  // Remove BOM (U+FEFF, comum em arquivos salvos no Windows) e espaços antes do parse.
  const key = JSON.parse(keyRaw.replace(/^﻿/, '').trim())

  const now = Math.floor(Date.now() / 1000)
  const claim = {
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify(claim)).toString('base64url')
  const unsigned = `${header}.${payload}`

  const { createSign } = await import('crypto')
  const sign = createSign('RSA-SHA256')
  sign.update(unsigned)
  const signature = sign.sign(key.private_key).toString('base64url')
  const assertion = `${unsigned}.${signature}`

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  if (!resp.ok) throw new Error(`GA4 Service Account token error: ${await resp.text()}`)
  const json = await resp.json()
  return json.access_token as string
}

export interface Ga4ChannelRow {
  channel: string
  sessions: number
  engagementRate: number
}

export interface Ga4CityRow {
  city: string
  country: string
  sessions: number
  users: number
}

export interface Ga4AudienceSummary {
  propertyId: string
  totalSessions: number
  avgEngagementRate: number
  totalUsers: number
  totalPageViews: number
  byChannel: Ga4ChannelRow[]
  byCity: Ga4CityRow[]
}

/**
 * Chamada real à GA4 Data API (`runReport`). Nunca inventa dado — erro real da API do Google
 * (property sem acesso, service account não autorizado, etc.) propaga como exceção; quem
 * chama decide como degradar (ver `getGa4AudienceSummary` abaixo, que nunca lança, só
 * `available:false`).
 */
async function runGa4Request(propertyId: string, body: unknown): Promise<any> {
  const token = await getGa4ServiceAccountToken()
  const resp = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!resp.ok) {
    throw new Error(`GA4 Data API error (${resp.status}): ${await resp.text()}`)
  }
  return resp.json()
}

async function runGa4Report(propertyId: string, startDate: string, endDate: string): Promise<Ga4AudienceSummary> {
  const dateRanges = [{ startDate, endDate }]

  // 1) Por canal de origem (sessões e engajamento)
  const channelJson = await runGa4Request(propertyId, {
    dateRanges,
    dimensions: [{ name: 'sessionDefaultChannelGroup' }],
    metrics: [{ name: 'sessions' }, { name: 'engagementRate' }],
  })
  const byChannel: Ga4ChannelRow[] = (channelJson.rows ?? []).map((r: any) => ({
    channel: r.dimensionValues?.[0]?.value ?? 'Unknown',
    sessions: Number(r.metricValues?.[0]?.value ?? 0),
    engagementRate: Number(r.metricValues?.[1]?.value ?? 0),
  }))
  const totalSessions = byChannel.reduce((sum, c) => sum + c.sessions, 0)
  const avgEngagementRate = totalSessions > 0
    ? byChannel.reduce((sum, c) => sum + c.engagementRate * c.sessions, 0) / totalSessions
    : 0

  // 2) Totais de usuários e visualizações de página (sem dimensão = uma linha agregada)
  const totalsJson = await runGa4Request(propertyId, {
    dateRanges,
    metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
  })
  const totalsRow = totalsJson.rows?.[0]?.metricValues ?? []
  const totalUsers = Number(totalsRow[0]?.value ?? 0)
  const totalPageViews = Number(totalsRow[1]?.value ?? 0)

  // 3) Origem geográfica: top 10 cidades (com país), ordenadas por sessões
  const cityJson = await runGa4Request(propertyId, {
    dateRanges,
    dimensions: [{ name: 'country' }, { name: 'city' }],
    metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
    orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    limit: 10,
  })
  const byCity: Ga4CityRow[] = (cityJson.rows ?? []).map((r: any) => ({
    country: r.dimensionValues?.[0]?.value ?? '',
    city: r.dimensionValues?.[1]?.value ?? 'Desconhecida',
    sessions: Number(r.metricValues?.[0]?.value ?? 0),
    users: Number(r.metricValues?.[1]?.value ?? 0),
  }))

  return { propertyId, totalSessions, avgEngagementRate, totalUsers, totalPageViews, byChannel, byCity }
}

export type Ga4AudienceResult =
  | { available: true; summary: Ga4AudienceSummary }
  | { available: false; reason: 'ga4_no_website' | 'ga4_not_configured' | 'ga4_platform_unavailable' | 'ga4_api_error'; message: string }

/**
 * Ponto de entrada único do widget/lente — nunca lança, sempre degrada graciosamente com um
 * motivo explícito (mesma disciplina de `hasCrmModule`/Visão 4).
 */
export async function getGa4AudienceSummary(tenantId: string, clientId: string | null, startDate: string, endDate: string): Promise<Ga4AudienceResult> {
  const status = await getGa4ConfigStatus(tenantId, clientId)
  if (!status.hasWebsite) {
    return { available: false, reason: 'ga4_no_website', message: 'Cadastre o site da empresa antes de conectar o Google Analytics.' }
  }
  if (!status.isConfigured) {
    return { available: false, reason: 'ga4_not_configured', message: 'Conecte o Google Analytics (Property ID) em Configurações para ver a audiência do site.' }
  }
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    return { available: false, reason: 'ga4_platform_unavailable', message: 'Integração GA4 ainda não disponível nesta instância da plataforma.' }
  }
  const propertyId = await resolveGa4PropertyId(tenantId, clientId)
  if (!propertyId) {
    return { available: false, reason: 'ga4_not_configured', message: 'Conecte o Google Analytics (Property ID) em Configurações para ver a audiência do site.' }
  }
  try {
    const summary = await runGa4Report(propertyId, startDate, endDate)
    return { available: true, summary }
  } catch (err: any) {
    console.error('[ga4Service] runGa4Report falhou:', err?.message ?? err)
    return { available: false, reason: 'ga4_api_error', message: 'Não foi possível ler os dados do Google Analytics agora — confirme se o service account da plataforma foi adicionado como Viewer na propriedade GA4.' }
  }
}

export interface Ga4ConfigStatus {
  /** false = nenhum website cadastrado ainda (nem no tenant, nem no cliente escopado) —
   *  pré-requisito mais básico que "GA4 não configurado", nudge diferente na UI. */
  hasWebsite: boolean
  /** false = website existe mas o Property ID GA4 nunca foi conectado. */
  isConfigured: boolean
}

/** Resolve os 2 estados de ausência distintos descritos no plano (Fase 0, item 2 da
 *  pergunta original do usuário) — pra a UI (Fase 6) escolher o nudge certo. */
export async function getGa4ConfigStatus(tenantId: string, clientId?: string | null): Promise<Ga4ConfigStatus> {
  const { rows } = await pool.query(
    `SELECT
       COALESCE(c.website, t.website) AS website,
       COALESCE(c.ga4_property_id, t.ga4_property_id) AS property_id
     FROM public.tenants t
     LEFT JOIN public.clientes c ON c.uuid = $2::uuid AND c.tenant_id = t.id
    WHERE t.id = $1::uuid
    LIMIT 1`,
    [tenantId, clientId ?? null],
  )
  const row = rows[0] as { website: string | null; property_id: string | null } | undefined
  const website = row?.website ?? null
  const propertyId = row?.property_id ?? null
  return {
    hasWebsite: !!website && website.trim().length > 0,
    isConfigured: !!propertyId && propertyId.trim().length > 0,
  }
}
