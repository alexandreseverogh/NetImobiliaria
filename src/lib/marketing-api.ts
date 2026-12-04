import axios from 'axios';

const api = axios.create({
  baseURL: '/api/admin/campanhas',
});

// Injeta o Bearer token do localStorage em todas as requisições
api.interceptors.request.use(config => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('admin-auth-token');
    if (token) {
      config.headers = config.headers ?? {};
      config.headers['Authorization'] = `Bearer ${token}`;
    }
  }
  return config;
});

export interface Creative {
  name: string;
  path: string;
  url: string;
  size: number;
  modifiedAt: string;
}

export interface ClientData {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  cpf?: string;
  city?: string;
  state?: string;
  createdAt: string;
}

export interface Campaign {
  id: string;
  metaCampaignId?: string;
  tenantId?: string;
  clientId?: string | null;
  name: string;
  objective: string;
  status: string;
  specialAdCategory?: string;
  // FASE 4 — lifecycle
  lifecycleStatus?: string;
  lifecycleChangedAt?: string | null;
  // FASE 7 — funnel stage
  funnelStage?: string;
  // Importar Campanhas Existentes — campanha que nasceu direto no Meta (não pelo wizard);
  // "somente leitura" significa que o Agente Decisor nunca age automaticamente sobre ela.
  importedReadOnly?: boolean;
  createdAt: string;
  adSets: AdSet[];
  // Filtro "vigente" do dropdown de campanhas do Dashboard — lifecycleStatus != KILLED e
  // atividade real (Insight) ou criação dentro de AGENT_INSIGHT_RECENCY_DAYS. Não afeta
  // nenhum cálculo — só o que aparece por padrão na lista.
  isVigente?: boolean;
  // Vida inteira da campanha (nunca o período filtrado no dashboard) — dias desde o 1º dado
  // real até hoje, e gasto médio diário nessa janela completa. null = sem nenhum dado ainda.
  daysRunning?: number | null;
  avgDailySpend?: number | null;
}

export interface AdSet {
  id: string;
  name: string;
  dailyBudget: number;
  startTime: string;
  endTime?: string;
  optimizationGoal: string;
  billingEvent: string;
  ageMin: number;
  ageMax: number;
  genders: number[];
  locations: any;
  interests: any;
  scheduleDays: number[];
  ads: Ad[];
}

export interface Ad {
  id: string;
  name: string;
  status: string;
  creativeType: string;
  images: string[];
  body: string;
  headline?: string;
  linkUrl?: string;
  ctaType: string;
  trackingId?: string;
}

export interface InsightData {
  id: string;
  campaignId: string;
  date: string;
  impressions: number;
  reach: number;
  clicks: number;
  spend: number;
  cpc: number;
  cpm: number;
  ctr: number;
  conversions: number;
  frequency: number;
  metaLinkClicks?: number;
  metaConversationsStarted?: number;
  // FASE 5 — Video Metrics
  videoViews3s?: number;
  videoViews15s?: number;
  thruplayViews?: number;
}

export interface AiInsightData {
  campaignId: string;
  campaignName: string;
  // DOWNSCALE já era gerado por aiInsights.ts (regra de CPL muito alto) mas nunca entrou nesse
  // union — a API sempre devolveu o valor real, só o tipo TS ficava desatualizado.
  type: 'OPTIMIZE' | 'PAUSE' | 'SCALE' | 'ALERT' | 'DOWNSCALE' | 'INFO';
  title: string;
  description: string;
  confidence: number;
}

export interface LeadData {
  id: string;
  campaignId?: string;
  clientId?: string | null;
  adId?: string;
  phoneClicked: string;
  utmSource?: string;
  utmCampaign?: string;
  utmContent?: string;
  clickedAt: string;
}

// Filtro comum por contexto de cliente
export type ClientFilter = string | 'own' | undefined;

// ─── Segmentos ───────────────────────────────────────────────────────────────
export interface SegmentOption {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  colorTheme: string | null;
  clientCount: number;
  campaignCount: number;
  isOwn: boolean;
}

