'use client';

/**
 * Fase 6 — Camada 3: "Audiência do Site" (docs/PLANO_DASHBOARD_3_CAMADAS.md). Dentro da
 * lente Segmentação (decisão tomada na implementação, per o próprio plano — "quem está
 * olhando" é o mesmo tema de GA4 e da segmentação de audiência de anúncio). Self-fetching,
 * nunca bloqueia nada do resto da tela — `available:false` sempre com motivo explícito
 * (ver `getGa4AudienceSummary`), nunca finge dado.
 */
import { useEffect, useState } from 'react';
import { GlobeAltIcon } from '@heroicons/react/24/outline';
import { cn, formatNumber, formatPercent } from '@/lib/marketing-utils';

// Tipo local (não importado de ga4Service.ts, que toca `pool`/Postgres — mesmo padrão já
// usado em RevenueAttributionWidget.tsx, nunca importa tipo de serviço server-only num
// componente client).
interface Ga4AudienceResult {
  available: boolean;
  message?: string;
  summary?: {
    totalSessions: number;
    avgEngagementRate: number;
    totalUsers: number;
    totalPageViews: number;
    byChannel: { channel: string; sessions: number; engagementRate: number }[];
    byCity: { city: string; country: string; sessions: number; users: number }[];
  };
}

interface Props {
  isDark: boolean;
  clientId?: string | null;
  startDate: string;
  endDate: string;
  cardBase: string;
  tx: string;
  txMuted: string;
}

export function Ga4AudienceWidget({ isDark, clientId, startDate, endDate, cardBase, tx, txMuted }: Props) {
  const [result, setResult] = useState<Ga4AudienceResult | null>(null);

  useEffect(() => {
    const periodDays = Math.max(1, Math.round((new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400000) + 1);
    const params = new URLSearchParams({ period: String(periodDays) });
    if (clientId) params.set('clientId', clientId);
    fetch(`/api/admin/campanhas/dashboard/ga4-audience?${params}`)
      .then(r => (r.ok ? r.json() : null))
      .then(setResult)
      .catch(() => setResult(null));
  }, [clientId, startDate, endDate]);

  if (!result) return null;

  return (
    <div className={cn('rounded-2xl p-6', cardBase)}>
      <div className="flex items-center gap-2 mb-1">
        <GlobeAltIcon className={cn('w-4 h-4', isDark ? 'text-sky-400' : 'text-sky-600')} />
        <h3 className={cn('text-sm font-black', tx)}>Audiência do Site</h3>
      </div>
      <p className={cn('text-xs mb-4', txMuted)}>Sessões reais e origem de tráfego (Google Analytics)</p>

      {!result.available ? (
        <div className={cn('flex items-center gap-2 p-3 rounded-xl', isDark ? 'bg-white/[0.02]' : 'bg-slate-50')}>
          <p className={cn('text-xs', txMuted)}>{result.message}</p>
        </div>
      ) : !result.summary ? null : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-4">
            {[
              { label: 'Usuários', value: formatNumber(result.summary.totalUsers), box: isDark ? 'bg-violet-500/10' : 'bg-violet-50', label2: isDark ? 'text-violet-400' : 'text-violet-600' },
              { label: 'Sessões', value: formatNumber(result.summary.totalSessions), box: isDark ? 'bg-sky-500/10' : 'bg-sky-50', label2: isDark ? 'text-sky-400' : 'text-sky-600' },
              { label: 'Visualizações', value: formatNumber(result.summary.totalPageViews), box: isDark ? 'bg-amber-500/10' : 'bg-amber-50', label2: isDark ? 'text-amber-400' : 'text-amber-600' },
              { label: 'Taxa de Engajamento', value: formatPercent(result.summary.avgEngagementRate * 100), box: isDark ? 'bg-emerald-500/10' : 'bg-emerald-50', label2: isDark ? 'text-emerald-400' : 'text-emerald-600' },
            ].map(k => (
              <div key={k.label} className={cn('p-3 rounded-xl', k.box)}>
                <p className={cn('text-[10px] font-black uppercase tracking-wider', k.label2)}>{k.label}</p>
                <p className={cn('text-lg font-black', tx)}>{k.value}</p>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div>
              <p className={cn('text-[10px] font-black uppercase tracking-wider mb-2', txMuted)}>Origem do tráfego</p>
              {result.summary.byChannel.length > 0 ? (
                <div className="space-y-1.5">
                  {result.summary.byChannel
                    .slice()
                    .sort((a, b) => b.sessions - a.sessions)
                    .map(c => (
                      <div key={c.channel} className="flex items-center justify-between text-xs">
                        <span className={txMuted}>{c.channel}</span>
                        <span className={cn('font-bold', tx)}>{formatNumber(c.sessions)} sessões</span>
                      </div>
                    ))}
                </div>
              ) : (
                <p className={cn('text-xs', txMuted)}>Sem visitas no período.</p>
              )}
            </div>
            <div>
              <p className={cn('text-[10px] font-black uppercase tracking-wider mb-2', txMuted)}>De onde vieram os acessos</p>
              {result.summary.byCity.length > 0 ? (
                <div className="space-y-1.5">
                  {result.summary.byCity.map(c => (
                    <div key={`${c.country}-${c.city}`} className="flex items-center justify-between text-xs">
                      <span className={txMuted}>{c.city}{c.country ? ` · ${c.country}` : ''}</span>
                      <span className={cn('font-bold', tx)}>{formatNumber(c.sessions)} sessões</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={cn('text-xs', txMuted)}>Sem visitas no período.</p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
