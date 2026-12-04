/**
 * Fase 3 — Camada 2: Feed unificado de Decisão (docs/PLANO_DASHBOARD_3_CAMADAS.md).
 *
 * `DashboardActionItem` é a forma comum que QUALQUER lente pode usar pra promover 1 achado
 * pro feed único da Camada 2 — generaliza o precedente que já existia só pra
 * `CREATIVE_FATIGUE → /criativos/padroes`. Hoje consome 2 fontes novas que já eram
 * computadas e passadas como prop pra `CommandCenterView` mas nunca apareciam no feed
 * (`hookSaturation` — Criativos; `funnelData.bottleneck` — Análise de Dados), ao lado dos
 * `AiInsightData` que já alimentavam "Alertas Acionáveis". Nenhuma chamada de rede nova.
 */
import type { AiInsightData } from '@/lib/marketing-api';
import type { HookSaturationResult } from '@/lib/marketing/services/hookSaturationService';

export type ActionSeverity = 'critical' | 'warning' | 'opportunity' | 'info';

export interface DashboardActionItem {
  /** De onde veio o achado — não é mostrado como filtro, só identifica a origem pro deep
   *  link certo (mesmo espírito do card do topo já existente, que mostra campaignName). */
  domain: 'performance' | 'criativos' | 'funil' | 'demanda';
  title: string;
  description: string;
  severity: ActionSeverity;
  /** 0-1, usado só pra ordenar dentro da mesma severidade — nunca exibido. */
  confidence: number;
  campaignName?: string;
  ctaLabel?: string;
  /** Navegação pra outra página/lente. */
  deepLinkHref?: string;
  /** Rola até um elemento JÁ visível nesta mesma tela (ex.: o card do Funil, logo abaixo). */
  scrollToId?: string;
  /** Navega pra outra CAMADA/aba da mesma tela — diferente de scrollToId (mesma camada) e
   *  deepLinkHref (outra página). 'deep-dive' = aba Inteligência Profunda; 'analytics' =
   *  aba Análise de Dados (onde Evolução/Saúde/Funil de Conversão vivem desde a reorg de
   *  Camada 1/2/3, docs/PLANO_DASHBOARD_3_CAMADAS.md). */
  navigateAction?: 'deep-dive' | 'analytics';
}

const SEVERITY_RANK: Record<ActionSeverity, number> = { critical: 3, warning: 2, opportunity: 1, info: 0 };

const AI_TYPE_TO_SEVERITY: Record<AiInsightData['type'], ActionSeverity> = {
  PAUSE: 'critical',
  ALERT: 'critical',
  DOWNSCALE: 'warning',
  OPTIMIZE: 'warning',
  SCALE: 'opportunity',
  INFO: 'info',
};

export function fromAiInsight(i: AiInsightData): DashboardActionItem {
  return {
    domain: 'performance',
    title: i.title,
    description: i.description,
    severity: AI_TYPE_TO_SEVERITY[i.type] ?? 'info',
    confidence: i.confidence,
    campaignName: i.campaignName,
  };
}

/** Criativos — portfólio saturado num único hook (mesmo achado já exibido em
 *  "Inteligência Profunda", nunca antes promovido pra este feed). */
export function fromHookSaturation(h: HookSaturationResult | null | undefined): DashboardActionItem | null {
  if (!h || !h.saturationAlert) return null;
  return {
    domain: 'criativos',
    title: 'Portfólio de criativos saturado',
    description:
      h.suggestion ??
      `${h.dominantShare.toFixed(0)}% dos criativos ativos usam o mesmo gancho (${h.dominantHook ?? 'dominante'}) — pouca diversidade pode acelerar a fadiga do público.`,
    severity: 'warning',
    confidence: Math.min(0.95, h.dominantShare / 100),
    ctaLabel: 'Ver padrões de criativo',
    deepLinkHref: '/admin/campanhas/criativos/padroes',
  };
}