export const getSegments = () =>
  api.get<SegmentOption[]>('/segments').then(r => r.data);

// ─── Clientes ────────────────────────────────────────────────────────────────
export const getClients = (params?: { search?: string; segmentId?: string }) =>
  api.get<ClientData[]>('/clients', { params }).then(r => r.data);

// ─── Criativos ────────────────────────────────────────────────────────────────
export const getCreatives = () =>
  api.get<{ images: Creative[] }>('/criativos').then(r => r.data);

export interface CreativeAnalysisStatus {
  id: string;
  analysis_status: 'pending' | 'running' | 'done' | 'failed' | null;
  angle: string | null;
  error_message?: string | null;
}

/** Consulta o status de análise (Visão) de um conjunto específico de criativos — usado pra
 *  pollar o ângulo inferido logo após o lançamento de uma campanha, sem esperar o job de
 *  classificação em lote (Portfólio → Performance por Ângulo). */
export const getCreativeAnalysisByIds = (ids: string[]) =>
  api
    .get<{ assets: CreativeAnalysisStatus[] }>('/criativos/library', { params: { ids: ids.join(',') } })
    .then(r => r.data.assets);

// ─── Campanhas ────────────────────────────────────────────────────────────────
export const getCampaigns = (clientId?: ClientFilter) =>
  api.get<Campaign[]>('/campaigns', { params: { clientId } }).then(r => r.data);

export const createCampaign = (data: any) =>
  api.post('/campaigns', data).then(r => r.data);

export const updateCampaignStatus = (id: string, status: string) =>
  api.patch(`/campaigns/${id}/status`, { status }).then(r => r.data);

export const deleteCampaign = (id: string) =>
  api.delete(`/campaigns/${id}`).then(r => r.data);

// ─── Insights ────────────────────────────────────────────────────────────────
export const getInsights = (params?: { campaignId?: string; clientId?: ClientFilter; startDate?: string; endDate?: string }) =>
  api.get('/insights', { params }).then(r => r.data);

export const syncInsights = () =>
  api.post('/insights/sync').then(r => r.data);

export const getAiInsights = (params?: {
  campaignId?: string; clientId?: ClientFilter; segmentId?: string;
  objectiveFilter?: string; statusFilter?: string; adSetId?: string;
  startDate?: string; endDate?: string; network?: string;
}) => api.get('/insights/ai', { params }).then(r => r.data);

// ─── Leads ────────────────────────────────────────────────────────────────────
export const getLeads = (params?: {
  campaignId?: string;
  clientId?: ClientFilter;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}) => api.get('/leads', { params }).then(r => r.data);

export const getLeadStats = (params?: {
  clientId?: ClientFilter;
  startDate?: string;
  endDate?: string;
  campaignId?: string;
}) => api.get('/leads/stats', { params }).then(r => r.data);

// ─── Configurações ────────────────────────────────────────────────────────────
export const getSettings = () =>
  api.get('/settings').then(r => r.data);

export const updateSettings = (data: any) =>
  api.put('/settings', data).then(r => r.data);

export const getWhatsAppConfig = () =>
  api.get('/settings/whatsapp').then(r => r.data);

export const updateWhatsAppConfig = (data: any) =>
  api.put('/settings/whatsapp', data).then(r => r.data);

export interface ClientWithCreativesPath {
  id: string;
  name: string;
  email: string | null;
  creativesPath: string | null;
}

export const getClientCreativePaths = (): Promise<{ clients: ClientWithCreativesPath[] }> =>
  api.get('/settings/client-creatives').then(r => r.data);

export const updateClientCreativePath = (clientId: string, creativesPath: string) =>
  api.put('/settings/client-creatives', { clientId, creativesPath }).then(r => r.data);

// ─── Identidade Meta (page_id, pixel_id, instagram, website) ─────────────────
export interface MetaIdentitySettings {
  pageId:           string;
  pixelId:          string;
  instagramActorId: string;
  accessToken:      string;
  appId:            string;
  adAccountId:      string;
  credentialsActive: boolean;
  lastValidated:    string | null;
  tokenExpiresAt:   string | null;
  website:          string;
  tenantName:       string;
}

