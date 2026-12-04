/**
 * Índice de Saúde — função pura, extraída de CommandCenterView.tsx pra arquivo próprio
 * (sem nenhum componente React) porque passou a ser consumida por DOIS componentes
 * (CommandCenterView.tsx e AnalyticsView.tsx, desde a reorg de Camada 1/2/3,
 * docs/PLANO_DASHBOARD_3_CAMADAS.md). Um componente-arquivo importar uma função de OUTRO
 * componente-arquivo força o bundler a tratar os dois como uma única unidade de
 * Fast Refresh — arriscando reload cheio da página na primeira vez que o 2º componente
 * monta, em vez de hot-patch normal. Extrair pra um módulo sem componente nenhum evita
 * esse acoplamento por completo.
 */
import type { AiInsightData } from '@/lib/marketing-api';

// Peso de severidade por tipo de insight (mesma taxonomia de aiInsights.ts) — SCALE é sinal
// positivo (campanha saudável, pronta pra escalar), nunca penaliza.
const HEALTH_SEVERITY_WEIGHT: Record<string, number> = {
  PAUSE: 40,
  DOWNSCALE: 35,
  ALERT: 20,
  OPTIMIZE: 12,
  SCALE: 0,
  // Informativo (ex.: "zero lead é esperado pro objetivo desta campanha") — nunca penaliza.
  INFO: 0,
};

/**
 * Índice de Saúde — derivado dos MESMOS Insights da IA já exibidos no Feed de Decisão
 * (aiInsights.ts: getLeadEvents + benchmark real por segmento/rede, já cobre "gasto sem
 * nenhum lead" de forma absoluta, não só tendência). Usado pelo consolidado e por
 * campanha — a mesma regra nos dois casos, pra um número nunca contradizer o outro.
 *
 * @param chartRows mesma série diária (spend/conversions) só pra decidir SE há dado real no
 *   escopo/período (hasScopeData) — não entra mais na nota em si.
 * @param insights Insights da IA já escopados pro mesmo filtro (consolidado: a lista inteira;
 *   por campanha: filtrada por campaignId).
 * @param totalCampaignsInScope total de campanhas no mesmo escopo (consolidado: todas as do
 *   filtro ativo; por campanha: 1) — a penalidade é a MÉDIA por campanha, não a soma bruta,
 *   pra 1-2 campanhas problemáticas num portfólio grande não derrubarem o índice inteiro.
 */
export function computeHealth(
  chartRows: any[],
  insights: AiInsightData[],
  totalCampaignsInScope: number,
): { healthScore: number; healthTone: 'good' | 'warning' | 'critical' | 'no_data'; healthReasons: string[]; hasScopeData: boolean } {
  const hasScopeData = (chartRows || []).some((x: any) => x.spend > 0 || x.conversions > 0);

  if (!hasScopeData) {
    return { healthScore: 0, healthTone: 'no_data', healthReasons: [], hasScopeData: false };
  }

  // Pior insight POR CAMPANHA (um OPTIMIZE e um PAUSE na mesma campanha são o mesmo problema
  // visto por dois ângulos — conta só o mais grave, nunca soma os dois).
  const worstByCampaign = new Map<string, { score: number; insight: AiInsightData }>();
  for (const insight of insights || []) {
    const weight = HEALTH_SEVERITY_WEIGHT[insight.type] ?? 0;
    const score = weight * insight.confidence;
    const current = worstByCampaign.get(insight.campaignId);
    if (!current || score > current.score) {
      worstByCampaign.set(insight.campaignId, { score, insight });
    }
  }

  const totalPenalty = Array.from(worstByCampaign.values()).reduce((sum, w) => sum + w.score, 0);
  const avgPenalty = totalPenalty / Math.max(1, totalCampaignsInScope);
  const healthScore = Math.max(0, Math.min(100, Math.round(100 - avgPenalty)));

  let healthTone: 'good' | 'warning' | 'critical' | 'no_data' = 'good';
  if (healthScore < 70) healthTone = 'warning';
  if (healthScore < 45) healthTone = 'critical';

  // Razões — só as que de fato pesaram na nota (peso > 0). INFO (peso 0) é só contexto
  // informativo, nunca "ponto de atenção" — a frase completa dele vive só no Feed de
  // Decisão; aqui o card de Saúde não a repete mais, só aponta pra lá.
  const healthReasons = Array.from(worstByCampaign.values())
    .filter(w => (HEALTH_SEVERITY_WEIGHT[w.insight.type] ?? 0) > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(w => w.insight.title);

  return { healthScore, healthTone, healthReasons, hasScopeData: true };
}
