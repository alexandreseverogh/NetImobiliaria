import React, { useEffect, useState } from 'react';
import { aggregateMetrics, campaignDailySeries } from '@/components/marketing/dashboard/consolidatedMetrics';
import { SparklesIcon, BoltIcon, ExclamationTriangleIcon, CheckCircleIcon, InformationCircleIcon } from '@heroicons/react/24/outline';
import { formatCurrency, formatCurrencyCompact, formatNumber, formatPercent, cn, networkLabel } from '@/lib/marketing-utils';
import { KpiCard, HookRateKpiCard } from '@/components/marketing/dashboard/KpiCard';
import { CampaignMapWidget } from '@/components/marketing/CampaignMapWidget';
import { FarolPulso } from '@/components/marketing/dashboard/FarolPulso';
import { fromAiInsight, fromHookSaturation, fromFunnelBottleneck, fromRadarAngle, sortActionItems, type DashboardActionItem } from '@/components/marketing/dashboard/actionFeed';
import { CampaignSpendPieChart, type CampaignSpendDatum } from '@/components/marketing/charts/CampaignSpendPieChart';
import { computeHealth } from '@/components/marketing/dashboard/campaignHealth';
import type { DashboardFullData, AiInsightData } from '@/lib/marketing-api';
import type { HookSaturationResult } from '@/lib/marketing/services/hookSaturationService';

interface CommandCenterViewProps {
  isDark: boolean;
  loading: boolean;
  data: DashboardFullData | null;
  aiInsights: AiInsightData[];
  hookSaturation: HookSaturationResult | null;
  cardBase: string;
  tx: string;
  txMuted: string;
  txFaint: string;
  cpl: number | null;
  hookRate: number | null;
  hookRateBenchmarks: any;
  chartData: any[];
  funnelData: any;
  periodLabel: string;
  periodDays: number;
  activeSegment?: string | null;
  clientFilter?: string | null;
  segmentPeriodStart?: string;
  segmentPeriodEnd?: string;
  network?: string | null;
  // Mesmo dado já usado na pizza "Distribuição por Campanha" da aba Análise de Dados —
  // reaproveitado aqui, nunca recalculado (fonte única, ver CampaignSpendPieChart.tsx).
  campaignSpendData?: CampaignSpendDatum[];
  /** Fase 2 (Farol de Milha) — slots de mercado/fadiga levam o usuário pra Inteligência
   *  Profunda (Camada 3), onde o mesmo sinal aparece com profundidade total. */
  onNavigateDeepDive?: () => void;
  /** Idem, pra itens do feed que apontam pra Análise de Dados (ex.: gargalo de funil). */
  onNavigateAnalytics?: () => void;
}