export const getMetaIdentity = (): Promise<MetaIdentitySettings> =>
  api.get('/settings/meta-identity').then(r => r.data);

export const updateMetaIdentity = (data: {
  pageId?: string;
  pixelId?: string;
  instagramActorId?: string;
  website?: string;
}) => api.put('/settings/meta-identity', data).then(r => r.data);

// Fase 6 (docs/PLANO_DASHBOARD_3_CAMADAS.md) — config GA4 do tenant.
export interface Ga4Settings {
  website: string;
  ga4PropertyId: string;
  serviceAccountEmail: string | null;
}

export const getGa4Settings = (): Promise<Ga4Settings> =>
  api.get('/settings/ga4').then(r => r.data);

export const updateGa4Settings = (data: { ga4PropertyId: string }) =>
  api.put('/settings/ga4', data).then(r => r.data);


export const searchInterests = (q: string) =>
  api.get('/meta/targeting/interests', { params: { q } }).then(r => r.data);

export const searchLocations = (q: string) =>
  api.get('/meta/targeting/locations', { params: { q } }).then(r => r.data);

// ─── LLM ─────────────────────────────────────────────────────────────────────
export interface LlmSettings {
  llmProvider: string;
  llmModel: string;
  llmApiKeyMasked: string;
  llmApiKeySet: boolean;
  /** Só presente na chamada sem clientId (nível tenant) — se o valor acima veio de uma
   *  linha própria do tenant, ou foi herdado da cascata (segmento/global/default de código). */
  isTenantOverride?: boolean;
  inheritedFrom?: 'segment' | 'global' | 'default' | null;
}

export interface LlmModelOption {
  id: string;
  provider: string;
  providerLabel: string;
  modelId: string;
  modelLabel: string;
  baseUrl: string | null;
  qualityScore: number;
  isFree: boolean;
  contextWindow: number | null;
  isRecommended: boolean;
  notes: string | null;
}

export interface LlmModelsResponse {
  providers: Record<string, { label: string; models: LlmModelOption[] }>;
  flat: LlmModelOption[];
}

// clientId opcional (docs/CHECKPOINT.md, 2026-08-28) — cascata Cliente→Tenant→Segmento→Global,
// só CRM/Mensageria. Sem clientId, opera na config do próprio tenant (comportamento de sempre).
export const getLlmSettings = (clientId?: string | null) =>
  api.get<LlmSettings>('/settings/llm', { params: clientId ? { clientId } : undefined }).then(r => r.data);

export const getLlmModels = () =>
  api.get<LlmModelsResponse>('/settings/llm/models').then(r => r.data);

export const updateLlmSettings = (data: { llmProvider?: string; llmModel?: string; llmApiKey?: string; clientId?: string | null }) =>
  api.put('/settings/llm', data).then(r => r.data);

export const deleteLlmSettings = (clientId: string) =>
  api.delete('/settings/llm', { params: { clientId } }).then(r => r.data);

export const testLlmConnection = () =>
  api.post<{ success: boolean; provider: string; model: string; response?: string; error?: string }>('/settings/llm/test').then(r => r.data);

// ─── Catálogo de Métricas — cascata Segmento → Tenant → Cliente ──────────────
// Ver docs/CHECKPOINT.md (plano "typed-percolating-riddle"). Mesmo padrão do bloco de LLM
// acima (clientId opcional → escopo tenant vs. cliente), mas este É consumido por Campanhas.
export interface CascadeMetric {
  metricKey: string;
  metaField: string;
  label: string;
  unit: 'currency' | 'percent' | 'count' | 'ratio' | 'score';
  betterDirection: 'higher_is_better' | 'lower_is_better' | 'neutral';
  chartType: 'area' | 'line' | 'bar';
  category: string;
  benchmarkKey: string | null;
  actionType: string | null;
  isKpiCard: boolean;
}

