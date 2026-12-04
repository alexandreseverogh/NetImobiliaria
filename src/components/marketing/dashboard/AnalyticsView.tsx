import React, { useState } from 'react';
import { ConsolidatedHeader } from '@/components/marketing/dashboard/ConsolidatedHeader';
import { campaignCplSeries, aggregateDailySeries, aggregateMetrics } from '@/components/marketing/dashboard/consolidatedMetrics';
import { computeHealth } from '@/components/marketing/dashboard/campaignHealth';
import { motion, AnimatePresence } from 'framer-motion';
import { HeartIcon, ChevronDownIcon, SparklesIcon } from '@heroicons/react/24/outline';
import { MultiMetricChart } from '@/components/marketing/charts/MultiMetricChart';
import { ClassicFunnelChart } from '@/components/marketing/charts/ClassicFunnelChart';
import { RevenueAttributionWidget } from '@/components/marketing/dashboard/RevenueAttributionWidget';
import { ReallocationOpportunityWidget } from '@/components/marketing/dashboard/ReallocationOpportunityWidget';
import { StageFunnelWidget, StageCard } from '@/components/marketing/StageFunnelWidget';
import { FunilQualificacaoWidget } from '@/components/marketing/dashboard/FunilQualificacaoWidget';
import { FunnelChart } from '@/components/marketing/charts/FunnelChart';
import { PeriodBadge } from './PeriodBadge';
import { KpiCard, HookRateKpiCard } from '@/components/marketing/dashboard/KpiCard';
import { formatCurrency, formatCurrencyCompact, formatNumber, formatPercent, cn, utcDateLabel } from '@/lib/marketing-utils';

import type { DashboardFullData, FunnelData7, FunnelStage, AiInsightData } from '@/lib/marketing-api';

interface AnalyticsViewProps {
  isDark: boolean;
  data: DashboardFullData | null;
  funnelData7: FunnelData7 | null;
  cardBase: string;
  tx: string;
  txMuted: string;
  txFaint: string;
  periodLabel: string;
  periodBadgeLabel: string;
  predColors: string[];
  chartData: any[];
  cplData: any[];
  campaigns: any[];
  tooltipCss: any;
  cpl: number | null;
  hookRate: number | null;
  hookRateColor: string;
  hookRateBenchmarks: any;
  clientFilter?: string;
  loading: boolean;
  /** Fase 5 (Funil B) — self-fetch do FunilQualificacaoWidget. */
  periodDays?: number;
  network?: string | null;
  /** Evolução/Índice de Saúde (movidos de CommandCenterView pra cá, Camada 3) — mesma fonte
   *  já buscada uma vez pelo page.tsx, nunca uma 2ª chamada de rede. */
  aiInsights?: AiInsightData[];
}

/**
 * Sinal de interesse usado no gráfico "Custo por sinal de interesse". Conversas iniciadas (Meta)
 * quando existem no período; senão, cliques no link. Nunca depende do CRM.
 */
type InterestSignal = 'conversations' | 'linkClicks';
function signalForInsights(insights: any[]): InterestSignal {
  const conversations = insights.reduce((s, i) => s + Number(i.metaConversationsStarted || 0), 0);
  return conversations > 0 ? 'conversations' : 'linkClicks';
}

/**
 * Série diária de custo por sinal: gasto do dia ÷ sinal do dia. Dias sem sinal ficam sem valor
 * (null) em vez de zero, para não parecer custo baixo quando na verdade não houve sinal.
 */
function costPerSignalSeries(insights: any[], signal: InterestSignal) {
  const byDay = new Map<string, { spend: number; signals: number }>();
  for (const i of insights) {
    const day = String(i.date).slice(0, 10);
    const acc = byDay.get(day) ?? { spend: 0, signals: 0 };
    acc.spend += Number(i.spend || 0);
    acc.signals += Number(signal === 'conversations' ? (i.metaConversationsStarted || 0) : (i.metaLinkClicks || 0));
    byDay.set(day, acc);
  }
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, { spend, signals }]) => ({
      date,
      spend,
      signals,
      costPerSignal: signals > 0 ? spend / signals : null,
    }));
}

