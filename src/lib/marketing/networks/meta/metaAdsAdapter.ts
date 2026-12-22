import axios from 'axios';
import fs from 'fs';
import crypto from 'crypto';
import FormData from 'form-data';
import type {
  AdNetworkService,
  CreateCampaignInput,
  CreateCampaignResult,
  DateRange,
  NetworkInsight,
  TargetingResult,
  UploadResult,
} from '../types';
import {
  assertAdSetOutboundFields,
  assertCustomEventType,
  assertMetaInsightsRows,
  extractMetaMutateId,
} from '../apiSchemas';
import {
  ALREADY_FETCHED_META_FIELDS,
  buildCustomMetrics,
  type SegmentMetric,
} from '../../services/segmentMetricCatalogService';

// ── Tier 3 do plano "Loop do ICP" (2026-09-04) — Custom Audience / Lookalike ────────────────
// Fonte do contrato de API: developers.facebook.com/docs/marketing-api/audiences (consultado
// nesta sessão, não memória). Só Meta suporta isso hoje entre os adapters reais — por isso
// vive como método extra da classe, fora da interface AdNetworkService genérica (mesmo padrão
// de fetchRecommendations acima).
export interface CustomAudienceMatchRow {
  email?: string;
  phone?: string; // formato livre — normalizePhoneForMatch() extrai só os dígitos
}

export interface CreateAudienceResult {
  externalId: string;
}

export interface AudienceStatusResult {
  /** Código real de operation_status.code da Meta — 200 (Normal) e 441 (preenchendo, já
   *  utilizável) contam como pronta; qualquer outro valor real (ver developers.facebook.com/
   *  docs/marketing-api/reference/custom-audience) indica atenção/processamento/erro. */
  operationStatus: number | null;
  approximateCount: number | null;
}

/** SHA256 hex — obrigatório pela Meta para todo campo de match (EMAIL/PHONE). Exportado
 *  (junto das 2 funções abaixo) pra ser testável isoladamente, sem chamada de rede — ver
 *  scratch/test-icp-tier3-audience-hash.ts na sessão que introduziu isto. */
export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Normaliza e-mail conforme a Meta exige: trim + minúsculo, sem outro tratamento. */
export function normalizeEmailForMatch(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Normaliza telefone conforme a Meta exige: só dígitos, sem zeros à esquerda, COM código de
 * país. Limitação real da v1, documentada: assume Brasil (+55) quando o número não já vem com
 * código de país explícito (heurística: 10-11 dígitos = DDD+número sem país; 12-13 dígitos
 * começando em '55' = já tem o código). Não detecta outros países — se este projeto vier a
 * atender tenant fora do Brasil, esta função precisa de revisão antes de usar audiences.
 */
export function normalizePhoneForMatch(phone: string): string {
  let digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length <= 11) digits = '55' + digits; // sem código de país — assume Brasil
  return digits;
}


const META_API_BASE = 'https://graph.facebook.com/v21.0';

/**
 * Converte um erro do axios numa mensagem com o motivo real que a Meta devolveu
 * (ex.: "(#100) Param link is invalid"). Sem isso o erro vira só
 * "Request failed with status code 400", que não diz o que corrigir.
 */
function metaApiError(etapa: string, err: any): Error {
  const metaMsg = err?.response?.data?.error?.message;
  const metaCode = err?.response?.data?.error?.code;
  const detalhe = metaMsg
    ? `${metaMsg}${metaCode ? ` (código ${metaCode})` : ''}`
    : (err?.message || 'erro desconhecido');
  const e = new Error(`Meta recusou ${etapa}: ${detalhe}`);
  console.error(`[META-API] ${etapa}:`, JSON.stringify(err?.response?.data ?? err?.message));
  return e;
}

/**
 * Limpa uma URL de destino antes de enviá-la à Meta. Aceita o formato markdown
 * "[texto](url)" (que chegou a ser salvo por engano) e URLs sem protocolo ("www.site.com").
 */