export type MetricCascadeLevel = 'client' | 'client_segment' | 'tenant' | 'segment';

export interface MetricCascadeResponse {
  resolvedMetrics: CascadeMetric[];
  resolvedLevel: MetricCascadeLevel;
  overrideMetrics: CascadeMetric[] | null;
  /** Segmento de referência pra ESTE escopo (do cliente, se ele tiver um próprio; senão do
   * tenant) — null só se nenhum segmento resolveu (não deveria acontecer em runtime normal). */
  segment: { id: string; name: string } | null;
  segmentReferenceMetrics: CascadeMetric[];
  editingLevel: 'tenant' | 'client';
}

export const getMetricsCascade = (clientId?: string | null) =>
  api.get<MetricCascadeResponse>('/settings/metrics', { params: clientId ? { clientId } : undefined }).then(r => r.data);

export const saveMetricsCascade = (data: { clientId?: string | null; metrics: Partial<CascadeMetric>[] }) =>
  api.put('/settings/metrics', data).then(r => r.data);

export const deleteMetricsCascade = (clientId: string | null) =>
  api.delete('/settings/metrics', { params: clientId ? { clientId } : undefined }).then(r => r.data);

export const testWhatsAppBriefing = () =>
  api.post('/settings/whatsapp/test-briefing').then(r => r.data);

// ─── Briefings ───────────────────────────────────────────────────────────────
export interface StrategicBriefingData {
  id: string;
  type: string;
  clientId?: string | null;
  segmentId?: string | null;
  segmentName?: string | null;
  periodDays?: number | null;
  content: {
    urgentAlerts: string[];
    performanceSummary: string;
    campaignAnalysis: { campaignName: string; status: string; recommendation: string }[];
    budgetRecommendations: string[];
    actionItems: string[];
    tomorrowPlan?: string;
  };
  createdAt: string;
}

export const getBriefings = (params?: { limit?: number; type?: string; clientId?: ClientFilter; segmentId?: string }) =>
  api.get<StrategicBriefingData[]>('/briefings', { params }).then(r => r.data);

export const getLatestBriefing = (params?: { type?: string; clientId?: ClientFilter; segmentId?: string }) =>
  api.get<StrategicBriefingData[]>('/briefings/latest', { params }).then(r => r.data);

export const generateBriefing = (
  type: string,
  clientId?: string,
  periodDays?: number,
  segmentId?: string,
  startDate?: string,
  endDate?: string,
) =>
  api.post<StrategicBriefingData[]>('/briefings/generate', { type, clientId, periodDays, segmentId, startDate, endDate }).then(r => r.data);

// ─── Dashboard ───────────────────────────────────────────────────────────────
export interface DeltaData {
  conversationsStarted?: number;
  spend: number;
  clicks: number;
  impressions: number;
  reach: number;
  conversions: number;
  ctr: number;
  cpc: number;
  cpm: number;
  leads: number;
}

export interface FunnelData {
  impressions: number;
  clicks: number;
  leads: number;
  // Conversão bruta reportada pela própria rede de anúncio (Meta/Google) — não é mais usado
  // pela 4ª etapa do funil (ver dealsWon), mantido só pra retrocompatibilidade de tipo.
  conversions: number;
  // Negócios fechados reais (CRM — Kanban, etapa Ganho), atribuídos à campanha via
  // marketing_eventos. null = indisponível (tenant sem módulo CRM contratado) — nunca
  // confundir com "0 negócios fechados" (ver revenueAttributionService.getDealsWonByCampaignIds).
  dealsWon: number | null;
  crmAvailable: boolean;
}

export interface DashboardTotals {
  spend: number;
  clicks: number;
  impressions: number;
  reach: number;
  conversions: number;
  ctr: number;
  cpc: number;
  cpm: number;
  spendByNetwork?: Record<string, number>;
}