export function AnalyticsView({
  isDark,
  data,
  funnelData7,
  cardBase,
  tx,
  txMuted,
  txFaint,
  periodLabel,
  periodBadgeLabel,
  predColors,
  chartData,
  cplData,
  campaigns,
  tooltipCss,
  cpl,
  hookRate,
  hookRateColor,
  hookRateBenchmarks,
  clientFilter,
  loading,
  periodDays,
  network,
  aiInsights,
}: AnalyticsViewProps) {
  const [cplExpanded, setCplExpanded]             = useState(false);
  const [volumeExpanded, setVolumeExpanded]       = useState(false);
  const [efficiencyExpanded, setEfficiencyExpanded] = useState(false);
  const [linkClicksExpanded, setLinkClicksExpanded] = useState(false);
  const [stageExpanded, setStageExpanded]         = useState(false);
  const [evolutionExpanded, setEvolutionExpanded] = useState(false);
  const [healthExpanded, setHealthExpanded]       = useState(false);
  const [funnelExpanded, setFunnelExpanded]       = useState(false);
  // Pedido do usuário (densidade da aba "Análise de Dados"): Evolução + Saúde ficam sempre
  // visíveis (resumo de glance da aba); o resto — Funil de Conversão, Visão 4/Realocação e o
  // Retrovisor inteiro (Volume/Eficiência/CPL/Engajamento/Funil por Estágio/Qualificação) —
  // fica num único accordion colapsado por padrão, com botão de destaque pra abrir.
  const [deepAnalysisOpen, setDeepAnalysisOpen]   = useState(false);

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 animate-pulse">
        {[...Array(4)].map((_, i) => (
          <div key={i} className={cn('rounded-2xl border h-80',
            isDark ? 'bg-[rgba(255,255,255,0.03)] border-[rgba(255,255,255,0.05)]' : 'bg-white border-slate-100')} />
        ))}
      </div>
    );
  }

  if (!data) return null;

  const t = data.currentPeriod.totals;
  const d = data.deltas;

  // Mesma disciplina do CPL Timeline: série diária agregada por data (nunca 1 ponto por
  // linha de Insight — Insight é 1 linha por campanha por dia) — consolidada quando
  // `campaignId` é omitido, de 1 campanha só quando informado.
  const toChartSeries = (campaignId?: string) =>
    aggregateDailySeries(data.currentPeriod.insights || [], campaignId).map(r => ({
      date: utcDateLabel(r.date),
      spend: r.spend, clicks: r.clicks, impressions: r.impressions, conversions: r.conversions,
      ctr: r.ctr, cpc: r.cpc,
      metaLinkClicks: r.metaLinkClicks, metaConversationsStarted: r.metaConversationsStarted,
    }));

  // Ícone/rótulo reais de cada estágio (vem do mesmo /dashboard/funnel que já alimenta o
  // StageFunnelWidget consolidado) — nunca um mapa hardcoded aqui, que poderia divergir do
  // que o Master curou pro segmento.
  const stageMetaByCode = new Map(
    (funnelData7?.stages ?? []).map(s => [s.code, { label: s.label, icon: s.icon }]),
  );

  // Índice de Saúde — movido de CommandCenterView.tsx (Camada 1) pra cá (Camada 3), pedido
  // explícito do usuário. Mesma função pura, mesmo dado (chartData/aiInsights) já em escopo.
  const { healthScore, healthTone, healthReasons } = computeHealth(chartData, aiInsights ?? [], campaigns.length);

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">

      {/* ── Evolução das Campanhas + Índice de Saúde (ex-Camada 1, movido pra cá) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={cn('lg:col-span-2 p-6 rounded-3xl border flex flex-col', cardBase, isDark ? 'border-[rgba(255,255,255,0.05)]' : 'border-slate-200')}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className={cn('text-base font-black', tx)}>Evolução das Campanhas</h3>
              <p className={cn('text-xs', txMuted)}>{periodLabel}</p>
            </div>
          </div>
          <ConsolidatedHeader count={campaigns.length} expanded={evolutionExpanded} onToggle={() => setEvolutionExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Evolução consolidada" />
          {evolutionExpanded && campaigns.length > 1 ? (
            <div className="space-y-6">
              {campaigns.map((c: any) => (
                <div key={c.id}>
                  <p className={cn('text-sm font-black mb-2 truncate', tx)}>{c.name}</p>
                  <div className="h-[220px]">
                    <MultiMetricChart
                      data={toChartSeries(c.id)}
                      xKey="date"
                      height={220}
                      yLeftLabel="Gasto em R$"
                      yRightLabel="Leads"
                      metrics={[
                        { key: 'spend', label: 'Gasto', color: isDark ? '#6366f1' : '#4f46e5', type: 'area', yAxisId: 'left', formatter: (v: number) => formatCurrency(v) },
                        { key: 'conversions', label: 'Leads', color: isDark ? '#34d399' : '#10b981', type: 'line', yAxisId: 'right' },
                      ]}
                      isDark={isDark}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
          <div className="flex-1 min-h-[250px]">
            <MultiMetricChart
              data={chartData}
              xKey="date"
              height={250}
              yLeftLabel="Gasto em R$"
              yRightLabel="Quantidade"
              metrics={[
                { key: 'spend', label: 'Gasto', color: isDark ? '#6366f1' : '#4f46e5', type: 'area', yAxisId: 'left', formatter: (v: number) => formatCurrency(v) },
                { key: 'conversions', label: 'Leads', color: isDark ? '#34d399' : '#10b981', type: 'line', yAxisId: 'right' },
                { key: 'metaLinkClicks', label: 'Cliques WhatsApp (Meta)', color: isDark ? '#22d3ee' : '#0891b2', type: 'line', yAxisId: 'right' },
                { key: 'metaConversationsStarted', label: 'Conversas iniciadas (Meta)', color: isDark ? '#f472b6' : '#db2777', type: 'line', yAxisId: 'right' }
              ]}
              isDark={isDark}
            />
          </div>
          )}
        </div>

        <div className={cn('p-6 rounded-3xl border flex flex-col items-center text-center', cardBase,
          healthTone === 'good' ? (isDark ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-emerald-200 bg-emerald-50/50') :
          healthTone === 'warning' ? (isDark ? 'border-amber-500/20 bg-amber-500/5' : 'border-amber-200 bg-amber-50/50') :
          healthTone === 'no_data' ? (isDark ? 'border-white/10 bg-white/[0.02]' : 'border-slate-200 bg-slate-50/50') :
          (isDark ? 'border-red-500/20 bg-red-500/5' : 'border-red-200 bg-red-50/50')
        )}>
          <div className="flex items-center gap-2 mb-2">
            <HeartIcon className={cn('w-5 h-5',
              healthTone === 'good' ? 'text-emerald-500' :
              healthTone === 'warning' ? 'text-amber-500' :
              healthTone === 'no_data' ? (isDark ? 'text-slate-500' : 'text-slate-400') : 'text-red-500'
            )} />
            <h3 className={cn('text-sm font-black uppercase tracking-widest', tx)}>Índice de Saúde</h3>
          </div>
          <div className="relative flex items-center justify-center mt-4 mb-2">
            <svg className="w-32 h-32 transform -rotate-90">
              <circle cx="64" cy="64" r="56" fill="transparent" stroke={isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'} strokeWidth="12" />
              {healthTone !== 'no_data' && (
                <circle cx="64" cy="64" r="56" fill="transparent"
                  stroke={healthTone === 'good' ? '#10b981' : healthTone === 'warning' ? '#f59e0b' : '#ef4444'}
                  strokeWidth="12"
                  strokeDasharray={351.8}
                  strokeDashoffset={351.8 - (351.8 * healthScore) / 100}
                  strokeLinecap="round"
                  className="transition-all duration-1000 ease-out" />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className={cn('text-3xl font-black', healthTone === 'no_data' ? txFaint : tx)}>
                {healthTone === 'no_data' ? '—' : healthScore}
              </span>
            </div>
          </div>
          <p className={cn('text-xs mt-2 text-center px-2', txMuted)}>
            {healthTone === 'no_data'
              ? 'Sem dados suficientes no período ou filtro selecionado para avaliar a saúde.'
              : healthTone === 'good'
              ? 'Ecossistema saudável e performando bem.'
              : healthTone === 'warning'
              ? 'Algumas métricas requerem sua atenção.'
              : 'Problemas críticos detectados no ecossistema.'}
          </p>
          {healthReasons.length > 0 && (
            <p className={cn('text-xs mt-2 px-2 text-center w-full', txMuted)}>
              {healthReasons.length} {healthReasons.length === 1 ? 'ponto de atenção' : 'pontos de atenção'} — ver no Feed de Decisão ↑
            </p>
          )}
          {campaigns.length > 1 && (
            <div className="w-full mt-3">
              <ConsolidatedHeader
                count={campaigns.length}
                expanded={healthExpanded}
                onToggle={() => setHealthExpanded(v => !v)}
                isDark={isDark}
                txMuted={txMuted}
                label="Saúde por campanha"
              />
              {healthExpanded && (
                <div className="space-y-3">
                  {campaigns.map((c: any) => {
                    const hc = computeHealth(aggregateDailySeries(data.currentPeriod.insights || [], c.id), (aiInsights ?? []).filter(i => i.campaignId === c.id), 1);
                    return (
                      <div key={c.id} className={cn('p-3 rounded-xl border', isDark ? 'border-white/10 bg-white/[0.02]' : 'border-slate-200 bg-slate-50/50')}>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <p className={cn('text-xs font-bold truncate', tx)}>{c.name}</p>
                          <span className={cn('text-[10px] font-black uppercase tracking-wider shrink-0',
                            hc.healthTone === 'good' ? 'text-emerald-500' : hc.healthTone === 'warning' ? 'text-amber-500' : hc.healthTone === 'critical' ? 'text-red-500' : txMuted)}>
                            {hc.healthTone === 'no_data' ? 'Sem dados' : `Saúde ${hc.healthScore}`}
                          </span>
                        </div>
                        {hc.healthReasons.length > 0 ? (
                          <p className={cn('text-[11px]', txMuted)}>
                            {hc.healthReasons.length} {hc.healthReasons.length === 1 ? 'ponto de atenção' : 'pontos de atenção'} — ver no Feed de Decisão ↑
                          </p>
                        ) : (
                          <p className={cn('text-[11px]', txMuted)}>Sem pontos de atenção registrados.</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Botão de destaque — abre o accordion com o resto da aba (Funil, Visão 4/Realocação,
          Retrovisor inteiro). Evolução + Saúde acima já cobrem o resumo de glance; o resto
          é aprofundamento, não precisa estar sempre visível. */}
      <button
        type="button"
        onClick={() => setDeepAnalysisOpen(v => !v)}
        className={cn(
          'w-full flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl text-xs font-black uppercase tracking-widest border transition-all',
          isDark
            ? 'bg-gold-premium/10 border-gold-premium/40 text-gold-premium hover:bg-gold-premium hover:text-navy-dark'
            : 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-gold-premium hover:text-navy-dark hover:border-gold-premium'
        )}
      >
        <SparklesIcon className="w-4 h-4" />
        {deepAnalysisOpen ? 'Ocultar análise detalhada' : 'Ver análise detalhada — Funil, Receita, Retrovisor e mais'}
        <ChevronDownIcon className={cn('w-4 h-4 transition-transform', deepAnalysisOpen && 'rotate-180')} />
      </button>

      <AnimatePresence initial={false}>
        {deepAnalysisOpen && (
          <motion.div
            key="deep-analysis"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25 }}
            className="space-y-8 overflow-hidden"
          >

      {/* ── Funil de Conversão (ex-Camada 1, movido pra cá) ── */}
      <div id="funil-conversao" className={cn('p-6 rounded-3xl border flex flex-col', cardBase, isDark ? 'border-[rgba(255,255,255,0.05)]' : 'border-slate-200')}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className={cn('text-base font-black', tx)}>Funil de Conversão</h3>
            <p className={cn('text-xs', txMuted)}>Identificação rápida de gargalos</p>
          </div>
        </div>
        <div className="flex-1 mt-4">
          <ConsolidatedHeader count={campaigns.length} expanded={funnelExpanded} onToggle={() => setFunnelExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Funil consolidado" />
          {funnelExpanded && campaigns.length > 1 ? (
            <div className="space-y-6">
              {campaigns.map((c: any) => {
                const m = aggregateMetrics(data.currentPeriod.insights || [], data.leadsByCampaign || {}, new Set([c.id]), data.videoHookByCampaign);
                return (
                  <div key={c.id}>
                    <p className={cn('text-sm font-black mb-2 truncate', tx)}>{c.name}</p>
                    <ClassicFunnelChart
                      funnelData={{
                        impressions: m.impressions, clicks: m.clicks, leads: m.leads, conversions: m.conversions,
                        dealsWon: data.dealsByCampaignId?.[c.id] ?? 0,
                        crmAvailable: data.crmAvailable ?? false,
                      }}
                      leadCount={m.leads}
                      isDark={isDark}
                    />
                  </div>
                );
              })}
            </div>
          ) : funnelData7?.totals ? (
            <ClassicFunnelChart funnelData={funnelData7.totals} leadCount={data.currentPeriod.leadCount || 0} isDark={isDark} />
          ) : (
            <div className="flex items-center justify-center h-full opacity-50 text-xs">Sem dados de funil no período.</div>
          )}
        </div>
      </div>

      {/* ── Visão 4 — Funil de Receita (CPA/ROAS real, exige CRM) + Realocação cross-rede
          (ex-Camada 1, movidos pra cá) ── */}
      <RevenueAttributionWidget
        isDark={isDark}
        clientId={clientFilter ?? null}
        periodDays={periodDays ?? 30}
        network={network ?? null}
        cardBase={cardBase}
        tx={tx}
        txMuted={txMuted}
        txFaint={txFaint}
      />
      <ReallocationOpportunityWidget
        isDark={isDark}
        clientId={clientFilter ?? null}
        cardBase={cardBase}
        tx={tx}
        txMuted={txMuted}
        txFaint={txFaint}
      />

      {/* ── Retrovisor (Performance Histórica) ── */}
      <div className={cn(
        'rounded-3xl p-6 border',
        isDark
          ? 'border-[rgba(251,191,36,0.13)] shadow-[0_0_60px_rgba(251,191,36,0.03),inset_0_1px_0_rgba(251,191,36,0.06)] bg-[rgba(13,11,8,0.55)] backdrop-blur-sm'
          : 'border-amber-200/50 bg-gradient-to-br from-amber-50/50 to-white shadow-[0_4px_24px_rgba(245,158,11,0.05)]'
      )}>
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 flex items-center justify-center text-3xl opacity-90">📊</div>
            <div>
              <p className={cn('text-[9px] font-black uppercase tracking-[0.35em] mb-0.5', isDark ? 'text-amber-700' : 'text-amber-500')}>
                Retrovisor
              </p>
              <h2 className={cn('text-base font-black leading-tight', isDark ? 'text-slate-300' : 'text-slate-800')}>
                Performance Histórica
              </h2>
              <p className={cn('text-[11px] mt-0.5', isDark ? 'text-slate-600' : 'text-slate-400')}>
                Dados reais do período selecionado
              </p>
            </div>
          </div>
          <PeriodBadge label={periodBadgeLabel} isDark={isDark} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Volume */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className={cn('rounded-2xl p-6', cardBase)}>
            <h3 className={cn('text-sm font-black mb-2', tx)}>Volume — Gasto × Cliques</h3>
            <ConsolidatedHeader count={campaigns.length} expanded={volumeExpanded} onToggle={() => setVolumeExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Volume consolidado" />
            {volumeExpanded && campaigns.length > 1 ? (
              <div className="space-y-6">
                {campaigns.map((c: any) => (
                  <div key={c.id}>
                    <p className={cn('text-sm font-black mb-2 truncate', tx)}>{c.name}</p>
                    <MultiMetricChart isDark={isDark} data={toChartSeries(c.id)}
                      yLeftLabel="Gasto (R$)" yRightLabel="Cliques"
                      metrics={[
                        { key: 'spend',  label: 'Gasto (R$)', color: predColors[0], type: 'area' },
                        { key: 'clicks', label: 'Cliques',    color: predColors[1], type: 'line', yAxisId: 'right' },
                      ]} />
                  </div>
                ))}
              </div>
            ) : (
              <MultiMetricChart isDark={isDark} data={chartData}
                yLeftLabel="Gasto (R$)" yRightLabel="Cliques"
                metrics={[
                  { key: 'spend',  label: 'Gasto (R$)', color: predColors[0], type: 'area' },
                  { key: 'clicks', label: 'Cliques',    color: predColors[1], type: 'line', yAxisId: 'right' },
                ]} />
            )}
          </motion.div>

          {/* Eficiência */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className={cn('rounded-2xl p-6', cardBase)}>
            <h3 className={cn('text-sm font-black mb-2', tx)}>Eficiência — CTR % × CPC (R$)</h3>
            <ConsolidatedHeader count={campaigns.length} expanded={efficiencyExpanded} onToggle={() => setEfficiencyExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Eficiência consolidada" />
            {efficiencyExpanded && campaigns.length > 1 ? (
              <div className="space-y-6">
                {campaigns.map((c: any) => (
                  <div key={c.id}>
                    <p className={cn('text-sm font-black mb-2 truncate', tx)}>{c.name}</p>
                    <MultiMetricChart isDark={isDark} data={toChartSeries(c.id)}
                      yLeftLabel="CTR %" yRightLabel="CPC (R$)"
                      metrics={[
                        { key: 'ctr', label: 'CTR %',    color: predColors[2], type: 'area' },
                        { key: 'cpc', label: 'CPC (R$)', color: predColors[3], type: 'line', yAxisId: 'right' },
                      ]} />
                  </div>
                ))}
              </div>
            ) : (
              <MultiMetricChart isDark={isDark} data={chartData}
                yLeftLabel="CTR %" yRightLabel="CPC (R$)"
                metrics={[
                  { key: 'ctr', label: 'CTR %',    color: predColors[2], type: 'area' },
                  { key: 'cpc', label: 'CPC (R$)', color: predColors[3], type: 'line', yAxisId: 'right' },
                ]} />
            )}
          </motion.div>

          {/* CPL Timeline */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className={cn('rounded-2xl p-6', cardBase)}>
            {(() => {
              // Custo por sinal de interesse — sem depender do CRM. Sinal = conversas iniciadas
              // (Meta) quando há no período; senão, cliques no link. Um único sinal por gráfico.
              const allInsights = data?.currentPeriod.insights || [];
              const signal = signalForInsights(allInsights);
              const signalName = signal === 'conversations' ? 'conversa iniciada' : 'clique no link';
              return (
                <>
                  <h3 className={cn('text-sm font-black mb-2', tx)}>Custo por sinal de interesse</h3>
                  <p className={cn('text-xs mb-2', txMuted)}>Gasto ÷ {signal === 'conversations' ? 'conversas iniciadas' : 'cliques no link'} · sinal: {signalName}</p>
                  <ConsolidatedHeader count={campaigns.length} expanded={cplExpanded} onToggle={() => setCplExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Custo por sinal consolidado" />
                  {cplExpanded && campaigns.length > 1 ? (
                    <div className="space-y-6">
                      {campaigns.map((c: any) => (
                        <div key={c.id}>
                          <p className={cn('text-sm font-black mb-2 truncate', tx)}>{c.name}</p>
                          <MultiMetricChart
                            data={costPerSignalSeries(allInsights.filter((i: any) => i.campaignId === c.id), signal)}
                            xKey="date"
                            height={180}
                            yLeftLabel={`R$ por ${signalName}`}
                            metrics={[{ key: 'costPerSignal', label: `R$ por ${signalName}`, color: isDark ? '#c5a028' : '#b45309', type: 'area', yAxisId: 'left', formatter: (v: number) => formatCurrency(v) }]}
                            isDark={isDark}
                          />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <MultiMetricChart
                      data={costPerSignalSeries(allInsights, signal)}
                      xKey="date"
                      height={260}
                      yLeftLabel={`R$ por ${signalName}`}
                      metrics={[{ key: 'costPerSignal', label: `R$ por ${signalName}`, color: isDark ? '#c5a028' : '#b45309', type: 'area', yAxisId: 'left', formatter: (v: number) => formatCurrency(v) }]}
                      isDark={isDark}
                    />
                  )}
                </>
              );
            })()}
          </motion.div>

          {/* Cliques no Link (Meta) × Conversas Iniciadas (Meta) — substitui "Distribuição por
              Campanha" (já exibida em Visão Executiva, FASE do pedido do usuário); os 2 sinais
              de engajamento reais do Meta, já persistidos em Insight desde a FASE anterior. */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className={cn('rounded-2xl p-6', cardBase)}>
            <h3 className={cn('text-sm font-black mb-2', tx)}>Cliques no Link (Meta) × Conversas Iniciadas (Meta)</h3>
            <ConsolidatedHeader count={campaigns.length} expanded={linkClicksExpanded} onToggle={() => setLinkClicksExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Engajamento consolidado" />
            {linkClicksExpanded && campaigns.length > 1 ? (
              <div className="space-y-6">
                {campaigns.map((c: any) => (
                  <div key={c.id}>
                    <p className={cn('text-sm font-black mb-2 truncate', tx)}>{c.name}</p>
                    <MultiMetricChart isDark={isDark} data={toChartSeries(c.id)}
                      yLeftLabel="Quantidade"
                      metrics={[
                        { key: 'metaLinkClicks',           label: 'Cliques no Link (Meta)',        color: isDark ? '#22d3ee' : '#0891b2', type: 'area' },
                        { key: 'metaConversationsStarted',  label: 'Conversas Iniciadas (Meta)',    color: isDark ? '#f472b6' : '#db2777', type: 'line' },
                      ]} />
                  </div>
                ))}
              </div>
            ) : (
              <MultiMetricChart isDark={isDark} data={chartData}
                yLeftLabel="Quantidade"
                metrics={[
                  { key: 'metaLinkClicks',          label: 'Cliques no Link (Meta)',       color: isDark ? '#22d3ee' : '#0891b2', type: 'area' },
                  { key: 'metaConversationsStarted', label: 'Conversas Iniciadas (Meta)',   color: isDark ? '#f472b6' : '#db2777', type: 'line' },
                ]} />
            )}
          </motion.div>
        </div>

        {/* ── Funil por Estágio ── (Funil do Ciclo de Conversão em Vendas suprimido aqui —
            já exibido em Visão Executiva, com seu próprio expand/collapse; sem ele, "Funil por
            Estágio" passa a ocupar a largura inteira, sem deixar buraco de layout.) */}
        <div className="mt-5">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}
            className={cn('rounded-2xl p-6', cardBase)}>
            <h3 className={cn('text-sm font-black mb-2', tx)}>Funil por Estágio</h3>
            <ConsolidatedHeader count={campaigns.length} expanded={stageExpanded} onToggle={() => setStageExpanded(v => !v)} isDark={isDark} txMuted={txMuted} label="Funil consolidado" />
            {stageExpanded && campaigns.length > 1 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {campaigns.map((c: any) => {
                  const stageCode = c.funnelStage ?? 'TOF';
                  const meta = stageMetaByCode.get(stageCode) ?? { label: stageCode, icon: '📊' };
                  const m = aggregateMetrics(data.currentPeriod.insights || [], data.leadsByCampaign ?? {}, new Set([c.id]));
                  const stage: FunnelStage = {
                    code: stageCode,
                    label: meta.label,
                    icon: meta.icon,
                    campaigns_count: 1,
                    spend: m.spend,
                    impressions: m.impressions,
                    clicks: m.clicks,
                    leads: m.leads,
                    conversions: m.conversions,
                  };
                  return (
                    <div key={c.id} className="min-w-0">
                      <p className={cn('text-[11px] font-black mb-1.5 truncate', tx)}>{c.name}</p>
                      <StageCard stage={stage} isBottleneck={false} isDark={isDark} />
                    </div>
                  );
                })}
              </div>
            ) : funnelData7 ? (
              <StageFunnelWidget
                data={funnelData7}
                isDark={isDark}
                clientId={(clientFilter && clientFilter !== 'own') ? clientFilter as any : undefined}
              />
            ) : (
              <FunnelChart data={data.funnelData} isDark={isDark} />
            )}
          </motion.div>
        </div>

        {/* ── Funil B: Qualificação (Fase 5, Camada 3) — distinto do Funil A acima; etapas
            2-4 exigem CRM, travadas (não escondidas) quando o módulo não está contratado. */}
        <div className="mt-5">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}>
            <FunilQualificacaoWidget
              isDark={isDark}
              clientId={(clientFilter && clientFilter !== 'own') ? clientFilter as any : undefined}
              periodDays={periodDays ?? 30}
              network={network ?? null}
              leadCount={data?.currentPeriod?.leadCount ?? 0}
              cardBase={cardBase}
              tx={tx}
              txMuted={txMuted}
            />
          </motion.div>
        </div>
      </div>

          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
