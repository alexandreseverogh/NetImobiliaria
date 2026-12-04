'use client';

/**
 * Fase 2 — Camada 1: Farol de Milha (docs/PLANO_DASHBOARD_3_CAMADAS.md).
 *
 * Diferente do FarolSection já existente dentro de "Inteligência Profunda" (FASE 8.5/18.2,
 * que mostra TODOS os sinais de TODAS as campanhas — a profundidade da Camada 3), este
 * componente é o resumo de GLANCE: no máximo 3 slots, 1 por domínio, cada um só aparece se
 * passar o próprio portão de materialidade. Nunca preenche um slot vazio com sinal fraco só
 * pra ter 3 — o acordado explicitamente na conversa que originou este plano.
 *
 * Reusa as MESMAS 3 fontes já computadas em outros lugares — nunca reimplementa a regra:
 *   1. Oportunidade de mercado  → demandRadarService (Trends, FASE 18.1/18.3)
 *   2. Fadiga de campanha       → anticipationEngine  (TIME-TO-FATIGUE, FASE 8.5)
 *   3. Perda de eficiência de leilão → a MESMA regra IMPRESSION_SHARE_OPPORTUNITY de
 *      aiInsights.ts, já calculada pelo caller e recebida via prop `aiInsights` (evita 1
 *      chamada de rede extra pra algo que o dashboard já buscou pra "Alertas Acionáveis").
 */
import { useEffect, useState } from 'react';
import { ArrowTrendingUpIcon, FireIcon, ChartBarSquareIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { cn } from '@/lib/marketing-utils';
import type { AiInsightData } from '@/lib/marketing-api';

const IMPRESSION_SHARE_TITLE = 'Impression Share perdido por orçamento — oportunidade de escalar';
/** Materialidade mínima pra um sinal leading virar slot — mesmo portão já usado por
 *  AgentAction/agentDecisor.ts em toda a plataforma. */
const MATERIALITY_MIN = 0.85;
/** Fadiga só é "leading" de verdade se for próxima — daqui a 3 meses não é um sinal pra olhar
 *  agora, no glance. */
const FATIGUE_MAX_DAYS = 7;
/** Portão específico de mercado — mais alto que o 50 que já classifica "oceano-azul" em si
 *  (ver demandRadarService.classifyQuadrant); aqui filtramos pro que é forte o bastante pra
 *  merecer 1 dos 3 slots, não só "tecnicamente acima da mediana". */
const MARKET_OPPORTUNITY_MIN = 65;

interface Slot {
  domain: 'market' | 'fatigue' | 'auction';
  icon: React.ElementType;
  colorCls: string;
  label: string;
  description: string;
}

interface Props {
  isDark: boolean;
  clientId?: string | null;
  segmentId?: string | null;
  network?: string | null;
  aiInsights: AiInsightData[];
  cardBase: string;
  tx: string;
  txMuted: string;
  onNavigateDeepDive: () => void;
}

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? (localStorage.getItem('admin-auth-token') ?? '') : '';
  return { Authorization: `Bearer ${token}` };
}