export interface DashboardFullData {
  currentPeriod: { insights: InsightData[]; totals: DashboardTotals; leadCount: number };
  previousPeriod: { totals: DashboardTotals; leadCount: number };
  deltas: DeltaData;
  campaigns: Campaign[];
  adSets: { id: string; name: string; campaignId: string; campaignName: string }[];
  dailyLeads: { date: string; count: number }[];
  leadsByNetwork?: Record<string, number>;
  // Leads reais por campanha — alimenta "Onde está o Dinheiro?" (antes lia c.spend/c.leads,
  // campos que nunca existiram no model Campaign — sempre mostrava R$ 0,00 / 0 leads)
  leadsByCampaign?: Record<string, number>;
  // Negócios fechados (CRM) por campanha — alimenta a 4ª etapa do Funil de Conversão quando
  // expandido por campanha. Ausente/vazio quando crmAvailable=false.
  dealsByCampaignId?: Record<string, number>;
  // Tenant tem o módulo CRM contratado — mesmo flag usado em dealsByCampaignId/funnelData.
  crmAvailable?: boolean;
  // Hook Rate: visualizações de 3s e impressões SÓ dos anúncios de vídeo, por campanha.
  videoHookByCampaign?: Record<string, { views3s: number; impressions: number }>;
  // Leads por dia de cada campanha (CPL diário por campanha).
  dailyLeadsByCampaign?: Record<string, { date: string; count: number }[]>;
  // FASE 1 (Google Ads) A7 — comparativo CPL por rede (meta/google/...)
  cplByNetwork?: Record<string, { spend: number; leads: number; cpl: number | null }>;
  // PARTE D1 — redes com dado real no escopo atual (antes do filtro de rede), alimenta o seletor
  availableNetworks?: string[];
  // Subconjunto de availableNetworks que NÃO está mais contratado pelo tenant agora — dado
  // histórico continua contando nos cálculos (nunca escondido retroativamente), só avisa.
  discontinuedNetworks?: string[];
  /** ISO da data mais recente de dado coletado da rede no escopo (null se nunca coletou). */
  lastCollectedAt?: string | null;
  // Sinais de WhatsApp reportados pela própria Meta (independem do nosso rastreio de cliques)
  metaSignals?: { linkClicks: number; conversationsStarted: number; cpl: number | null };
  // Mesmos sinais, por campanha (id da campanha → totais no período)
  metaSignalsByCampaign?: Record<string, { linkClicks: number; conversationsStarted: number }>;
  funnelData: FunnelData;
}

export interface PredictionPoint {
  date: string;
  predicted: number;
  upperBound: number;
  lowerBound: number;
}

export interface PredictionData {
  spend: PredictionPoint[];
  leads: PredictionPoint[];
  ctr: PredictionPoint[];
  cpc: PredictionPoint[];
  /** Multiplicador de sigma usado nas bandas (ex: 1.5 → ±1.5σ ≈ 86.6 %) */
  sigmaMult?: number;
  historical: {
    dates: string[];
    spend: number[];
    clicks: number[];
    impressions: number[];
    ctr: number[];
    cpc: number[];
    leads: number[];
  };
  insufficientData?: boolean;
}

// ─── Funil (FASE 7) ──────────────────────────────────────────────────────────

export interface FunnelStage {
  code: string;
  label: string;
  icon: string;
  campaigns_count: number;
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  conversions: number;
}

export interface FunnelConversionRates {
  tof_ctr:     number;   // CTR do topo (impressões→cliques)
  mof_ltr:     number;   // Lead-through-rate do meio (cliques→leads)
  bof_cvr:     number;   // Conversion rate do fundo (leads→conversões)
  overall_ctr: number;
  overall_ltr: number;
  overall_cpl: number;
}

export interface FunnelData7 {
  stages:          FunnelStage[];
  conversionRates: FunnelConversionRates;
  totals: {
    spend: number; impressions: number; clicks: number;
    leads: number; conversions: number; cpl: number;
    dealsWon: number | null; crmAvailable: boolean;
  };
  bottleneck: string | null;
  period: { startDate: string; endDate: string };
}