export function CommandCenterView({
  isDark,
  loading,
  data,
  aiInsights,
  hookSaturation,
  cardBase,
  tx,
  txMuted,
  txFaint,
  cpl,
  hookRate,
  hookRateBenchmarks,
  chartData,
  funnelData,
  periodLabel,
  periodDays,
  activeSegment,
  clientFilter,
  segmentPeriodStart,
  segmentPeriodEnd,
  network,
  campaignSpendData,
  onNavigateDeepDive,
  onNavigateAnalytics,
}: CommandCenterViewProps) {
  // Alterna entre métricas consolidadas (padrão) e os mesmos cards por campanha.
  // Precisa ficar ANTES do retorno antecipado de loading (regra dos hooks).
  const [expandedCampaigns, setExpandedCampaigns] = useState(false);
  // Camada 1 fica mínima por padrão (4 tiles) — o detalhe de 15 métricas só abre sob pedido.
  const [detailedKpisOpen, setDetailedKpisOpen] = useState(false);
  // Fase 7 (Camada 2) — oportunidades de mercado promovidas do Radar de Demanda, self-fetch
  // igual FarolPulso (mesmo endpoint, lista exaustiva em vez de só o melhor global).
  const [radarFeedItems, setRadarFeedItems] = useState<DashboardActionItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (clientFilter && clientFilter !== 'segment') params.set('clientId', clientFilter);
    if (activeSegment) params.set('segmentId', activeSegment);
    const token = typeof window !== 'undefined' ? (localStorage.getItem('admin-auth-token') ?? '') : '';
    fetch(`/api/admin/campanhas/dashboard/demand-radar?${params}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then((data: any) => {
        if (cancelled || !data?.segments) return;
        const items: DashboardActionItem[] = [];
        for (const seg of data.segments) {
          for (const a of seg.angles || []) {
            const item = fromRadarAngle(seg.segmentName, a);
            if (item) items.push(item);
          }
        }
        setRadarFeedItems(items);
      })
      .catch(() => setRadarFeedItems([]));
    return () => { cancelled = true; };
  }, [clientFilter, activeSegment]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
        {[...Array(4)].map((_, i) => (
          <div key={i} className={cn('rounded-2xl h-32', isDark ? 'bg-white/[0.03]' : 'bg-slate-100')} />
        ))}
      </div>
    );
  }

  if (!data) return null;

  const t = data.currentPeriod.totals;
  const d = data.deltas;
  const activeCampaigns = (data.campaigns || []).filter(c => c.status === 'ACTIVE').length;

  // CORREÇÃO — "Onde está o Dinheiro?" lia c.spend/c.leads direto do objeto Campaign, campos que
  // nunca existiram nesse model (spend/leads vivem em Insight/Lead, agregados à parte) — sempre
  // renderizava R$ 0,00 / 0 leads pra qualquer campanha, em qualquer filtro. Gasto real agregado
  // a partir de currentPeriod.insights (mesma fonte do gráfico "Evolução"); leads reais de
  // leadsByCampaign (Lead table, mesmo padrão já usado por leadsByNetwork).
  const spendByCampaign = (data.currentPeriod.insights || []).reduce((acc: Record<string, number>, ins: any) => {
    acc[ins.campaignId] = (acc[ins.campaignId] || 0) + (ins.spend || 0);
    return acc;
  }, {});
  const leadsByCampaign = data.leadsByCampaign || {};

  // Série diária de UMA campanha (mesma base do gráfico consolidado, filtrada pela campanha).
  const dailySeriesFor = (campaignId: string) =>
    campaignDailySeries(data.currentPeriod.insights || [], campaignId);

  // Health Score — Hook Rate (vídeo) + tendência REAL de CPL, calculada em cima da MESMA série
  // que o gráfico "Evolução das Campanhas" já mostra (chartData: spend + conversions por
  // dia) — antes usava a contagem de Lead da tabela separada, uma fonte DIFERENTE da que o
  // gráfico plota, o que já é uma inconsistência à parte.
  //
  // Dois sinais complementares, porque cada um pega um tipo de problema diferente:
  //   1. Tendência de METADE do período (mesmo padrão de calculateTrend() em aiInsights.ts) —
  //      pega uma piora sustentada ao longo do mês inteiro.
  //   2. Janela CURTA recente vs. a janela imediatamente anterior — pega uma virada abrupta
  //      nos últimos dias que uma média de metade do período dilui (poucos dias ruins não
  //      movem muito uma média de 15 dias).
  // Antes, a única regra era "d.leads < 0 ? -10 : nada" — um delta médio do período inteiro
  // que escondia justamente a virada nos últimos dias, que é o problema mais urgente.
  // Índice de Saúde — mesma regra para o consolidado e para cada campanha (ver computeHealth).
  // Índice de Saúde (score/tone/reasons) mudou pra Camada 3 (AnalyticsView.tsx) — aqui só
  // precisamos de hasScopeData, pro estado vazio do Feed de Decisão.
  const { hasScopeData } = computeHealth(chartData, aiInsights, (data.campaigns || []).length);

  // Fase 3 (Camada 2) — feed único de Decisão: os mesmos aiInsights de sempre + achados já
  // computados em outras lentes (Criativos/Análise de Dados) que nunca apareciam aqui.
  const feedItems: DashboardActionItem[] = sortActionItems([
    ...aiInsights.map(fromAiInsight),
    ...[fromHookSaturation(hookSaturation)].filter((x): x is DashboardActionItem => x !== null),
    ...[fromFunnelBottleneck(funnelData?.bottleneck)].filter((x): x is DashboardActionItem => x !== null),
    ...radarFeedItems,
  ]);

  // Indicadores de interesse vindos da própria Meta (conversas iniciadas no WhatsApp e cliques no
  // link). Não dependem do CRM nem da nossa captura. Usa conversas quando existirem no período;
  // senão, cliques no link. O nome do card sempre diz qual sinal está sendo usado.
  const metaConvs = data.metaSignals?.conversationsStarted ?? 0;
  const metaLinkClicks = data.metaSignals?.linkClicks ?? 0;
  const useConversations = metaConvs > 0;
  const signalCount = useConversations ? metaConvs : metaLinkClicks;
  const signalSpend = data.currentPeriod.totals.spend || 0;
  const signalCost = signalCount > 0 ? signalSpend / signalCount : null;
  const signalKpi = {
    label: useConversations ? 'Conversas Iniciadas' : 'Cliques no Link',
    costLabel: useConversations ? 'Custo por Conversa Iniciada' : 'Custo por Clique no Link',
    count: signalCount,
    cost: signalCost,
    tooltip: useConversations
      ? 'Conversas iniciadas no WhatsApp reportadas pela Meta. Não depende do CRM.'
      : 'Cliques no link reportados pela Meta. Usado porque não há conversas iniciadas no período.',
  };

  // Tendência de sinais: secundária — fica na faixa de detalhes, não no topo. Mesmo sinal do card
  // de cima: conversas iniciadas (Meta) quando existem; senão, leads.
  const tendenciaDelta = useConversations ? d?.conversationsStarted : d?.leads;
  const tendenciaSemBase = !data.currentPeriod.totals || (signalCount === 0 && !(tendenciaDelta && tendenciaDelta !== 0));
  const tendenciaValor = tendenciaDelta == null || tendenciaSemBase ? '—' : `${tendenciaDelta > 0 ? '↑' : tendenciaDelta < 0 ? '↓' : '→'} ${Math.abs(tendenciaDelta).toFixed(0)}%`;
  const trendCard = (
    <KpiCard isDark={isDark} label="Tendência de Sinais" helpTerm="Tendência de Sinais" value={tendenciaValor}
      color={tendenciaDelta != null && tendenciaDelta > 0 ? 'text-emerald-500' : tendenciaDelta != null && tendenciaDelta < 0 ? 'text-red-500' : (isDark ? 'text-slate-300' : 'text-slate-700')}
      tooltip={`Variação de ${useConversations ? 'conversas iniciadas' : 'sinais de interesse'} vs. o período anterior.`} />
  );

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">

      {/* ── CAMADA 1 — Pulso: 4 KPIs retrovisores, sempre visíveis (decisão #1 do plano,
          docs/PLANO_DASHBOARD_3_CAMADAS.md). O detalhe completo (15 métricas + por campanha)
          vira um disclosure logo abaixo — 1 clique de distância, nunca escondido de vez. ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard isDark={isDark} label={signalKpi.label} helpTerm={signalKpi.label} value={formatNumber(signalKpi.count)} color={isDark ? 'text-indigo-400' : 'text-indigo-600'}
          tooltip={signalKpi.tooltip} />
        <KpiCard isDark={isDark} label={signalKpi.costLabel} helpTerm={signalKpi.costLabel} value={signalKpi.cost !== null ? formatCurrencyCompact(signalKpi.cost) : '—'} fullValue={signalKpi.cost !== null ? formatCurrency(signalKpi.cost) : '—'} color={isDark ? 'text-teal-400' : 'text-teal-600'} tooltip={signalKpi.tooltip} />
        <KpiCard isDark={isDark} label="Gasto Total" helpTerm="Gasto" value={formatCurrencyCompact(data.currentPeriod.totals.spend || 0)} fullValue={formatCurrency(data.currentPeriod.totals.spend || 0)} delta={d?.spend} invertDelta color={isDark ? 'text-slate-100' : 'text-slate-900'} />
        <KpiCard isDark={isDark} label="Campanhas Ativas" helpTerm="Campanhas Ativas" value={String(activeCampaigns)} color={isDark ? 'text-emerald-400' : 'text-emerald-600'} />
      </div>

      {/* ── Farol de Milha (Fase 2, Camada 1) — até 3 sinais leading, 1 por domínio ── */}
      <FarolPulso
        isDark={isDark}
        clientId={clientFilter}
        segmentId={activeSegment}
        network={network}
        aiInsights={aiInsights}
        cardBase={cardBase}
        tx={tx}
        txMuted={txMuted}
        onNavigateDeepDive={onNavigateDeepDive ?? (() => {})}
      />

      {/* ── Detalhe completo (antigo header macro) — fora da Camada 1 por padrão, ainda
          disponível com 1 clique, sem sair da tela. ── */}
      <div>
        <button
          type="button"
          onClick={() => setDetailedKpisOpen(v => !v)}
          className={cn('text-[11px] font-black uppercase tracking-widest underline-offset-4 hover:underline', isDark ? 'text-gold-premium' : 'text-amber-700')}
        >
          {detailedKpisOpen ? 'Ocultar métricas detalhadas ↑' : 'Ver métricas detalhadas ↓'}
        </button>
      </div>

      {detailedKpisOpen && (
      <div className="space-y-4">
      {/* Cabeçalho de consolidação: só aparece com mais de uma campanha no escopo. */}
      {(() => {
        const campaignsList = data.campaigns || [];
        if (campaignsList.length <= 1) return null;
        return (
          <div className="flex items-center gap-4 -mb-2">
            <p className={cn('text-[11px] font-black uppercase tracking-widest', txMuted)}>
              {expandedCampaigns
                ? `Métricas por campanha (${campaignsList.length})`
                : `Métricas consolidadas de ${campaignsList.length} campanhas`}
            </p>
            <button
              type="button"
              onClick={() => setExpandedCampaigns(v => !v)}
              className={cn('text-[11px] font-black uppercase tracking-widest underline-offset-4 hover:underline', isDark ? 'text-gold-premium' : 'text-amber-700')}
            >
              {expandedCampaigns ? 'Recolher' : 'Expandir por campanha'}
            </button>
          </div>
        );
      })()}

      {expandedCampaigns && (data.campaigns || []).length > 1 ? (
        <div className="space-y-6">
          {(data.campaigns || []).map((c: any) => {
            const m = aggregateMetrics(data.currentPeriod.insights || [], data.leadsByCampaign || {}, new Set([c.id]), data.videoHookByCampaign);
            const h = computeHealth(dailySeriesFor(c.id), aiInsights.filter(i => i.campaignId === c.id), 1);
            return (
              <div key={c.id} className={cn('p-4 rounded-2xl border', cardBase, isDark ? 'border-white/10' : 'border-slate-200')}>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <p className={cn('text-sm font-black truncate', tx)}>{c.name}</p>
                  <span className={cn('text-[11px] font-black uppercase tracking-wider shrink-0',
                    h.healthTone === 'good' ? 'text-emerald-500' : h.healthTone === 'warning' ? 'text-amber-500' : h.healthTone === 'critical' ? 'text-red-500' : txMuted)}>
                    {h.healthTone === 'no_data' ? 'Saúde: sem dados' : `Saúde ${h.healthScore}`}
                  </span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 2xl:[grid-template-columns:repeat(17,minmax(0,1fr))] gap-2 2xl:gap-1.5">
                  {(() => {
                    const sig = data.metaSignalsByCampaign?.[c.id] ?? { linkClicks: 0, conversationsStarted: 0 };
                    const sigCpl = sig.conversationsStarted > 0 ? m.spend / sig.conversationsStarted : null;
                    // Leads/CPL (do CRM) só fazem sentido pra campanha de fundo de funil (BOF) —
                    // campanha de Engajamento/Reconhecimento (MOF/TOF) nunca gera lead identificado
                    // no CRM por desenho, então sempre mostraria "0"/"—" morto. O resultado REAL
                    // dessas etapas já está nos cards "Custo/conversa"/"Conversas iniciadas (Meta)"
                    // logo depois — então aqui só se esconde o par que nunca teria dado, não se
                    // inventa um substituto novo.
                    const stage = (c.funnelStage ?? 'TOF') as 'TOF' | 'MOF' | 'BOF';
                    return (
                      <>
                        <KpiCard isDark={isDark} label="Gasto" helpTerm="Gasto" value={formatCurrencyCompact(m.spend)} fullValue={formatCurrency(m.spend)} color={isDark ? 'text-slate-100' : 'text-slate-900'} />
                        <KpiCard isDark={isDark} label="Dias Rodando" helpTerm="Dias Rodando" value={c.daysRunning != null ? `${c.daysRunning}d` : '—'} color={isDark ? 'text-slate-300' : 'text-slate-700'} tooltip="Dias corridos desde a 1ª atividade real da campanha — vida inteira, independente do período filtrado acima." />
                        <KpiCard isDark={isDark} label="Custo Médio/Dia" helpTerm="Custo Médio/Dia" value={c.avgDailySpend != null ? formatCurrencyCompact(c.avgDailySpend) : '—'} fullValue={c.avgDailySpend != null ? formatCurrency(c.avgDailySpend) : '—'} color={isDark ? 'text-slate-300' : 'text-slate-700'} tooltip="Gasto total da campanha (desde o início) ÷ Dias Rodando — ritmo médio de vida inteira, não do período filtrado." />
                        {stage === 'BOF' && (
                          <>
                            {(() => {
                              const sigC = data.metaSignalsByCampaign?.[c.id] ?? { linkClicks: 0, conversationsStarted: 0 };
                              const useConvC = sigC.conversationsStarted > 0;
                              const countC = useConvC ? sigC.conversationsStarted : sigC.linkClicks;
                              const costC = countC > 0 ? (m.spend || 0) / countC : null;
                              return (
                                <>
                                  <KpiCard isDark={isDark} label={useConvC ? 'Conversas Iniciadas' : 'Cliques no Link'} helpTerm={useConvC ? 'Conversas Iniciadas' : 'Cliques no Link'} value={formatNumber(countC)} color={isDark ? 'text-indigo-400' : 'text-indigo-600'} />
                                  <KpiCard isDark={isDark} label={useConvC ? 'Custo por Conversa Iniciada' : 'Custo por Clique no Link'} helpTerm={useConvC ? 'Custo por Conversa Iniciada' : 'Custo por Clique no Link'} value={costC !== null ? formatCurrencyCompact(costC) : '—'} fullValue={costC !== null ? formatCurrency(costC) : '—'} color={isDark ? 'text-teal-400' : 'text-teal-600'} />
                                </>
                              );
                            })()}
                          </>
                        )}
                        <KpiCard isDark={isDark} label="Custo/conversa" value={sigCpl !== null ? formatCurrencyCompact(sigCpl) : '—'} fullValue={sigCpl !== null ? formatCurrency(sigCpl) : '—'} color={isDark ? 'text-teal-400' : 'text-teal-600'} tooltip="Custo por conversa WhatsApp: gasto ÷ conversas iniciadas (sinal reportado pela Meta). Não é o custo por lead do CRM." />
                        <KpiCard isDark={isDark} label="Impressões" helpTerm="Impressões" value={formatNumber(m.impressions)} color={isDark ? 'text-blue-400' : 'text-blue-600'} />
                        <KpiCard isDark={isDark} label="Alcance" helpTerm="Alcance" value={formatNumber(m.reach)} color={isDark ? 'text-cyan-400' : 'text-cyan-600'} />
                        <KpiCard isDark={isDark} label="Cliques" helpTerm="Cliques" value={formatNumber(m.clicks)} color={isDark ? 'text-emerald-400' : 'text-emerald-600'} />
                        <KpiCard isDark={isDark} label="CPC" helpTerm="CPC" value={formatCurrencyCompact(m.cpc)} fullValue={formatCurrency(m.cpc)} color={isDark ? 'text-orange-400' : 'text-orange-600'} />
                        <KpiCard isDark={isDark} label="CPM" helpTerm="CPM" value={formatCurrencyCompact(m.cpm)} fullValue={formatCurrency(m.cpm)} color={isDark ? 'text-violet-400' : 'text-violet-600'} />
                        <KpiCard isDark={isDark} label="Conversões" helpTerm="Conversões" value={formatNumber(m.conversions)} color={isDark ? 'text-pink-400' : 'text-pink-600'} />
                        <KpiCard isDark={isDark} label="Cliques no link (Meta)" value={formatNumber(sig.linkClicks)} color={isDark ? 'text-emerald-400' : 'text-emerald-600'} tooltip="Cliques no link reportados pela Meta" />
                        <KpiCard isDark={isDark} label="Conversas iniciadas (Meta)" value={formatNumber(sig.conversationsStarted)} color={isDark ? 'text-sky-400' : 'text-sky-600'} tooltip="Conversas iniciadas no WhatsApp reportadas pela Meta" />
                        <KpiCard isDark={isDark} label="CTR" helpTerm="CTR" value={formatPercent(m.ctr)} color={isDark ? 'text-amber-400' : 'text-amber-600'} />
                        {m.hookRate !== null && (
                          <KpiCard isDark={isDark} label="Hook Rate" value={formatPercent(m.hookRate)} color={isDark ? 'text-amber-400' : 'text-amber-600'} />
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
      <div className="grid grid-cols-2 md:grid-cols-4 2xl:[grid-template-columns:repeat(15,minmax(0,1fr))] gap-2 2xl:gap-1.5">
        <KpiCard isDark={isDark} label="Campanhas Ativas" helpTerm="Campanhas Ativas" value={String(activeCampaigns)} color={isDark ? 'text-emerald-400' : 'text-emerald-600'} />
        <KpiCard isDark={isDark} label="Gasto Total" helpTerm="Gasto" value={formatCurrencyCompact(t.spend)} fullValue={formatCurrency(t.spend)} delta={d?.spend} color={isDark ? 'text-slate-100' : 'text-slate-900'} invertDelta
          breakdown={
            t.spendByNetwork && Object.keys(t.spendByNetwork).length > 1
              ? Object.entries(t.spendByNetwork).map(([net, val]) => ({ label: networkLabel(net), value: formatCurrencyCompact(val) }))
              : undefined
          }
        />
        <KpiCard isDark={isDark} label={signalKpi.label} helpTerm={signalKpi.label} value={formatNumber(signalKpi.count)} color={isDark ? 'text-indigo-400' : 'text-indigo-600'} tooltip={signalKpi.tooltip} />
        <KpiCard isDark={isDark} label={signalKpi.costLabel} helpTerm={signalKpi.costLabel} value={signalKpi.cost !== null ? formatCurrencyCompact(signalKpi.cost) : '—'} fullValue={signalKpi.cost !== null ? formatCurrency(signalKpi.cost) : '—'} color={isDark ? 'text-teal-400' : 'text-teal-600'} tooltip={signalKpi.tooltip} />
        <KpiCard isDark={isDark} label="Impressões" helpTerm="Impressões" value={formatNumber(t.impressions || 0)} delta={d?.impressions} color={isDark ? 'text-blue-400' : 'text-blue-600'} />
        <KpiCard isDark={isDark} label="Alcance" helpTerm="Alcance" value={formatNumber(t.reach || 0)} delta={d?.reach} color={isDark ? 'text-cyan-400' : 'text-cyan-600'} />
        <KpiCard isDark={isDark} label="Cliques" helpTerm="Cliques" value={formatNumber(t.clicks || 0)} delta={d?.clicks} color={isDark ? 'text-emerald-400' : 'text-emerald-600'} />
        <KpiCard isDark={isDark} label="CPC" helpTerm="CPC" value={formatCurrencyCompact(t.cpc || 0)} fullValue={formatCurrency(t.cpc || 0)} delta={d?.cpc} color={isDark ? 'text-orange-400' : 'text-orange-600'} invertDelta />
        <KpiCard isDark={isDark} label="CPM" helpTerm="CPM" value={formatCurrencyCompact(t.cpm || 0)} fullValue={formatCurrency(t.cpm || 0)} delta={d?.cpm} color={isDark ? 'text-violet-400' : 'text-violet-600'} invertDelta />
        <KpiCard isDark={isDark} label="Conversões" helpTerm="Conversões" value={formatNumber(t.conversions || 0)} delta={d?.conversions} color={isDark ? 'text-pink-400' : 'text-pink-600'} />
        <KpiCard isDark={isDark} label="Cliques no link (Meta)" value={formatNumber(data.metaSignals?.linkClicks || 0)} color={isDark ? 'text-emerald-400' : 'text-emerald-600'} tooltip="Cliques no link reportados pela Meta" />
        <KpiCard isDark={isDark} label="Conversas iniciadas (Meta)" value={formatNumber(data.metaSignals?.conversationsStarted || 0)} color={isDark ? 'text-sky-400' : 'text-sky-600'} tooltip="Conversas iniciadas no WhatsApp reportadas pela Meta (7 dias)" />
        <KpiCard isDark={isDark} label="CTR" helpTerm="CTR" value={formatPercent(t.ctr || 0)} delta={d?.ctr} color={isDark ? 'text-amber-400' : 'text-amber-600'} />
        {trendCard}
        {hookRate !== null && (
          <HookRateKpiCard isDark={isDark} value={hookRate} color={isDark ? 'text-amber-400' : 'text-amber-600'} benchmarks={hookRateBenchmarks} />
        )}
      </div>
      )}
      </div>
      )}

      {/* Evolução das Campanhas + Índice de Saúde — movidos pra Camada 3 (Análise de Dados,
          AnalyticsView.tsx), por pedido explícito do usuário. */}

      {/* ── CAMADA 1 (continuação) — pedido explícito do usuário: Gastos por Campanha e
          Geolocalização continuam na Camada 1, não viram Camada 3. ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">

        {/* Top Campanhas por Investimento (Esquerda) */}
        <div
          className={cn('p-6 rounded-3xl border flex flex-col', cardBase, isDark ? 'border-[rgba(255,255,255,0.05)]' : 'border-slate-200')}
          style={{ minHeight: 600 }}
        >
          <div className="mb-4">
            <h3 className={cn('text-base font-black', tx)}>Onde está o Dinheiro?</h3>
            <p className={cn('text-xs', txMuted)}>Top 5 campanhas por investimento no período</p>
          </div>
          <div className="space-y-3">
            {[...(data.campaigns || [])]
              .sort((a, b) => (spendByCampaign[b.id] || 0) - (spendByCampaign[a.id] || 0))
              .slice(0, 5)
              .map((c: any, idx: number) => (
                <div key={c.id} className={cn('flex items-center justify-between p-3 rounded-2xl border', isDark ? 'bg-white/5 border-white/5' : 'bg-slate-50 border-slate-100')}>
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className={cn('w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold',
                      idx === 0 ? 'bg-amber-500/20 text-amber-500' :
                      idx === 1 ? 'bg-slate-400/20 text-slate-400' :
                      idx === 2 ? 'bg-amber-700/20 text-amber-700' :
                      'bg-slate-500/10 text-slate-500'
                    )}>
                      {idx + 1}
                    </div>
                    <div className="min-w-0">
                      <p className={cn('text-sm font-bold truncate', tx)}>{c.name}</p>
                      <p className={cn('text-[10px] uppercase tracking-wider', txMuted)}>{c.status}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={cn('text-sm font-black text-amber-500')}>{formatCurrency(spendByCampaign[c.id] || 0)}</p>
                    <p className={cn('text-[10px] mt-0.5', txMuted)}>{leadsByCampaign[c.id] || 0} leads</p>
                  </div>
                </div>
            ))}
            {(!data.campaigns || data.campaigns.length === 0) && (
              <div className="h-full flex items-center justify-center text-xs opacity-50">Nenhuma campanha no período.</div>
            )}
          </div>
          {campaignSpendData && campaignSpendData.length > 0 && (
            <div className={cn('mt-4 pt-4 border-t', isDark ? 'border-white/8' : 'border-slate-100')}>
              <h4 className={cn('text-xs font-black uppercase tracking-widest mb-2', txMuted)}>Distribuição por Campanha</h4>
              <CampaignSpendPieChart campaignSpendData={campaignSpendData} isDark={isDark} txMuted={txMuted} />
            </div>
          )}
        </div>

        {/* Mapa Neural (Direita) */}
        <div style={{ minHeight: 600 }} className="flex-1 flex">
          <CampaignMapWidget
            isDark={isDark}
            className="flex-1 h-full"
            clientId={clientFilter ?? null}
            segmentId={activeSegment ?? null}
            startDate={segmentPeriodStart}
            endDate={segmentPeriodEnd}
          />
        </div>

      </div>

      {/* ── CAMADA 2 — Decisão: feed único de ações, ordenado por materialidade (Fase 3,
          docs/PLANO_DASHBOARD_3_CAMADAS.md). Funil de Conversão saiu daqui (foi pra Camada 3,
          Análise de Dados) — o feed agora ocupa a largura inteira. ── */}
      <div id="feed-decisao" className={cn('p-6 rounded-3xl border flex flex-col', cardBase, isDark ? 'border-indigo-500/20' : 'border-slate-200')}>
          <div className="flex items-center gap-3 mb-6">
            <div className={cn('p-2 rounded-xl', isDark ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-50 text-indigo-600')}>
              <SparklesIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className={cn('text-base font-black', tx)}>Feed de Decisão</h3>
              <p className={cn('text-xs', txMuted)}>Achados prioritários de todas as lentes, recomendados pela IA</p>
            </div>
          </div>

          <div className="flex-1 space-y-3 max-h-[480px] overflow-y-auto pr-1">
            {feedItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full py-8 text-center">
                {hasScopeData ? (
                  <>
                    <CheckCircleIcon className="w-10 h-10 text-emerald-500 mb-2 opacity-50" />
                    <p className={cn('text-sm font-medium', tx)}>Tudo tranquilo por enquanto.</p>
                    <p className={cn('text-xs mt-1', txMuted)}>A IA não detectou gargalos urgentes nas últimas horas.</p>
                  </>
                ) : (
                  <>
                    <ExclamationTriangleIcon className={cn('w-10 h-10 mb-2 opacity-40', txFaint)} />
                    <p className={cn('text-sm font-medium', tx)}>Sem dados no período ou filtro selecionado.</p>
                    <p className={cn('text-xs mt-1', txMuted)}>Ajuste o período ou a rede pra ver alertas reais.</p>
                  </>
                )}
              </div>
            ) : (
              feedItems.map((item, idx) => (
                <div key={idx} className={cn('p-4 rounded-2xl flex gap-4 items-start',
                  isDark ? 'bg-white/5 border border-white/5' : 'bg-slate-50 border border-slate-100'
                )}>
                  <div className={cn('p-2 rounded-full shrink-0',
                    item.severity === 'critical' ? 'bg-red-500/10 text-red-500' :
                    item.severity === 'warning' ? 'bg-amber-500/10 text-amber-500' :
                    item.severity === 'info' ? (isDark ? 'bg-slate-500/10 text-slate-400' : 'bg-slate-500/10 text-slate-500') :
                    'bg-indigo-500/10 text-indigo-500'
                  )}>
                    {item.severity === 'critical' ? <ExclamationTriangleIcon className="w-5 h-5" />
                      : item.severity === 'info' ? <InformationCircleIcon className="w-5 h-5" />
                      : <BoltIcon className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    {item.campaignName && (
                      <p className={cn('text-[10px] font-black uppercase tracking-wider mb-0.5 truncate', txMuted)}>{item.campaignName}</p>
                    )}
                    <h4 className={cn('text-sm font-bold mb-1', tx)}>{item.title}</h4>
                    <p className={cn('text-xs leading-relaxed', txMuted)}>{item.description}</p>
                    {item.ctaLabel && (item.deepLinkHref || item.scrollToId || item.navigateAction) && (
                      item.deepLinkHref ? (
                        <a href={item.deepLinkHref} className={cn('inline-block mt-2 text-[11px] font-black uppercase tracking-wider', isDark ? 'text-gold-premium' : 'text-amber-700')}>
                          {item.ctaLabel} →
                        </a>
                      ) : item.navigateAction === 'deep-dive' ? (
                        <button
                          type="button"
                          onClick={() => onNavigateDeepDive?.()}
                          className={cn('mt-2 text-[11px] font-black uppercase tracking-wider', isDark ? 'text-gold-premium' : 'text-amber-700')}
                        >
                          {item.ctaLabel} →
                        </button>
                      ) : item.navigateAction === 'analytics' ? (
                        <button
                          type="button"
                          onClick={() => onNavigateAnalytics?.()}
                          className={cn('mt-2 text-[11px] font-black uppercase tracking-wider', isDark ? 'text-gold-premium' : 'text-amber-700')}
                        >
                          {item.ctaLabel} →
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => document.getElementById(item.scrollToId!)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                          className={cn('mt-2 text-[11px] font-black uppercase tracking-wider', isDark ? 'text-gold-premium' : 'text-amber-700')}
                        >
                          {item.ctaLabel} →
                        </button>
                      )
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
      </div>

      {/* Funil de Receita (Visão 4) e Oportunidade de Realocação — movidos pra Camada 3
          (Análise de Dados, AnalyticsView.tsx), por pedido explícito do usuário. */}

    </div>
  );
}