export function FarolPulso({ isDark, clientId, segmentId, network, aiInsights, cardBase, tx, txMuted, onNavigateDeepDive }: Props) {
  const [marketSlot, setMarketSlot] = useState<Slot | null>(null);
  const [fatigueSlot, setFatigueSlot] = useState<Slot | null>(null);

  // Domínio 1 — Oportunidade de mercado (Trends).
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (clientId && clientId !== 'own' && clientId !== 'segment') params.set('clientId', clientId);
    if (segmentId) params.set('segmentId', segmentId);
    fetch(`/api/admin/campanhas/dashboard/demand-radar?${params}`, { headers: authHeaders() })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data?.segments) return;
        let best: { label: string; exogenous: number } | null = null;
        for (const seg of data.segments) {
          for (const a of seg.angles || []) {
            if (a.quadrant === 'oceano-azul' && a.exogenous !== null && a.exogenous >= MARKET_OPPORTUNITY_MIN) {
              if (!best || a.exogenous > best.exogenous) best = { label: a.label, exogenous: a.exogenous };
            }
          }
        }
        setMarketSlot(
          best
            ? {
                domain: 'market',
                icon: ArrowTrendingUpIcon,
                colorCls: isDark ? 'text-blue-400 bg-blue-500/10 border-blue-500/20' : 'text-blue-600 bg-blue-50 border-blue-200',
                label: 'Oportunidade de mercado',
                description: `Demanda alta por "${best.label}" sem campanha correspondente saturada.`,
              }
            : null,
        );
      })
      .catch(() => setMarketSlot(null));
    return () => { cancelled = true; };
  }, [clientId, segmentId, isDark]);

  // Domínio 2 — Fadiga de campanha (Anticipation Engine).
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (clientId && clientId !== 'segment') params.set('clientId', clientId);
    if (segmentId) params.set('segmentId', segmentId);
    if (network) params.set('network', network);
    fetch(`/api/admin/campanhas/dashboard/anticipation?${params}`, { headers: authHeaders() })
      .then(r => (r.ok ? r.json() : null))
      .then((data: any[]) => {
        if (cancelled || !Array.isArray(data)) return;
        let best: { daysUntil: number; detail: string } | null = null;
        for (const r of data) {
          for (const e of r.events || []) {
            if (
              e.event === 'FATIGUE' &&
              e.confidence >= MATERIALITY_MIN &&
              e.daysUntil !== null &&
              e.daysUntil <= FATIGUE_MAX_DAYS &&
              (!best || e.daysUntil < best.daysUntil)
            ) {
              best = { daysUntil: e.daysUntil, detail: e.detail };
            }
          }
        }
        setFatigueSlot(
          best
            ? {
                domain: 'fatigue',
                icon: FireIcon,
                colorCls: isDark ? 'text-amber-400 bg-amber-500/10 border-amber-500/20' : 'text-amber-600 bg-amber-50 border-amber-200',
                label: 'Fadiga de campanha',
                description: `Fadiga estimada em ${best.daysUntil}d — ${best.detail}`,
              }
            : null,
        );
      })
      .catch(() => setFatigueSlot(null));
    return () => { cancelled = true; };
  }, [clientId, segmentId, network, isDark]);

  // Domínio 3 — Perda de eficiência de leilão: sem chamada nova, só filtra o que o dashboard
  // já buscou pra "Alertas Acionáveis".
  const auctionInsight = aiInsights.find(
    i => i.title === IMPRESSION_SHARE_TITLE && i.confidence >= MATERIALITY_MIN,
  );
  const auctionSlot: Slot | null = auctionInsight
    ? {
        domain: 'auction',
        icon: ChartBarSquareIcon,
        colorCls: isDark ? 'text-orange-400 bg-orange-500/10 border-orange-500/20' : 'text-orange-600 bg-orange-50 border-orange-200',
        label: 'Perda de eficiência de leilão',
        description: auctionInsight.description,
      }
    : null;

  const slots = [marketSlot, fatigueSlot, auctionSlot].filter((s): s is Slot => s !== null);

  return (
    <div className={cn('p-4 rounded-2xl border', cardBase, isDark ? 'border-sky-500/10' : 'border-sky-200/60')}>
      <p className={cn('text-[10px] font-black uppercase tracking-widest mb-3', txMuted)}>
        🔭 Farol de Milha — Sinais Leading
      </p>
      {slots.length === 0 ? (
        <p className={cn('text-xs', txMuted)}>
          Nenhum sinal de alta prioridade agora — mercado, fadiga e leilão sem nada material o
          bastante pra um dos 3 slots. Isso não significa que a campanha vai bem, só que nada
          se destacou o suficiente neste momento.
        </p>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {slots.map(slot => {
          const Icon = slot.icon;
          const onClick =
            slot.domain === 'auction'
              ? () => document.getElementById('feed-decisao')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              : onNavigateDeepDive;
          return (
            <button
              key={slot.domain}
              type="button"
              onClick={onClick}
              className={cn('text-left p-3 rounded-xl border flex items-start gap-2 transition-colors cursor-pointer hover:brightness-110', slot.colorCls)}
            >
              <Icon className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black uppercase tracking-wider mb-0.5">{slot.label}</p>
                <p className={cn('text-xs leading-snug', tx)}>{slot.description}</p>
              </div>
              <ChevronRightIcon className="w-4 h-4 shrink-0 opacity-50" />
            </button>
          );
        })}
      </div>
      )}
    </div>
  );
}