export const getFunnelData = (params?: {
  startDate?: string; endDate?: string; clientId?: ClientFilter; segmentId?: string;
  campaignId?: string; objectiveFilter?: string; statusFilter?: string; adSetId?: string;
  network?: string;
}) => api.get<FunnelData7>('/dashboard/funnel', { params }).then(r => r.data);

export const generateFunnelDiagnosis = (body: {
  stages: FunnelStage[];
  conversionRates: FunnelConversionRates;
  totals: FunnelData7['totals'];
  period: { startDate: string; endDate: string };
  clientId?: ClientFilter;
}) => api.post<{ diagnosis: string; generatedAt: string }>('/dashboard/funnel/diagnosis', body).then(r => r.data);

export const updateCampaignFunnelStage = (id: string, funnelStage: string) =>
  api.patch(`/campaigns/${id}/funnel-stage`, { funnelStage }).then(r => r.data);

export const getDashboardFull = (params?: {
  startDate?: string;
  endDate?: string;
  campaignId?: string;
  clientId?: ClientFilter;
  segmentId?: string;
  objectiveFilter?: string;
  statusFilter?: string;
  adSetId?: string;
  network?: string;
}) => api.get<DashboardFullData>('/dashboard/full', { params }).then(r => r.data);

export const getDashboardPredictions = (params?: {
  campaignId?: string; clientId?: ClientFilter; segmentId?: string; days?: number;
  objectiveFilter?: string; statusFilter?: string; adSetId?: string;
  startDate?: string; endDate?: string; network?: string;
}) => api.get<PredictionData>('/dashboard/predictions', { params }).then(r => r.data);

export interface CplTimelinePoint { date: string; spend: number; leads: number; cpl: number }
export interface CplTimelineData {
  data: CplTimelinePoint[];
  totals: { spend: number; leads: number; cpl: number };
}

export const getCplTimeline = (params?: {
  startDate?: string; endDate?: string; clientId?: ClientFilter; segmentId?: string; campaignId?: string;
  network?: string;
}) => api.get<CplTimelineData>('/dashboard/cpl', { params }).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   FASE 8 — Tracking Health Monitor
────────────────────────────────────────────────────────────── */

export type HealthCheckStatus = 'ok' | 'warn' | 'critical' | 'skip';

export interface TrackingCheckResult {
  id: string;
  label: string;
  status: HealthCheckStatus;
  value: string | number | null;
  detail: string;
}

export interface TrackingHealthIssue {
  severity: 'warn' | 'critical';
  checkId: string;
  message: string;
}

export interface TrackingHealthResult {
  id?: string;
  overallScore: number;
  checks: TrackingCheckResult[];
  issues: TrackingHealthIssue[];
  createdAt?: string;
}

export interface TrackingHealthHistoryEntry {
  id: string;
  overallScore: number;
  issueCount: number;
  createdAt: string;
}

export interface TrackingHealthData {
  latest: TrackingHealthResult | null;
  history: TrackingHealthHistoryEntry[];
}

export interface SegmentationFact {
  kind: 'age_gender' | 'region' | 'hour';
  tone: 'good' | 'warn' | 'info';
  text: string;
}

export interface SegmentationInsightsData {
  days: number;
  hasData: boolean;
  facts: SegmentationFact[];
  narrative: string | null;
}

export interface SegmentationInsightsParams {
  startDate: string;
  endDate: string;
  segmentId?: string | null;
  clientId?: string | null;
  campaignId?: string | null;
}

/** Fatos determinísticos do período (sem IA). */
export const getSegmentationInsights = (p: SegmentationInsightsParams) =>
  api.get<SegmentationInsightsData>('/dashboard/segmentation/insights', {
    params: {
      startDate: p.startDate, endDate: p.endDate,
      ...(p.segmentId ? { segmentId: p.segmentId } : {}),
      ...(p.clientId ? { clientId: p.clientId } : {}),
      ...(p.campaignId ? { campaignId: p.campaignId } : {}),
    },
  }).then(r => r.data);