export function normalizeLinkUrl(raw: string | undefined | null): string {
  let url = String(raw || '').trim();
  const md = url.match(/^\[[^\]]*\]\(([^)]+)\)$/);
  if (md) url = md[1].trim();
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url.replace(/^\/+/, '')}`;
  return url;
}

// ── FASE 16 — Postagem orgânica ──────────────────────────────────────────────
export type OrganicFormat = 'text' | 'image' | 'carousel' | 'video' | 'reel' | 'story';

export interface OrganicPublishInput {
  format:     OrganicFormat;
  caption?:   string;
  mediaUrls?: string[];   // URLs públicas (imagem ou vídeo conforme o formato)
  link?:      string;
  mediaKind?: 'image' | 'video';   // desambigua Stories (Reels = sempre vídeo)
}

export interface OrganicPublishResult {
  platform: 'facebook' | 'instagram';
  postId:   string;
  permalink: string | null;
  status:   'PUBLISHED';
}

export interface MetaCredentials {
  access_token: string;
  app_id?: string;
  app_secret?: string;
  ad_account_id: string;
  /** Facebook Page ID (obrigatório para criar criativos). */
  page_id?: string;
  /** Meta Pixel ID — para promoted_object e rastreamento de conversões. */
  pixel_id?: string;
  /** Instagram Actor ID — opcional, para criativos no Instagram. */
  instagram_actor_id?: string;
}

export class MetaAdsAdapter implements AdNetworkService {
  readonly network = 'meta' as const;

  private readonly token: string;
  private readonly adAccountId: string;
  private readonly pageId: string;
  private readonly pixelId?: string;
  private readonly instagramActorId?: string;

  constructor(creds: MetaCredentials) {
    this.token             = creds.access_token;
    this.adAccountId       = creds.ad_account_id.replace(/^act_/, '');
    // HOTFIX: page_id vem das credenciais, NÃO do ad_account_id
    this.pageId            = creds.page_id || '';
    this.pixelId           = creds.pixel_id;
    this.instagramActorId  = creds.instagram_actor_id;
  }

  private url(path: string) {
    return `${META_API_BASE}/${path}`;
  }

  private get auth() {
    return { access_token: this.token };
  }

  async validateCredentials(): Promise<{ valid: boolean; error?: string }> {
    try {
      await axios.get(this.url('me'), { params: { ...this.auth, fields: 'id,name' } });
      return { valid: true };
    } catch (err: any) {
      return { valid: false, error: err?.response?.data?.error?.message || err.message };
    }
  }

  /**
   * Saldo/limite de gasto do ad account real — fonte: developers.facebook.com/docs/
   * marketing-api/reference/ad-account/ (consultado nesta sessão). Valores monetários dos
   * campos de LEITURA do AdAccount (balance/amount_spent/spend_cap) vêm na unidade MENOR da
   * moeda (centavos pra BRL/USD) — mesma convenção já usada em `CreateCampaignInput.adSet.
   * dailyBudget`, por isso a divisão por 100 abaixo.
   *
   * `balance` NÃO é "crédito pré-pago restante" — é a fatura em aberto (valor já devido à
   * Meta), confirmado na documentação oficial. "Saldo disponível pra gastar" só existe de
   * forma programática quando a conta tem `spend_cap` definido (> 0); sem teto, o gasto só é
   * limitado pela fonte de pagamento (cartão/fatura), sem nenhum número de "saldo" pra ler.
   */
  async fetchAccountBalance(): Promise<import('../types').AccountBalanceResult> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await axios.get(this.url(`act_${this.adAccountId}`), {
        params: {
          ...this.auth,
          fields: 'balance,amount_spent,spend_cap,currency,is_prepay_account',
        },
        timeout: 8000,
      });
      const d = res.data || {};
      const toReais = (v: unknown): number | null =>
        v === undefined || v === null ? null : Number(v) / 100;

      const amountSpent = toReais(d.amount_spent);
      const spendCapRaw = toReais(d.spend_cap);
      // spend_cap = 0 significa "sem teto" (documentado), nunca "limite zero".
      const spendCap = spendCapRaw !== null && spendCapRaw > 0 ? spendCapRaw : null;

      // funding_source_details exige permissão MANAGE na conta — best-effort, nunca derruba
      // o saldo principal se faltar permissão/der erro.
      let fundingSourceType: string | null = null;
      try {
        const fundingRes = await axios.get(this.url(`act_${this.adAccountId}`), {
          params: { ...this.auth, fields: 'funding_source_details' },
          timeout: 5000,
        });
        const fsd = fundingRes.data?.funding_source_details;
        fundingSourceType = fsd?.display_string || fsd?.type || null;
      } catch { /* opcional — ignora silenciosamente */ }

      return {
        network: 'meta',
        currency: d.currency || null,
        amountSpent,
        spendCap,
        available: spendCap !== null && amountSpent !== null ? Math.max(spendCap - amountSpent, 0) : null,
        balanceDue: toReais(d.balance),
        isPrepay: typeof d.is_prepay_account === 'boolean' ? d.is_prepay_account : null,
        fundingSourceType,
        checkedAt,
      };
    } catch (err: any) {
      return {
        network: 'meta',
        currency: null,
        amountSpent: null,
        spendCap: null,
        available: null,
        balanceDue: null,
        isPrepay: null,
        fundingSourceType: null,
        checkedAt,
        unavailableReason: err?.response?.data?.error?.message || err.message || 'Erro ao consultar a Meta Graph API',
      };
    }
  }

  /**
   * Importar Campanhas Existentes — lista TODAS as campanhas da conta de anúncios, inclusive
   * as que nunca passaram pelo nosso wizard. Paginação simples via cursor `after` do Graph API
   * (teto de 200 — além disso é caso raro o bastante pra não valer complicar com paginação
   * completa nesta 1ª versão; o usuário sempre pode filtrar/buscar as mais recentes).
   */
  /**
   * Imagens em tamanho original da publicação de origem do anúncio (full_picture). Precisa do
   * token da página, que depende da Identidade Meta configurada. Sem ela, devolve [] sem erro.
   */
  async fetchPostImages(storyId: string): Promise<string[]> {
    if (!storyId) return [];
    try {
      const pageToken = await this.resolvePageAccessToken();
      const res = await axios.get(this.url(storyId), {
        params: { access_token: pageToken, fields: 'full_picture,attachments{media{image{src}},subattachments{media{image{src}}}}' },
        timeout: 15000,
      });
      const out: string[] = [];
      if (res.data?.full_picture) out.push(res.data.full_picture);
      for (const a of res.data?.attachments?.data ?? []) {
        for (const sub of a.subattachments?.data ?? []) if (sub.media?.image?.src) out.push(sub.media.image.src);
        if (a.media?.image?.src) out.push(a.media.image.src);
      }
      return Array.from(new Set(out));
    } catch (e: any) {
      // Não engole o erro: quem chama precisa mostrar o motivo (permissão, identidade, etc.).
      const metaMsg = e?.response?.data?.error?.message;
      throw new Error(`imagem original da publicação indisponível: ${metaMsg || e?.message || 'erro desconhecido'}`);
    }
  }

  /** URLs em tamanho original das imagens, a partir dos hashes (endpoint adimages da conta). */
  async fetchAdImageUrls(imageHashes: string[]): Promise<Record<string, string>> {
    const hashes = Array.from(new Set(imageHashes.filter(Boolean)));
    if (hashes.length === 0) return {};
    const res = await axios.get(this.url(`act_${this.adAccountId}/adimages`), {
      params: { ...this.auth, hashes: JSON.stringify(hashes), fields: 'hash,url', limit: 100 },
      timeout: 15000,
    });
    const out: Record<string, string> = {};
    for (const row of Array.isArray(res.data?.data) ? res.data.data : []) {
      if (row.hash && row.url) out[row.hash] = row.url;
    }
    return out;
  }

  /** Métricas diárias de um anúncio, com rankings de qualidade e retenção de vídeo da Meta. */
  async fetchAdInsights(externalAdId: string, since: string, until: string): Promise<import('../types').ExternalAdInsightDay[]> {
    // Segue paging.next: a Meta pagina a série diária; sem isso os dias mais recentes somem.
    const rows: any[] = [];
    let nextUrl: string | null = this.url(`${externalAdId}/insights`);
    let params: Record<string, unknown> | undefined = {
      ...this.auth,
      time_range: JSON.stringify({ since, until }),
      time_increment: 1,
      fields: 'date_start,impressions,reach,clicks,spend,frequency,actions,video_play_actions,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p100_watched_actions,quality_ranking,engagement_rate_ranking,conversion_rate_ranking',
      limit: 500,
    };
    while (nextUrl) {
      const res: any = await axios.get(nextUrl, { params, timeout: 15000 });
      rows.push(...(Array.isArray(res.data?.data) ? res.data.data : []));
      nextUrl = res.data?.paging?.next || null;
      params = undefined; // a URL de paginação já traz os parâmetros
    }
    const actionValue = (arr: any, type: string) => {
      const f = Array.isArray(arr) ? arr.find((a: any) => a.action_type === type) : null;
      return parseInt(f?.value || 0, 10) || 0;
    };
    const firstValue = (arr: any) => (Array.isArray(arr) && arr[0] ? parseInt(arr[0].value || 0, 10) || 0 : 0);
    return rows.map((r: any) => ({
      date: r.date_start,
      impressions: parseInt(r.impressions || 0, 10) || 0,
      reach: parseInt(r.reach || 0, 10) || 0,
      clicks: parseInt(r.clicks || 0, 10) || 0,
      spend: parseFloat(r.spend || 0) || 0,
      frequency: parseFloat(r.frequency || 0) || 0,
      messagingConversations: actionValue(r.actions, 'onsite_conversion.messaging_conversation_started_7d'),
      qualityRanking: r.quality_ranking ?? null,
      engagementRateRanking: r.engagement_rate_ranking ?? null,
      conversionRateRanking: r.conversion_rate_ranking ?? null,
      // Visualização de 3 segundos = action 'video_view' (mesma métrica da sincronização da campanha).
      // video_play_actions conta reproduções (inclui repetições), por isso não serve para o Hook Rate.
      videoViews3s: actionValue(r.actions, 'video_view'),
      videoViewsP25: firstValue(r.video_p25_watched_actions),
      videoViewsP50: firstValue(r.video_p50_watched_actions),
      videoViewsP75: firstValue(r.video_p75_watched_actions),
      videoViewsP100: firstValue(r.video_p100_watched_actions),
    }));
  }

  /** Anúncios reais de uma campanha, com o texto do criativo e o link de destino. */
  async fetchCampaignAds(externalCampaignId: string): Promise<import('../types').ExternalAdSummary[]> {
    const res = await axios.get(this.url(`${externalCampaignId}/ads`), {
      params: {
        ...this.auth,
        fields: 'id,name,status,adset_id,creative{title,body,call_to_action_type,thumbnail_url,image_url,image_hash,effective_object_story_id,object_story_spec{video_data,link_data}}',
        limit: 200,
      },
      timeout: 15000,
    });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    return rows.map((r: any) => {
      const story = r.creative?.object_story_spec ?? {};
      const cards: any[] = Array.isArray(story.link_data?.child_attachments) ? story.link_data.child_attachments : [];
      const isVideo = !!story.video_data;
      const isCarousel = cards.length > 0;
      const link = story.link_data?.link ?? null;
      // Carrossel: cada cartão tem a sua imagem. Vídeo: a miniatura do vídeo. Imagem: a própria.
      const imageUrls: string[] = isCarousel
        ? cards.map((c: any) => c.picture).filter(Boolean)
        : [r.creative?.image_url || r.creative?.thumbnail_url].filter(Boolean);
      const imageHashes: string[] = isCarousel
        ? cards.map((c: any) => c.image_hash).filter(Boolean)
        : [r.creative?.image_hash].filter(Boolean);
      return {
        externalId: String(r.id),
        externalAdSetId: String(r.adset_id),
        name: r.name || '(sem nome)',
        status: r.status || 'UNKNOWN',
        creativeType: isCarousel ? 'CAROUSEL' : isVideo ? 'VIDEO' : 'IMAGE',
        headline: r.creative?.title ?? story.link_data?.name ?? null,
        body: r.creative?.body ?? story.link_data?.message ?? '',
        ctaType: r.creative?.call_to_action_type ?? story.link_data?.call_to_action?.type ?? null,
        linkUrl: link,
        imageUrls,
        imageHashes,
        storyId: r.creative?.effective_object_story_id ? String(r.creative.effective_object_story_id) : null,
        videoId: story.video_data?.video_id ? String(story.video_data.video_id) : null,
      };
    });
  }

  /** URL temporária (a Meta a invalida depois de um tempo) do arquivo real do vídeo —
   *  usado para baixar e guardar no storage próprio, nunca pra servir direto. */
  async fetchVideoSourceUrl(videoId: string): Promise<string | null> {
    const res = await axios.get(this.url(videoId), {
      params: { ...this.auth, fields: 'source' },
      timeout: 20000,
    });
    return res.data?.source || null;
  }

  /** Conjuntos de anúncios reais de uma campanha, com o targeting de localização (geo_locations). */
  async fetchCampaignAdSets(externalCampaignId: string): Promise<import('../types').ExternalAdSetSummary[]> {
    const res = await axios.get(this.url(`${externalCampaignId}/adsets`), {
      params: {
        ...this.auth,
        fields: 'id,name,daily_budget,start_time,end_time,optimization_goal,billing_event,targeting',
        limit: 200,
      },
      timeout: 15000,
    });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    return rows.map((r: any) => ({
      externalId: String(r.id),
      name: r.name || '(sem nome)',
      dailyBudget: Number(r.daily_budget || 0),
      startTime: r.start_time || null,
      endTime: r.end_time || null,
      optimizationGoal: r.optimization_goal || 'UNKNOWN',
      billingEvent: r.billing_event || 'IMPRESSIONS',
      ageMin: Number(r.targeting?.age_min ?? 18),
      ageMax: Number(r.targeting?.age_max ?? 65),
      genders: Array.isArray(r.targeting?.genders) ? r.targeting.genders : [],
      geoLocations: r.targeting?.geo_locations ?? null,
    }));
  }

  async fetchAccountCampaigns(): Promise<import('../types').ExternalCampaignSummary[]> {
    const res = await axios.get(this.url(`act_${this.adAccountId}/campaigns`), {
      params: {
        ...this.auth,
        fields: 'id,name,status,objective,created_time',
        limit: 200,
      },
      timeout: 15000,
    });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    return rows.map((r: any) => ({
      externalId: String(r.id),
      name: r.name || '(sem nome)',
      status: r.status || 'UNKNOWN',
      objective: r.objective || null,
      createdTime: r.created_time || null,
    }));
  }

  // ── FASE 16 — Postagem orgânica ───────────────────────────────────────────
  // Cache em memória do Page Access Token (escopo da instância do adapter).
  private _pageTokenCache?: string;

  /**
   * Resolve o Page Access Token a partir das credenciais do tenant.
   *
   * Estratégia:
   *   0. Se o token armazenado já é um Page Token (verificação via /me?fields=id),
   *      usa diretamente — elimina a necessidade de troca.
   *   1. GET /{page-id}?fields=access_token (troca User Token → Page Token)
   *   2. fallback GET /me/accounts e localizar a página por id
   * Lança erro acionável se page_id não configurado ou sem permissão.
   */
  async resolvePageAccessToken(): Promise<string> {
    if (this._pageTokenCache) return this._pageTokenCache;

    if (!this.pageId) {
      throw new Error(
        'Postagem orgânica: page_id não configurado. Configure a Identidade Meta do tenant/cliente.',
      );
    }

    // 0. Verifica se o token armazenado já é um Page Token (GET /me retorna o id da Página)
    try {
      const me = await axios.get(this.url('me'), {
        params: { ...this.auth, fields: 'id' },
      });
      if (me.data?.id === this.pageId) {
        // Token já é o Page Access Token — usa diretamente, sem troca
        this._pageTokenCache = this.token;
        return this.token;
      }
    } catch { /* não é page token, segue para troca */ }

    // 1. Caminho direto — troca User Token por Page Token
    try {
      const res = await axios.get(this.url(this.pageId), {
        params: { ...this.auth, fields: 'access_token' },
      });
      const token = res.data?.access_token;
      if (token) {
        this._pageTokenCache = token;
        return token;
      }
    } catch { /* tenta o fallback abaixo */ }

    // 2. Fallback: lista de páginas do usuário
    try {
      const res = await axios.get(this.url('me/accounts'), {
        params: { ...this.auth, fields: 'id,access_token' },
      });
      const page = (res.data?.data || []).find((p: any) => p.id === this.pageId);
      if (page?.access_token) {
        this._pageTokenCache = page.access_token;
        return page.access_token;
      }
    } catch (err: any) {
      throw new Error(
        `Postagem orgânica: falha ao resolver Page Access Token — ${err?.response?.data?.error?.message || err.message}`,
      );
    }

    throw new Error(
      'Postagem orgânica: o token configurado não tem acesso a esta Página. ' +
      'Verifique a permissão pages_manage_posts e se a Página pertence à conta.',
    );
  }

  /** ID da Página configurado nas credenciais (vazio se não configurado). */
  get configuredPageId(): string { return this.pageId; }

  /**
   * Informações da Página/Instagram de destino — best-effort.
   * Retorna nomes resolvidos via Graph API; em caso de falha (token/permissão),
   * devolve apenas os IDs configurados, sem lançar erro.
   */
  async getPageInfo(): Promise<{
    pageId: string;
    pageName: string | null;
    instagramActorId: string | null;
    instagramUsername: string | null;
    accessible: boolean;
    availablePages: { id: string; name: string; instagramUsername: string | null }[];
  }> {
    const out = {
      pageId: this.pageId,
      pageName: null as string | null,
      instagramActorId: this.instagramActorId ?? null,
      instagramUsername: null as string | null,
      accessible: false,
      availablePages: [] as { id: string; name: string; instagramUsername: string | null }[],
    };
    if (!this.pageId) return out;

    // 1. Páginas geridas pelo token — fonte confiável de nome + acesso
    try {
      const res = await axios.get(this.url('me/accounts'), {
        params: { ...this.auth, fields: 'id,name,instagram_business_account{username}', limit: 100 },
      });
      const pages = (res.data?.data || []) as any[];
      out.availablePages = pages.map(p => ({
        id: p.id,
        name: p.name,
        instagramUsername: p.instagram_business_account?.username ?? null,
      }));
      const match = pages.find(p => p.id === this.pageId);
      if (match) {
        out.accessible = true;
        out.pageName = match.name ?? null;
        if (match.instagram_business_account?.username) out.instagramUsername = match.instagram_business_account.username;
      }
    } catch { /* ignora — tenta GET direto abaixo */ }

    // 2. GET direto (cobre páginas de Business fora de /me/accounts)
    if (!out.pageName) {
      try {
        const res = await axios.get(this.url(this.pageId), { params: { ...this.auth, fields: 'name' } });
        if (res.data?.name) { out.pageName = res.data.name; out.accessible = true; }
      } catch { /* best-effort — destino não acessível */ }
    }

    return out;
  }

  /** Métricas orgânicas básicas de um post publicado (best-effort). */
  async getOrganicInsights(platform: 'facebook' | 'instagram', objectId: string): Promise<Record<string, number>> {
    const token = await this.resolvePageAccessToken();
    if (platform === 'facebook') {
      const res = await axios.get(this.url(objectId), {
        params: { access_token: token, fields: 'likes.summary(true),comments.summary(true),shares' },
      });
      return {
        curtidas:    res.data?.likes?.summary?.total_count ?? 0,
        comentarios: res.data?.comments?.summary?.total_count ?? 0,
        compartilh:  res.data?.shares?.count ?? 0,
      };
    }
    // Instagram media insights
    const res = await axios.get(this.url(`${objectId}/insights`), {
      params: { access_token: token, metric: 'impressions,reach,likes,comments' },
    });
    const out: Record<string, number> = {};
    for (const m of (res.data?.data || [])) {
      out[m.name] = m.values?.[0]?.value ?? 0;
    }
    return out;
  }

  /** Busca o permalink de um post/foto (best-effort; null se indisponível).
   *  FB usa o campo `permalink_url`; Instagram usa `permalink`. */
  private async fetchPermalink(objectId: string, pageToken: string, field: 'permalink_url' | 'permalink' = 'permalink_url'): Promise<string | null> {
    try {
      const res = await axios.get(this.url(objectId), {
        params: { access_token: pageToken, fields: field },
      });
      return res.data?.[field] ?? null;
    } catch {
      return null;
    }
  }

  /** Resolve o Instagram Business Account ID ligado à Página.
   *  Usa instagram_actor_id das credenciais; senão deriva da Página. */
  private async resolveInstagramUserId(pageToken: string): Promise<string> {
    if (this.instagramActorId) return this.instagramActorId;
    if (!this.pageId) {
      throw new Error('Instagram: page_id não configurado — não é possível derivar a conta do Instagram.');
    }
    try {
      const res = await axios.get(this.url(this.pageId), {
        params: { access_token: pageToken, fields: 'instagram_business_account' },
      });
      const igId = res.data?.instagram_business_account?.id;
      if (igId) return igId;
    } catch { /* cai no erro abaixo */ }
    throw new Error(
      'Instagram: nenhuma conta do Instagram Business vinculada à Página. ' +
      'Vincule a conta no Meta Business ou configure o Instagram Actor ID.',
    );
  }

  /** Aguarda um container de mídia do Instagram ficar FINISHED (poll com backoff). */
  private async waitForContainer(containerId: string, token: string, maxTries = 8): Promise<void> {
    for (let i = 0; i < maxTries; i++) {
      const res = await axios.get(this.url(containerId), {
        params: { access_token: token, fields: 'status_code' },
      });
      const code = res.data?.status_code;
      if (code === 'FINISHED') return;
      if (code === 'ERROR' || code === 'EXPIRED') {
        throw new Error(`Instagram: processamento da mídia falhou (status ${code}).`);
      }
      // IN_PROGRESS → aguarda com backoff (1s, 2s, 3s...)
      await new Promise(r => setTimeout(r, 1000 * (i + 1)));
    }
    throw new Error('Instagram: tempo esgotado aguardando o processamento da mídia.');
  }

  /**
   * Detecta se uma URL é interna/localhost (inacessível pelo Meta).
   * Quando verdadeiro, o upload é feito via binário em vez de URL.
   */
  private isInternalUrl(url: string): boolean {
    try {
      const { hostname } = new URL(url);
      return hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.local');
    } catch { return false; }
  }

  /**
   * Reescreve a URL interna pro endpoint de verdade alcançável DESTE processo antes do
   * self-fetch. `CDN_URL`/a URL gravada no post são sempre a pública (localhost:9000, pensada
   * pro navegador e pro dev local) — mas quem baixa os bytes aqui pode estar rodando dentro
   * de um container Docker, onde "localhost" aponta pro próprio container, não pro MinIO
   * (outro container, só alcançável via `minio:9000` na rede interna). `S3_ENDPOINT` já é
   * setado corretamente por ambiente (host: localhost:9000 — mesmo valor, rewrite vira
   * no-op; container: minio:9000 — é o que resolve o bug real). Sem S3_ENDPOINT configurado,
   * devolve a URL original (comportamento antigo preservado).
   */
  private resolveInternalFetchUrl(url: string): string {
    const endpoint = process.env.S3_ENDPOINT;
    if (!endpoint) return url;
    try {
      const target = new URL(endpoint);
      const original = new URL(url);
      original.protocol = target.protocol;
      original.hostname = target.hostname;
      original.port = target.port;
      return original.toString();
    } catch { return url; }
  }

  /**
   * Faz upload de uma foto para /{pageId}/photos.
   * - URL interna (localhost/MinIO local): baixa os bytes e envia como binário (`source`).
   * - URL pública: passa `url` para o Meta baixar diretamente.
   * access_token sempre vai como query param (mais confiável na API do Meta).
   */
  private async postPhotoToMeta(
    mediaUrl: string,
    pageToken: string,
    published: boolean,
    caption?: string,
  ): Promise<{ id: string; post_id?: string }> {
    if (this.isInternalUrl(mediaUrl)) {
      // Baixa localmente e envia como binário — Meta não precisa acessar o MinIO
      const fetchUrl = this.resolveInternalFetchUrl(mediaUrl);
      const imgResp = await axios.get(fetchUrl, { responseType: 'arraybuffer' });
      const buf     = Buffer.from(imgResp.data);

      // Detecta content-type a partir do header; fallback pela extensão da URL
      let ct = (imgResp.headers['content-type'] as string) || '';
      if (!ct || ct === 'application/octet-stream') {
        const urlExt = mediaUrl.split('.').pop()?.toLowerCase() ?? '';
        ct = urlExt === 'png' ? 'image/png'
           : urlExt === 'gif' ? 'image/gif'
           : urlExt === 'webp' ? 'image/webp'
           : 'image/jpeg';
      }
      const ext = ct.split('/')[1]?.split(';')[0]?.replace('jpeg', 'jpg') || 'jpg';

      const form = new FormData();
      if (caption) form.append('caption', caption);
      form.append('published', String(published));
      form.append('source', buf, { filename: `photo.${ext}`, contentType: ct });

      const res = await axios.post(
        this.url(`${this.pageId}/photos`),
        form,
        {
          params:  { access_token: pageToken },
          headers: form.getHeaders(),
        },
      );
      return res.data;
    }

    // URL pública — Meta baixa diretamente
    const res = await axios.post(this.url(`${this.pageId}/photos`), null, {
      params: {
        access_token: pageToken,
        url:          mediaUrl,
        caption:      caption || undefined,
        published,
      },
    });
    return res.data;
  }

  /**
   * Publica um post ORGÂNICO na Página do Facebook (FASE 16.B).
   * Suporta: texto/link (/feed), foto única (/photos) e multi-foto (attached_media).
   * NÃO usa adset/targeting/budget — é publicação orgânica pura.
   */
  async publishToFacebookPage(input: OrganicPublishInput): Promise<OrganicPublishResult> {
    const pageToken = await this.resolvePageAccessToken();
    const media     = (input.mediaUrls || []).filter(Boolean);

    // Formatos de vídeo/efêmeros (16.D) — tratados antes do feed estático
    if (input.format === 'video') return this.publishFacebookVideo(media[0], input.caption, pageToken);
    if (input.format === 'reel')  return this.publishFacebookHostedVideo('video_reels',  media[0], input.caption, pageToken);
    if (input.format === 'story') {
      return (input.mediaKind === 'video')
        ? this.publishFacebookHostedVideo('video_stories', media[0], input.caption, pageToken)
        : this.publishFacebookPhotoStory(media[0], pageToken);
    }

    // 1. Apenas texto / link
    if (media.length === 0) {
      if (!input.caption?.trim() && !input.link) {
        throw new Error('Postagem orgânica: informe um texto, link ou imagem.');
      }
      const res = await axios.post(this.url(`${this.pageId}/feed`), null, {
        params: {
          access_token: pageToken,
          message:      input.caption || undefined,
          link:         input.link || undefined,
        },
      });
      const postId = res.data?.id;
      return { platform: 'facebook', postId, permalink: await this.fetchPermalink(postId, pageToken), status: 'PUBLISHED' };
    }

    // 2. Foto única — upload sem publicar + /feed com attached_media (aparece em Posts, não em Fotos)
    if (media.length === 1) {
      const up = await this.postPhotoToMeta(media[0], pageToken, false);
      const res = await axios.post(this.url(`${this.pageId}/feed`), null, {
        params: {
          access_token:   pageToken,
          message:        input.caption || undefined,
          attached_media: JSON.stringify([{ media_fbid: up.id }]),
        },
      });
      const postId = res.data?.id;
      return { platform: 'facebook', postId, permalink: await this.fetchPermalink(postId, pageToken), status: 'PUBLISHED' };
    }

    // 3. Multi-foto: upload sem publicar → /feed com attached_media
    const mediaFbids: { media_fbid: string }[] = [];
    for (const url of media) {
      const up = await this.postPhotoToMeta(url, pageToken, false);
      if (up.id) mediaFbids.push({ media_fbid: up.id });
    }
    const res = await axios.post(this.url(`${this.pageId}/feed`), null, {
      params: {
        access_token:   pageToken,
        message:        input.caption || undefined,
        attached_media: JSON.stringify(mediaFbids),
      },
    });
    const postId = res.data?.id;
    return { platform: 'facebook', postId, permalink: await this.fetchPermalink(postId, pageToken), status: 'PUBLISHED' };
  }

  // ── FASE 16.D — Vídeo / Reels / Stories no Facebook ───────────────────────

  /** Vídeo de feed: POST /{page}/videos com file_url hospedado. */
  private async publishFacebookVideo(videoUrl: string, caption: string | undefined, pageToken: string): Promise<OrganicPublishResult> {
    if (!videoUrl) throw new Error('Vídeo: informe a URL pública do vídeo.');
    const res = await axios.post(this.url(`${this.pageId}/videos`), null, {
      params: { access_token: pageToken, file_url: videoUrl, description: caption || undefined },
    });
    const postId = res.data?.id;
    return { platform: 'facebook', postId, permalink: await this.fetchPermalink(postId, pageToken), status: 'PUBLISHED' };
  }

  /** Foto de Story: upload não publicado → POST /{page}/photo_stories. */
  private async publishFacebookPhotoStory(imageUrl: string, pageToken: string): Promise<OrganicPublishResult> {
    if (!imageUrl) throw new Error('Story: informe a URL pública da imagem.');
    const up = await axios.post(this.url(`${this.pageId}/photos`), null, {
      params: { access_token: pageToken, url: imageUrl, published: false },
    });
    const photoId = up.data?.id;
    const res = await axios.post(this.url(`${this.pageId}/photo_stories`), null, {
      params: { access_token: pageToken, photo_id: photoId },
    });
    const postId = res.data?.post_id || res.data?.id || photoId;
    return { platform: 'facebook', postId, permalink: null, status: 'PUBLISHED' };
  }

  /** Reels / Video Stories: fluxo hospedado em 3 passos (start → upload por file_url → finish). */
  private async publishFacebookHostedVideo(
    endpoint: 'video_reels' | 'video_stories',
    videoUrl: string,
    caption: string | undefined,
    pageToken: string,
  ): Promise<OrganicPublishResult> {
    if (!videoUrl) throw new Error(`${endpoint === 'video_reels' ? 'Reels' : 'Story em vídeo'}: informe a URL pública do vídeo (9:16).`);

    // 1. start
    const start = await axios.post(this.url(`${this.pageId}/${endpoint}`), null, {
      params: { access_token: pageToken, upload_phase: 'start' },
    });
    const videoId   = start.data?.video_id;
    const uploadUrl = start.data?.upload_url;
    if (!videoId || !uploadUrl) throw new Error('Meta: falha ao iniciar o upload do vídeo.');

    // 2. upload hospedado (Meta baixa do file_url via header)
    await axios.post(uploadUrl, null, {
      headers: { Authorization: `OAuth ${pageToken}`, file_url: videoUrl },
    });

    // 3. finish (publica)
    const finishParams: any = {
      access_token: pageToken,
      upload_phase: 'finish',
      video_id:     videoId,
      video_state:  'PUBLISHED',
    };
    if (endpoint === 'video_reels' && caption) finishParams.description = caption;
    const fin = await axios.post(this.url(`${this.pageId}/${endpoint}`), null, { params: finishParams });
    const postId = fin.data?.post_id || videoId;
    return { platform: 'facebook', postId, permalink: null, status: 'PUBLISHED' };
  }

  /**
   * Publica um post ORGÂNICO no Instagram (FASE 16.C) — feed: imagem única ou carrossel.
   * Requer URLs de mídia PÚBLICAS (o Instagram baixa server-side).
   * Fluxo: cria container(es) → aguarda FINISHED → media_publish.
   */
  async publishToInstagram(input: OrganicPublishInput): Promise<OrganicPublishResult> {
    const token = await this.resolvePageAccessToken();
    const igId  = await this.resolveInstagramUserId(token);
    const media = (input.mediaUrls || []).filter(Boolean);

    if (media.length === 0) {
      throw new Error('Instagram: é obrigatório ao menos uma mídia.');
    }

    // 16.D — Vídeo / Reels / Stories: container único com media_type
    if (input.format === 'video' || input.format === 'reel' || input.format === 'story') {
      const mediaType = input.format === 'reel' ? 'REELS' : input.format === 'story' ? 'STORIES' : 'VIDEO';
      const params: any = { access_token: token, media_type: mediaType };
      // Story pode ser imagem ou vídeo; Reels/Video são sempre vídeo
      if (input.format === 'story' && input.mediaKind === 'image') {
        params.image_url = media[0];
      } else {
        params.video_url = media[0];
      }
      if (input.format !== 'story' && input.caption) params.caption = input.caption;

      const c = await axios.post(this.url(`${igId}/media`), null, { params });
      const creationId = c.data?.id;
      await this.waitForContainer(creationId, token, 12);   // vídeo demora mais
      const pub = await axios.post(this.url(`${igId}/media_publish`), null, {
        params: { access_token: token, creation_id: creationId },
      });
      const postId = pub.data?.id;
      return { platform: 'instagram', postId, permalink: await this.fetchPermalink(postId, token, 'permalink'), status: 'PUBLISHED' };
    }

    let creationId: string;

    if (media.length === 1) {
      // Imagem única
      const c = await axios.post(this.url(`${igId}/media`), null, {
        params: { access_token: token, image_url: media[0], caption: input.caption || undefined },
      });
      creationId = c.data?.id;
      await this.waitForContainer(creationId, token);
    } else {
      // Carrossel: containers filhos → container pai CAROUSEL
      if (media.length > 10) throw new Error('Instagram: carrossel aceita no máximo 10 itens.');
      const children: string[] = [];
      for (const url of media) {
        const ch = await axios.post(this.url(`${igId}/media`), null, {
          params: { access_token: token, image_url: url, is_carousel_item: true },
        });
        if (ch.data?.id) children.push(ch.data.id);
      }
      for (const id of children) await this.waitForContainer(id, token);

      const parent = await axios.post(this.url(`${igId}/media`), null, {
        params: {
          access_token: token,
          media_type:   'CAROUSEL',
          children:     children.join(','),
          caption:      input.caption || undefined,
        },
      });
      creationId = parent.data?.id;
      await this.waitForContainer(creationId, token);
    }

    // Publica o container
    const pub = await axios.post(this.url(`${igId}/media_publish`), null, {
      params: { access_token: token, creation_id: creationId },
    });
    const postId = pub.data?.id;
    return {
      platform:  'instagram',
      postId,
      permalink: await this.fetchPermalink(postId, token, 'permalink'),
      status:    'PUBLISHED',
    };
  }

  /**
   * Envia um vídeo (URL pública) à conta de anúncios e espera a Meta processá-lo.
   * Só devolve quando o vídeo está pronto e a miniatura gerada pela Meta já existe.
   */
  async publishVideo(fileUrl: string, title: string): Promise<{ videoId: string; thumbnailUrl: string }> {
    const up = await axios.post(this.url(`act_${this.adAccountId}/advideos`), {
      file_url: fileUrl,
      name: title,
      ...this.auth,
    }).catch((err) => { throw metaApiError('enviar vídeo', err); });
    const videoId = extractMetaMutateId(up.data, 'enviar vídeo');

    // Processamento assíncrono: a Meta só libera a miniatura e o criativo depois de processar.
    for (let attempt = 0; attempt < 60; attempt++) {
      const st = await axios.get(this.url(videoId), {
        params: { ...this.auth, fields: 'status,picture' },
      }).then(r => r.data).catch((err) => { throw metaApiError('consultar vídeo', err); });
      const state = st?.status?.video_status;
      if (state === 'ready' && st.picture) return { videoId, thumbnailUrl: st.picture };
      if (state === 'error') {
        throw new Error('Meta Ads: a Meta não conseguiu processar o vídeo. Verifique o formato (MP4 ou MOV, H.264/AAC, proporção 4:5 ou 9:16).');
      }
      await new Promise(r => setTimeout(r, 5000));
    }
    throw new Error('Meta Ads: o vídeo ainda está sendo processado pela Meta. Tente lançar novamente em alguns minutos.');
  }

  async uploadCreative(imageSource: string): Promise<UploadResult> {
    const form = new FormData();
    if (/^https?:\/\//i.test(imageSource)) {
      // URL pública (ex.: acervo MinIO). Baixamos os bytes aqui: a Meta não precisa alcançar a URL.
      const dl = await axios.get(imageSource, { responseType: 'arraybuffer', timeout: 30000 });
      const buf = Buffer.from(dl.data as ArrayBuffer);
      const name = imageSource.split('/').pop()?.split('?')[0] || 'creative.jpg';
      form.append('filename', buf, { filename: name });
    } else {
      form.append('filename', fs.createReadStream(imageSource));
    }
    form.append('access_token', this.token);

    const res = await axios.post(
      this.url(`act_${this.adAccountId}/adimages`),
      form,
      { headers: form.getHeaders() },
    );

    const images = res.data.images;
    const key    = Object.keys(images)[0];
    return { hash: images[key].hash, url: images[key].url };
  }

  async createCampaign(input: CreateCampaignInput): Promise<CreateCampaignResult> {
    // 0. Vídeo: envia à Meta antes de tudo. Com vídeo não há upload de imagem.
    const videoRef = input.ad.videoUrl ? await this.publishVideo(input.ad.videoUrl, input.ad.name) : null;

    // 1. Upload images
    const imageHashes: string[] = [];
    for (const imageSource of (videoRef ? [] : input.ad.images)) {
      const isUrl = /^https?:\/\//i.test(imageSource);
      if (!isUrl && !fs.existsSync(imageSource)) {
        // Antes esta imagem era pulada em silêncio e o criativo saía sem hash.
        throw new Error(
          `Meta Ads: imagem não encontrada no servidor (${imageSource.slice(0, 80)}). ` +
          'Os criativos precisam estar na biblioteca (acervo) antes do lançamento.',
        );
      }
      const result = await this.uploadCreative(imageSource);
      imageHashes.push(result.hash);
    }
    if (input.ad.creativeType === 'CAROUSEL' && imageHashes.length < 2) {
      throw new Error('Meta Ads: o carrossel precisa de pelo menos 2 imagens válidas.');
    }

    // 2. Create campaign
    // Tudo nasce PAUSADO. A ativação acontece só no final, depois que campanha, conjunto e anúncio
    // foram criados sem erro. Assim uma falha no meio nunca deixa uma campanha veiculando sem anúncio.
    const initialStatus = 'PAUSED';
    const campaignPayload: any = {
      name: input.name,
      objective: input.objective,
      status: initialStatus,
      special_ad_categories: input.specialAdCategory && input.specialAdCategory !== 'NONE'
        ? [input.specialAdCategory]
        : [],
      // Obrigatório desde a versão atual da Graph API quando o orçamento fica no conjunto
      // de anúncios (nosso caso: daily_budget vai no adset). False = sem compartilhamento.
      is_adset_budget_sharing_enabled: false,
      ...this.auth,
    };

    const campaignRes = await axios.post(
      this.url(`act_${this.adAccountId}/campaigns`),
      campaignPayload,
    ).catch((err) => { throw metaApiError('criar campanha', err); });
    // FASE 19.5 — nunca deixar um shape de resposta divergente virar `undefined` propagado
    // silenciosamente pelo resto da cadeia (adset/creative/ad, todos dependem deste id).
    const externalId = extractMetaMutateId(campaignRes.data, 'criar campanha');

    try {
    // 3. Create ad set
    // FASE 19.5 — valida os campos que a Meta exige como string não-vazia ANTES de montar o
    // payload de saída (resolvidos automaticamente por network_defaults do segmento — um
    // valor vazio/malformado aqui é bug de config, não algo que devesse virar chamada real).
    assertAdSetOutboundFields(input.adSet);

    const targeting: any = {
      age_min: input.adSet.ageMin,
      age_max: input.adSet.ageMax,
      geo_locations: input.adSet.locations,
      // Obrigatória na Graph API atual. 0 = Advantage audience desligado (não otimizamos o público
      // automaticamente sem pedido explícito).
      targeting_automation: { advantage_audience: 0 },
    };
    if (input.adSet.genders?.length) targeting.genders = input.adSet.genders;
    if (input.adSet.interests?.length) targeting.interests = input.adSet.interests;

    const adSetPayload: any = {
      campaign_id:       externalId,
      name:              input.adSet.name,
      daily_budget:      input.adSet.dailyBudget,
      billing_event:     input.adSet.billingEvent,
      optimization_goal: input.adSet.optimizationGoal,
      // Sem valor de lance: o orçamento diário é gasto da forma mais barata possível.
      // A Meta exige a estratégia explícita para este objetivo.
      bid_strategy:      'LOWEST_COST_WITHOUT_CAP',
      targeting,
      start_time:        new Date(input.adSet.startTime).toISOString(),
      status:            initialStatus,
      ...this.auth,
    };

    if (input.adSet.endTime) {
      adSetPayload.end_time = new Date(input.adSet.endTime).toISOString();
    }

    // HOTFIX: enviar adset_schedule quando scheduleDays estiver configurado
    const schedulePayload = this.buildAdsetSchedule(input.adSet);
    if (schedulePayload) {
      adSetPayload.adset_schedule = schedulePayload;
      // Quando há agendamento dia/hora, billing_event deve ser IMPRESSIONS
      adSetPayload.billing_event = 'IMPRESSIONS';
    }

    // Destino WhatsApp: a Meta exige a conta da Página no promoted_object e o destination_type.
    // Validado diretamente na Graph API (adset criado com CONVERSATIONS + WHATSAPP + page_id).
    if (input.ad?.destinationType === 'WHATSAPP') {
      if (!this.pageId) {
        throw new Error('Meta Ads: page_id não configurado. Necessário para destino WhatsApp.');
      }
      adSetPayload.optimization_goal = 'CONVERSATIONS';
      adSetPayload.destination_type  = 'WHATSAPP';
      adSetPayload.promoted_object   = { page_id: this.pageId };
    } else {
      // Promoted object (pixel + conversão) — quando pixel_id disponível
      const pixelId = input.pixelId || this.pixelId;
      if (pixelId) {
        const customEventType = input.customEventType || 'LEAD';
        assertCustomEventType(customEventType); // FASE 19.5
        adSetPayload.promoted_object = {
          pixel_id:          pixelId,
          custom_event_type: customEventType,
        };
      }
    }

    const adSetRes = await axios.post(this.url(`act_${this.adAccountId}/adsets`), adSetPayload)
      .catch((err) => { throw metaApiError('criar ad set', err); });
    const externalAdSetId = extractMetaMutateId(adSetRes.data, 'criar ad set'); // FASE 19.5

    // 4. Create creative
    // HOTFIX: usar page_id real das credenciais, não o ad_account_id
    const pageId = this.pageId;
    if (!pageId) {
      throw new Error(
        'Meta Ads: page_id não configurado. ' +
        'Acesse Configurações → Redes de Anúncios → Identidade Meta e informe o Facebook Page ID.',
      );
    }

    let creativePayload: any;
    // O link é limpo antes de ir para a Meta (remove formatação markdown e garante https).
    const ad = { ...input.ad, linkUrl: normalizeLinkUrl(input.ad.linkUrl) };

    // Instagram actor para criativos (opcional)
    const instagramActorId = this.instagramActorId;

    if (videoRef) {
      const storySpec: any = {
        video_data: {
          video_id: videoRef.videoId,
          image_url: videoRef.thumbnailUrl,
          title: ad.headline || ad.name,
          message: ad.body,
          call_to_action: { type: ad.ctaType, value: { link: ad.linkUrl } },
        },
        page_id: pageId,
      };
      if (instagramActorId) storySpec.instagram_user_id = instagramActorId;

      creativePayload = {
        name: `${ad.name} Creative`,
        object_story_spec: storySpec,
        ...this.auth,
      };
    } else if (ad.creativeType === 'CAROUSEL' && imageHashes.length > 1) {
      const storySpec: any = {
        link_data: {
          child_attachments: imageHashes.map((hash, i) => {
            const card = ad.cards?.[i];
            const attachment: any = {
              image_hash: hash,
              link: ad.linkUrl,
              name: card?.headline || ad.headline || `Slide ${i + 1}`,
              call_to_action: { type: ad.ctaType },
            };
            if (card?.description) attachment.description = card.description;
            return attachment;
          }),
          link: ad.linkUrl,
          message: ad.body,
          call_to_action: { type: ad.ctaType },
          // Mantém a ordem narrativa dos cartões (Meta por padrão reordena pelo melhor desempenho).
          multi_share_optimized: false,
        },
        page_id: pageId,
      };
      if (instagramActorId) storySpec.instagram_user_id = instagramActorId;

      creativePayload = {
        name: `${ad.name} Creative`,
        object_story_spec: storySpec,
        ...this.auth,
      };
    } else {
      const storySpec: any = {
        link_data: {
          image_hash: imageHashes[0],
          link: ad.linkUrl,
          message: ad.body,
          name: ad.headline,
          call_to_action: { type: ad.ctaType },
        },
        page_id: pageId,
      };
      if (instagramActorId) storySpec.instagram_user_id = instagramActorId;

      creativePayload = {
        name: `${ad.name} Creative`,
        object_story_spec: storySpec,
        ...this.auth,
      };
    }

    const creativeRes = await axios.post(
      this.url(`act_${this.adAccountId}/adcreatives`),
      creativePayload,
    ).catch((err) => { throw metaApiError('criar creative', err); });
    const creativeId = extractMetaMutateId(creativeRes.data, 'criar creative'); // FASE 19.5

    // 5. Create ad
    const adRes = await axios.post(this.url(`act_${this.adAccountId}/ads`), {
      name: ad.name,
      adset_id: externalAdSetId,
      creative: { creative_id: creativeId },
      status: initialStatus,
      ...this.auth,
    }).catch((err) => { throw metaApiError('criar anúncio', err); });

    const externalAdId = extractMetaMutateId(adRes.data, 'criar ad'); // FASE 19.5

    // Tudo criado sem erro: só agora ativa (se o usuário pediu lançamento imediato).
    if (input.launchNow) {
      for (const objId of [externalId, externalAdSetId, externalAdId]) {
        await axios.post(this.url(objId), { status: 'ACTIVE', ...this.auth })
          .catch((err) => { throw metaApiError('ativar campanha', err); });
      }
    }

    return {
      externalId,
      externalAdSetId,
      externalAdId,
      networkMetadata: {
        creative_id: creativeId,
        page_id: pageId,
        pixel_id: (input.pixelId || this.pixelId) || null,
      },
    };
    } catch (err) {
      // Falhou no meio: apaga a campanha que já foi criada na Meta, para não sobrar lixo veiculando.
      await axios.delete(this.url(externalId), { params: this.auth })
        .catch((e) => console.error('[META-API] falha ao apagar campanha órfã', externalId, e?.response?.data || e?.message));
      throw err;
    }
  }

  /**
   * HOTFIX: monta o adset_schedule a partir dos campos de agendamento.
   * Meta API espera: [{ days: number[], start_minute: number, end_minute: number, timezone_type: string }]
   * days: 0=Domingo, 1=Segunda … 6=Sábado
   */
  private buildAdsetSchedule(adSet: CreateCampaignInput['adSet']): any[] | null {
    const { scheduleDays, scheduleStartHour, scheduleEndHour, scheduleTimeSlots } = adSet;

    // Programação só é enviada quando restringe a veiculação. Se a campanha cobre o dia
    // inteiro (0 a 1440 minutos) em todos os dias, a Meta não aceita nem precisa de adset_schedule:
    // o anúncio veicula normalmente. A regra é geral: depende só dos intervalos, nunca de um horário fixo.
    const slots: Array<{ days?: number[]; start_minute: number; end_minute: number }> = [];

    if (scheduleTimeSlots && Array.isArray(scheduleTimeSlots) && scheduleTimeSlots.length > 0) {
      for (const s of scheduleTimeSlots as any[]) slots.push(s);
    } else if (scheduleDays && scheduleDays.length > 0) {
      slots.push({
        days:         scheduleDays,
        start_minute: (scheduleStartHour ?? 0) * 60,
        end_minute:   (scheduleEndHour ?? 24) * 60,
      });
    }

    if (slots.length === 0) return null;

    const coversWholeDay = slots.every(s => s.start_minute <= 0 && s.end_minute >= 1440);
    if (coversWholeDay) return null;

    return slots.map(s => ({
      days:          s.days ?? scheduleDays,
      start_minute:  s.start_minute,
      end_minute:    s.end_minute,
      timezone_type: 'USER',
    }));
  }

  async updateCampaignStatus(externalId: string, status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED'): Promise<void> {
    await axios.post(this.url(externalId), { status, ...this.auth });
  }

  async fetchInsights(
    externalId: string,
    dateRange: DateRange,
    customMetrics?: SegmentMetric[],
  ): Promise<NetworkInsight[]> {
    const baseFields = [
      'impressions', 'reach', 'clicks', 'spend', 'cpc', 'cpm', 'ctr',
      'actions', 'frequency',
      // ROI + conversão (seção 1.6)
      'action_values', 'cost_per_action_type',
      'quality_ranking', 'engagement_rate_ranking', 'conversion_rate_ranking',
      // link_clicks / landing_page_views / visualização de 3s NÃO são campos válidos da Insights
      // API (a Meta recusa com 400): vêm dentro de `actions`, como action_type.
      // FASE 5 — Video Metrics
      'video_15_sec_watched_actions',
      'video_p25_watched_actions',
      'video_p50_watched_actions',
      'video_p75_watched_actions',
      'video_p100_watched_actions',
      'video_thruplay_watched_actions',
    ];
    // Catálogo de Métricas Dinâmico — Fase 2: campos extras curados pelo segmento que ainda
    // não fazem parte da lista fixa acima (nunca duplica um campo já pedido).
    const extraFields = (customMetrics || [])
      .map((m) => m.metaField)
      .filter((f) => f && !ALREADY_FETCHED_META_FIELDS.has(f));
    const fields = Array.from(new Set([...baseFields, ...extraFields]));

    // A Meta devolve no máximo ~25 linhas por página; com time_increment=1 a janela de 30 dias
    // ultrapassa isso. Sem seguir paging.next, os dias mais recentes eram descartados em silêncio.
    const rows: any[] = [];
    let nextUrl: string | null = this.url(`${externalId}/insights`);
    let params: Record<string, unknown> | undefined = {
      fields: fields.join(','),
      time_range:     JSON.stringify({ since: dateRange.since, until: dateRange.until }),
      time_increment: 1,
      limit: 500,
      ...this.auth,
    };
    while (nextUrl) {
      const res: any = await axios.get(nextUrl, { params });
      rows.push(...(res.data.data || []));
      nextUrl = res.data.paging?.next || null;
      params = undefined; // a URL de paginação já traz todos os parâmetros
    }

    assertMetaInsightsRows(rows); // FASE 19.5 — nunca deixar linha malformada virar "0" mentiroso

    return rows.map((row: any) => {
      const actions: any[]       = row.actions || [];
      const actionValues: any[]  = row.action_values || [];
      const leads      = actions.find((a: any) => a.action_type === 'lead')?.value || 0;
      const purchases  = actions.find((a: any) => a.action_type === 'offsite_conversion.fb_pixel_purchase')?.value || 0;
      const purchaseValue = actionValues.find((a: any) => a.action_type === 'offsite_conversion.fb_pixel_purchase')?.value || 0;

      // FASE 5 — extrai views de video (Meta retorna arrays de action_type objects)
      const pickVideoAction = (arr: any[] | undefined) =>
        parseInt((arr?.[0]?.value) || 0);

      return {
        date:        row.date_start,
        impressions: parseInt(row.impressions  || 0),
        reach:       parseInt(row.reach        || 0),
        clicks:      parseInt(row.clicks       || 0),
        spend:       parseFloat(row.spend      || 0),
        cpc:         parseFloat(row.cpc        || 0),
        cpm:         parseFloat(row.cpm        || 0),
        ctr:         parseFloat(row.ctr        || 0),
        frequency:   parseFloat(row.frequency  || 0),
        conversions: parseInt(purchases),
        leads:       parseInt(leads),
        // Sinais de WhatsApp reportados pela Meta (action_type dentro de `actions`)
        metaLinkClicks:           parseInt(actions.find((a: any) => a.action_type === 'link_click')?.value || 0),
        metaConversationsStarted: parseInt(actions.find((a: any) => a.action_type === 'onsite_conversion.messaging_conversation_started_7d')?.value || 0),
        // FASE 5 — Video Metrics
        // Visualização de 3 segundos vem como action_type 'video_view' dentro de `actions`
        videoViews3s:     parseInt(actions.find((a: any) => a.action_type === 'video_view')?.value || 0),
        videoViews15s:    pickVideoAction(row.video_15_sec_watched_actions),
        videoViews25Pct:  pickVideoAction(row.video_p25_watched_actions),
        videoViews50Pct:  pickVideoAction(row.video_p50_watched_actions),
        videoViews75Pct:  pickVideoAction(row.video_p75_watched_actions),
        videoViews100Pct: pickVideoAction(row.video_p100_watched_actions),
        thruplayViews:    pickVideoAction(row.video_thruplay_watched_actions),
        // FASE 8.5 — Sinais de diagnóstico elevados para campos top-level
        qualityRanking:        row.quality_ranking        || undefined,
        engagementRateRanking: row.engagement_rate_ranking || undefined,
        conversionRateRanking: row.conversion_rate_ranking || undefined,
        // first_impression_ratio: razão de impressões novas (proxy de saturação de audiência)
        firstImpressionRatio:  parseInt(row.impressions || 0) > 0
          ? parseInt(row.reach || 0) / parseInt(row.impressions || 1)
          : undefined,
        // Campos de ROI — armazenados em breakdowns (compatibilidade retroativa)
        breakdowns: {
          purchase_value:       parseFloat(purchaseValue),
          quality_ranking:      row.quality_ranking,
          engagement_ranking:   row.engagement_rate_ranking,
          conversion_ranking:   row.conversion_rate_ranking,
          link_clicks:          parseInt(actions.find((a: any) => a.action_type === 'link_click')?.value || 0),
          landing_page_views:   parseInt(actions.find((a: any) => a.action_type === 'landing_page_view')?.value || 0),
          cost_per_lead:        leads > 0 ? parseFloat(row.spend || 0) / parseInt(leads) : null,
          roas:                 parseFloat(row.spend || 0) > 0
                                  ? parseFloat(purchaseValue) / parseFloat(row.spend || 1)
                                  : null,
          raw_actions:          actions,
          raw_action_values:    actionValues,
        },
        // Catálogo de Métricas Dinâmico — Fase 2: só as métricas curadas pelo segmento, nunca
        // confundidas com os campos fixos acima — ver buildCustomMetrics.
        customMetrics: customMetrics && customMetrics.length > 0
          ? buildCustomMetrics(customMetrics, row)
          : undefined,
      };
    });
  }

  /**
   * Quebras de desempenho (plano PLANO_SEGMENTACAO_E_WIZARD.md, Fase 1).
   * Uma chamada por quebra, porque o horário NÃO pode ser combinado com idade/gênero na Meta.
   *   - 'age_gender': breakdowns age,gender  → chave "faixa|genero"
   *   - 'region':     breakdowns region      → chave "região"
   *   - 'hour':       hourly_stats_aggregated_by_advertiser_time_zone → chave "0-23"
   * Leads por quebra vêm das conversões que a própria Meta informa (lead / conversa iniciada).
   * Lança erro quando a conta não tem a quebra habilitada; quem chama trata como "indisponível".
   */
  async fetchBreakdownInsights(
    since: string,
    until: string,
    breakdown: 'age_gender' | 'region' | 'hour',
  ): Promise<Array<{
    campaignExternalId: string; date: string; breakdownType: string; breakdownKey: string;
    impressions: number; clicks: number; reach: number; leads: number; spend: number;
  }>> {
    const breakdownParams: Record<string, string> =
      breakdown === 'age_gender' ? { breakdowns: 'age,gender' }
      : breakdown === 'region'   ? { breakdowns: 'region' }
      : { breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone' };

    const res = await axios.get(this.url(`act_${this.adAccountId}/insights`), {
      params: {
        ...this.auth,
        level: 'campaign',
        time_increment: 1,
        time_range: JSON.stringify({ since, until }),
        fields: 'campaign_id,date_start,impressions,clicks,reach,spend,actions',
        limit: 500,
        ...breakdownParams,
      },
    }).catch((err) => { throw metaApiError(`quebra ${breakdown}`, err); });

    const LEAD_ACTIONS = ['lead', 'onsite_conversion.messaging_conversation_started_7d'];
    return (res.data?.data ?? []).map((r: any) => {
      let breakdownKey: string;
      if (breakdown === 'age_gender') breakdownKey = `${r.age ?? 'desconhecido'}|${r.gender ?? 'desconhecido'}`;
      else if (breakdown === 'region') breakdownKey = String(r.region ?? 'desconhecida');
      else breakdownKey = String(parseInt(String(r.hourly_stats_aggregated_by_advertiser_time_zone ?? '0'), 10));
      const leads = (r.actions ?? [])
        .filter((a: any) => LEAD_ACTIONS.includes(a.action_type))
        .reduce((s: number, a: any) => s + parseInt(a.value || '0', 10), 0);
      return {
        campaignExternalId: String(r.campaign_id),
        date: r.date_start,
        breakdownType: breakdown,
        breakdownKey,
        impressions: parseInt(r.impressions || '0', 10),
        clicks: parseInt(r.clicks || '0', 10),
        reach: parseInt(r.reach || '0', 10),
        leads,
        spend: parseFloat(r.spend || '0'),
      };
    });
  }

  /**
   * FASE 8.5 — Busca learning_stage_info de um ad set (sinal de learning do Meta).
   * Retorna null graciosamente se não disponível.
   */
  async fetchAdSetDelivery(adSetId: string): Promise<{
    learningStatus: string | null;
    learningConversions: number | null;
    effectiveStatus: string | null;
  } | null> {
    try {
      const res = await axios.get(this.url(adSetId), {
        params: {
          fields: 'learning_stage_info,effective_status,delivery_status',
          ...this.auth,
        },
      });
      const d = res.data;
      return {
        learningStatus:      d.learning_stage_info?.status         ?? null,
        learningConversions: d.learning_stage_info?.conversions_bitmask
          ? null  // bitmask — não é o count diretamente
          : d.learning_stage_info?.ad_set_budget_remaining != null
            ? null  // fallback: não disponível via este campo
            : null,
        effectiveStatus: d.effective_status ?? null,
      };
    } catch {
      return null;  // gracioso — não interrompe o fluxo
    }
  }

  /**
   * FASE 8.5 — Busca recomendações do Meta para a conta.
   * Fallback silencioso se sem permissão ou vazio.
   */
  async fetchRecommendations(): Promise<Array<{
    recommendation_type: string;
    title: string;
    message: string;
    confidence: string;
  }>> {
    try {
      const res = await axios.get(this.url(`${this.adAccountId}/recommendations`), {
        params: { ...this.auth, fields: 'recommendation_type,title,message,confidence' },
      });
      return res.data.data || [];
    } catch {
      return [];  // gracioso — recomendações são opcionais
    }
  }

  // ── Tier 3 do plano "Loop do ICP" — Custom Audience / Lookalike ──────────────────────────

  /** Cria uma Custom Audience vazia (subtype=CUSTOM) — ainda sem membros; ver uploadAudienceUsers. */
  async createCustomAudience(name: string, description?: string): Promise<CreateAudienceResult> {
    const res = await axios.post(this.url(`act_${this.adAccountId}/customaudiences`), {
      name,
      subtype: 'CUSTOM',
      description: description || '',
      customer_file_source: 'USER_PROVIDED_ONLY',
      ...this.auth,
    });
    return { externalId: extractMetaMutateId(res.data, 'criar Custom Audience') };
  }

  /**
   * Envia os membros hasheados pra uma Custom Audience já criada. V1: 1 único lote
   * (last_batch_flag sempre true) — a Meta aceita até 10.000 linhas por requisição; tenant
   * com mais negócios fechados que isso precisaria de paginação em lotes, não implementada
   * ainda (nenhum tenant real desta plataforma chega perto desse volume hoje).
   */
  async uploadAudienceUsers(audienceExternalId: string, rows: CustomAudienceMatchRow[]): Promise<number> {
    if (rows.length > 10000) {
      throw new Error(`uploadAudienceUsers: ${rows.length} linhas excede o limite de 10.000 por lote (paginação não implementada nesta v1).`);
    }
    const schema: string[] = [];
    if (rows.some((r) => r.email)) schema.push('EMAIL');
    if (rows.some((r) => r.phone)) schema.push('PHONE');
    if (schema.length === 0) return 0;

    const data = rows
      .map((r) => schema.map((field) => {
        if (field === 'EMAIL') return r.email ? sha256Hex(normalizeEmailForMatch(r.email)) : '';
        return r.phone ? sha256Hex(normalizePhoneForMatch(r.phone)) : '';
      }))
      .filter((row) => row.some((v) => v !== '')); // descarta linha sem NENHUM campo de match

    await axios.post(this.url(`${audienceExternalId}/users`), {
      session: {
        session_id: Date.now(),
        batch_seq: 1,
        last_batch_flag: true,
        estimated_num_total: data.length,
      },
      payload: { schema, data },
      ...this.auth,
    });
    return data.length;
  }

  /**
   * Cria uma Lookalike a partir de uma Custom Audience já existente (semente). A Meta exige
   * semente com ≥100 membros — quem chama deve checar isso ANTES (audienceService.ts faz essa
   * contagem real via banco antes de sequer tentar), pra dar um erro honesto e específico em
   * vez de deixar a Meta rejeitar com uma mensagem genérica.
   */
  async createLookalikeAudience(
    originAudienceExternalId: string,
    country: string,
    ratio: number,
  ): Promise<CreateAudienceResult> {
    const res = await axios.post(this.url(`act_${this.adAccountId}/customaudiences`), {
      name: `Lookalike ${(ratio * 100).toFixed(0)}% - ${country}`,
      subtype: 'LOOKALIKE',
      origin_audience_id: originAudienceExternalId,
      lookalike_spec: JSON.stringify({ type: 'similarity', country, ratio }),
      ...this.auth,
    });
    return { externalId: extractMetaMutateId(res.data, 'criar Lookalike Audience') };
  }

  /** Status real de processamento — a Meta populariza a audience de forma assíncrona (até
   *  24h pra Custom, 1-6h pra Lookalike); chamar isso depois pra saber se já está pronta. */
  async getAudienceStatus(externalId: string): Promise<AudienceStatusResult> {
    const res = await axios.get(this.url(externalId), {
      params: { ...this.auth, fields: 'operation_status,approximate_count_lower_bound' },
    });
    return {
      operationStatus: typeof res.data?.operation_status?.code === 'number' ? res.data.operation_status.code : null,
      approximateCount: res.data?.approximate_count_lower_bound ?? null,
    };
  }

  /**
   * Aplica uma Custom/Lookalike Audience ao targeting de um Ad Set já existente — o passo que
   * de fato conecta a audiência gerada a uma campanha real. Lê o `targeting` ATUAL do AdSet
   * antes de escrever (a Meta substitui o objeto inteiro num update, nunca faz merge) e só
   * ACRESCENTA `custom_audiences`, preservando idade/gênero/localização/interesses já
   * configurados — nunca reseta a segmentação existente. Idempotente: se a audiência já está
   * aplicada, não faz nenhuma chamada de escrita.
   */
  async applyCustomAudienceToAdSet(adSetExternalId: string, audienceExternalId: string): Promise<void> {
    const res = await axios.get(this.url(adSetExternalId), {
      params: { ...this.auth, fields: 'targeting' },
    });
    const targeting = res.data?.targeting || {};
    const existing: Array<{ id: string }> = Array.isArray(targeting.custom_audiences) ? targeting.custom_audiences : [];
    if (existing.some((a) => a.id === audienceExternalId)) return; // já aplicada — nada a fazer

    targeting.custom_audiences = [...existing, { id: audienceExternalId }];
    await axios.post(this.url(adSetExternalId), {
      targeting: JSON.stringify(targeting),
      ...this.auth,
    });
  }

  async searchTargeting(
    type: 'interest' | 'location' | 'audience',
    query: string,
  ): Promise<TargetingResult[]> {
    const typeMap = {
      interest: 'adinterest',
      location: 'adgeolocation',
      audience: 'adTargetingCategory',
    };

    const params: any = {
      type: typeMap[type] || 'adinterest',
      q: query,
      ...this.auth,
    };

    if (type === 'location') {
      params.location_types = ['city', 'region', 'country'];
    }

    const res = await axios.get(this.url('search'), { params });
    return (res.data.data || []).map((item: any) => ({
      id:            item.id,
      name:          item.name,
      type:          item.type || type,
      audience_size: item.audience_size,
    }));
  }
}

/** Build MetaAdsAdapter from legacy settings object (backwards compat). */
export function buildMetaAdapterFromSettings(settings: any): MetaAdsAdapter {
  return new MetaAdsAdapter({
    access_token:        settings?.metaToken      || process.env.META_ACCESS_TOKEN       || '',
    ad_account_id:       settings?.adAccountId    || process.env.META_AD_ACCOUNT_ID      || '',
    app_id:              settings?.appId,
    app_secret:          settings?.appSecret,
    page_id:             settings?.pageId         || process.env.META_PAGE_ID            || '',
    pixel_id:            settings?.pixelId        || process.env.META_PIXEL_ID,
    instagram_actor_id:  settings?.instagramActorId,
  });
}