const BOTTLENECK_LABEL: Record<string, string> = { TOF: 'Topo do Funil', MOF: 'Meio do Funil', BOF: 'Fundo do Funil' };
const BOTTLENECK_DETAIL: Record<string, string> = {
  TOF: 'mais da metade do investimento está no Topo do Funil com CTR abaixo de 1% — o público não está respondendo ao criativo/segmentação.',
  MOF: 'o Meio do Funil concentra investimento real mas a taxa de engajamento segue baixa.',
  BOF: 'o Fundo do Funil tem investimento relevante mas converte abaixo do esperado.',
};

/** Análise de Dados — gargalo de estágio do Funil de Atração (Funil A), já calculado pela
 *  API do funil (`bottleneck`), nunca antes promovido pra este feed — só aparecia como
 *  destaque visual dentro do próprio gráfico. */
export function fromFunnelBottleneck(bottleneck: string | null | undefined): DashboardActionItem | null {
  if (!bottleneck || !BOTTLENECK_LABEL[bottleneck]) return null;
  return {
    domain: 'funil',
    title: `Gargalo identificado — ${BOTTLENECK_LABEL[bottleneck]}`,
    description: `${BOTTLENECK_DETAIL[bottleneck]} Ver "Funil de Conversão" em Análise de Dados.`,
    severity: 'warning',
    confidence: 0.85,
    ctaLabel: 'Ver Funil de Conversão',
    navigateAction: 'analytics',
  };
}

const GA4_ENGAGEMENT_MIN = 0.3;

/**
 * GA4/Audiência do Site (Fase 6) — promove quando a taxa de engajamento real do site está
 * baixa (muito "curioso passando", pouco "comprador genuíno" — exatamente a distinção que
 * motivou esta frente inteira). Pura, sem rede — fica pronta pra uso real quando houver dado
 * (nenhum tenant tem GA4 conectado nesta instância ainda; não wireada em Camada 1/2 por
 * falta de dado real pra validar — ver Fase 6 no plano).
 */
export function fromGa4Summary(summary: { totalSessions: number; avgEngagementRate: number } | null): DashboardActionItem | null {
  if (!summary || summary.totalSessions < 20 || summary.avgEngagementRate >= GA4_ENGAGEMENT_MIN) return null;
  return {
    domain: 'funil', // mesmo domínio "qualidade de visitante", sem lente própria ainda
    title: 'Engajamento do site abaixo do esperado',
    description: `Só ${(summary.avgEngagementRate * 100).toFixed(0)}% das sessões reais engajaram com o site (${summary.totalSessions} sessões no período) — sinal de que mais visitantes são curiosos do que potenciais compradores.`,
    severity: 'warning',
    confidence: Math.min(0.9, (GA4_ENGAGEMENT_MIN - summary.avgEngagementRate) * 2 + 0.6),
  };
}

/** Fase 7 — mesmo quadrante já usado pelo Farol de Milha (oceano-azul = demanda externa
 *  alta sem presença correspondente), mas aqui a lista completa, não só o melhor global —
 *  o Farol é o glance de 1 slot; este feed é a lista exaustiva da Camada 2. */
export interface RadarAngleSummary {
  label:      string;
  exogenous:  number | null;
  quadrant:   string | null;
  topRegions?: { geoName: string }[];
}

export function fromRadarAngle(segmentName: string, a: RadarAngleSummary): DashboardActionItem | null {
  if (a.quadrant !== 'oceano-azul' || a.exogenous === null) return null;
  const geoSuffix = a.topRegions && a.topRegions.length > 0
    ? ` Mais forte em ${a.topRegions.map(r => r.geoName).join(', ')}.`
    : '';
  return {
    domain: 'demanda',
    title: `Oportunidade de mercado — ${a.label}`,
    description:
      `Demanda externa alta por "${a.label}" (segmento ${segmentName}), sem campanha correspondente saturada nesse ângulo — espaço real pra testar.${geoSuffix}`,
    severity: 'opportunity',
    confidence: Math.min(0.95, a.exogenous / 100),
    ctaLabel: 'Ver Radar de Demanda',
    navigateAction: 'deep-dive',
  };
}

export function sortActionItems(items: DashboardActionItem[]): DashboardActionItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (rankDiff !== 0) return rankDiff;
    return b.confidence - a.confidence;
  });
}