/** Narrativa redigida pela IA sobre os fatos (sob demanda). */
export const generateSegmentationNarrative = (p: SegmentationInsightsParams) =>
  api.post<SegmentationInsightsData>('/dashboard/segmentation/insights', null, {
    params: {
      startDate: p.startDate, endDate: p.endDate,
      ...(p.segmentId ? { segmentId: p.segmentId } : {}),
      ...(p.clientId ? { clientId: p.clientId } : {}),
      ...(p.campaignId ? { campaignId: p.campaignId } : {}),
    },
  }).then(r => r.data);

export const getTrackingHealth = (clientId?: string | null, segmentId?: string | null) =>
  api.get<TrackingHealthData>('/tracking/health', {
    params: { ...(clientId ? { clientId } : {}), ...(segmentId ? { segmentId } : {}) },
  }).then(r => r.data);

export const runTrackingHealth = (clientId?: string | null, segmentId?: string | null) =>
  api.post<TrackingHealthResult>('/tracking/health', {
    ...(clientId ? { clientId } : {}),
    ...(segmentId ? { segmentId } : {}),
  }).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   BENCHMARKS — resolução dinâmica por tenant/segmento/cliente
────────────────────────────────────────────────────────────── */

export interface HookRateBenchmarks {
  hook_rate_critical: number;
  hook_rate_min:      number;
  hook_rate_good:     number;
}

export const getHookRateBenchmarks = (clientId?: string | null, segmentId?: string | null): Promise<HookRateBenchmarks> =>
  api.get<HookRateBenchmarks>('/benchmarks', {
    params: {
      keys: 'hook_rate_critical,hook_rate_min,hook_rate_good',
      ...(clientId  ? { clientId }  : {}),
      ...(segmentId ? { segmentId } : {}),
    },
  }).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   FASE 8.5 — Signal-Driven Anticipation
────────────────────────────────────────────────────────────── */

export type CalibrationAction =
  | 'HOLD_BUDGET'
  | 'SWAP_CREATIVE'
  | 'EXPAND_AUDIENCE'
  | 'SHIFT_BUDGET'
  | 'REVIEW_OFFER'
  | 'SCALE';

export interface CalibrationInsight {
  campaignId:   string;
  campaignName: string;
  action:       CalibrationAction;
  title:        string;
  detail:       string;
  confidence:   number;
}

export interface TimeToEvent {
  event:      'FATIGUE' | 'EXIT_LEARNING' | 'AUDIENCE_EXHAUSTION';
  adsetId?:   string;
  campaignId: string;
  daysUntil:  number | null;
  detail:     string;
  confidence: number;
}

export interface Trajectory {
  signal:      'engagement_ranking' | 'cpm' | 'frequency' | 'first_impression_ratio';
  direction:   'up' | 'down' | 'stable';
  implication: string;
  values:      number[];
}

export interface AnticipationResult {
  campaignId:   string;
  events:       TimeToEvent[];
  trajectories: Trajectory[];
}

export const getAnticipation = (params?: {
  clientId?: ClientFilter;
  segmentId?: string;
  campaignId?: string;
  network?: string;
}) => api.get<AnticipationResult[]>('/dashboard/anticipation', { params }).then(r => r.data);

export const getCalibrationInsights = (params?: {
  campaignId?: string;
  clientId?: ClientFilter;
  objectiveFilter?: string;
  statusFilter?: string;
}) => api.get<{ insights: AiInsightData[]; calibrationActions: CalibrationInsight[] }>(
  '/insights/ai', { params }
).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   FASE 10 — Portfolio Dashboard + Cross-Pollination
────────────────────────────────────────────────────────────── */

export interface PortfolioMetrics {
  spend: number;
  leads: number;
  cpl: number | null;
  ctr: number | null;
  impressions: number;
  clicks: number;
  campaigns: number;
}

export interface PortfolioBenchmarks {
  cplIdeal: number | null;
  cplCritical: number | null;
  ctrMin: number | null;
}

export interface PortfolioClient {
  clientId: string | null;
  clientName: string;
  segment: { id: string; name: string; slug: string } | null;
  metrics: PortfolioMetrics;
  benchmarks: PortfolioBenchmarks;
  status: 'ok' | 'warn' | 'critical' | 'nodata';
}

export interface PortfolioData {
  period: number;
  totalClients: number;
  totalSpend: number;
  totalLeads: number;
  avgCpl: number | null;
  clients: PortfolioClient[];
}

export const getPortfolio = (params?: {
  period?: number;
  segmentId?: string;
}) => api.get<PortfolioData>('/campanhas/portfolio', { params }).then(r => r.data);

/* ── Cross-Insights ── */

export type CrossInsightType = 'opportunity' | 'warning' | 'pattern';

export interface CrossInsight {
  id: string;
  type: CrossInsightType;
  title: string;
  description: string;
  sourceClients: string[];
  targetClients: string[];
  metric?: string;
  improvement?: string;
}

export interface CrossInsightsData {
  generatedAt: string;
  period: number;
  totalClients: number;
  narrative: string | null;
  insights: CrossInsight[];
  topPerformers: { clientName: string; cpl: number | null; spend: number }[];
  underperformers: { clientName: string; cpl: number | null; spend: number; reason: string }[];
}

export const getCrossInsights = (params?: { period?: number }) =>
  api.get<CrossInsightsData>('/campanhas/portfolio/cross-insights', { params }).then(r => r.data);

export const generateCrossInsightsNarrative = (params?: { period?: number }) =>
  api.post<CrossInsightsData>('/campanhas/portfolio/cross-insights', params ?? {}).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   FASE 1 (Google Ads) A7 — drill-down de Search Terms
────────────────────────────────────────────────────────────── */

export interface GoogleSearchTermRow {
  campaignId: string;
  searchTerm: string;
  matchType: string;
  status: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
}

export interface GoogleCampaignSummary {
  id: string;
  name: string;
  avgSearchBudgetLostIs: number;
  roas: number | null;
  spend?: number;
  conversionValue?: number;
}

export interface GoogleSearchTermsData {
  campaigns: GoogleCampaignSummary[];
  terms: GoogleSearchTermRow[];
}

export const getGoogleSearchTerms = (params?: { campaignId?: string; status?: string; windowDays?: number }) =>
  api.get<GoogleSearchTermsData>('/google/search-terms', { params }).then(r => r.data);

export const negateGoogleSearchTerm = (data: { campaignId: string; searchTerm: string; matchType: string }) =>
  api.post<{ ok: boolean }>('/google/search-terms/negate', data).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   Importar Campanhas Existentes — campanha lançada direto na rede, não pelo wizard
────────────────────────────────────────────────────────────── */

export interface ExternalCampaign {
  externalId: string;
  name: string;
  status: string;
  objective: string | null;
  createdTime: string | null;
  alreadyImported: boolean;
  /** Id local da Campaign já importada — null se ainda não importada. */
  localCampaignId: string | null;
}

export const getImportableCampaigns = (params?: { network?: string }) =>
  api.get<{ campaigns: ExternalCampaign[]; error?: string }>('/campaigns/import', { params }).then(r => r.data);

export const importCampaign = (data: {
  network: string;
  externalId: string;
  name: string;
  objective?: string;
  status?: string;
  clientId?: string | null;
  importedReadOnly?: boolean;
}) => api.post<{ campaign: Campaign }>('/campaigns/import', data).then(r => r.data);

/* ──────────────────────────────────────────────────────────────
   Código de rastreio manual — docs/PLANO_REF_MANUAL_CAMPANHA_IMPORTADA.md
────────────────────────────────────────────────────────────── */

export interface ManualRefData {
  manualRef: string | null;
  taggedMessage: string | null;
}

export const getManualRef = (campaignId: string) =>
  api.get<ManualRefData>(`/campaigns/${campaignId}/manual-ref`).then(r => r.data);

export const generateManualRef = (campaignId: string, regenerate?: boolean) =>
  api.post<ManualRefData & { regenerated?: boolean }>(
    `/campaigns/${campaignId}/manual-ref`,
    { regenerate: !!regenerate },
  ).then(r => r.data);

export default api;
