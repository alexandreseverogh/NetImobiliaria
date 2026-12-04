'use client';

/**
 * Fase 5 — Camada 3: Funil B, o Funil de Qualificação (docs/PLANO_DASHBOARD_3_CAMADAS.md).
 *
 * Distinto do Funil A (TOF/MOF/BOF, `StageFunnelWidget`, só dado de Campanhas) — este é
 * Sinal de Interesse → Lead Identificado → Lead Qualificado → Negócio Fechado. As 3 últimas
 * etapas exigem CRM contratado; zero chamada de rede nova pra elas — reusa exatamente o
 * mesmo endpoint já usado pela Visão 4 (`RevenueAttributionWidget`), só lendo campos que já
 * vinham na resposta e nunca eram mostrados aqui (`leadsIdentified`, `leadsWithFit`,
 * `dealsWon`). Sem CRM, trava as etapas 2-4 com cadeado — nunca esconde o funil inteiro.
 */
import { useEffect, useState } from 'react';
import { LockClosedIcon } from '@heroicons/react/24/outline';
import { cn, formatNumber } from '@/lib/marketing-utils';

interface RevenueAttributionResponse {
  available: boolean;
  totals?: {
    leadsIdentified: number;
    leadsWithFit: number;
    dealsWon: number;
  };
}

interface Props {
  isDark: boolean;
  clientId?: string | null;
  periodDays: number;
  network?: string | null;
  /** Sinal de Interesse — mesmo dado dos KPIs do topo (data.currentPeriod.leadCount),
   *  passado pelo caller pra nunca duplicar a chamada de rede que já traz esse número. */
  leadCount: number;
  cardBase: string;
  tx: string;
  txMuted: string;
}

const STAGE_COLOR_CLS = (isDark: boolean) => ({
  signal: isDark ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-50 text-indigo-600',
  identified: isDark ? 'bg-sky-500/10 text-sky-400' : 'bg-sky-50 text-sky-600',
  qualified: isDark ? 'bg-teal-500/10 text-teal-400' : 'bg-teal-50 text-teal-600',
  won: isDark ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-600',
});

export function FunilQualificacaoWidget({ isDark, clientId, periodDays, network, leadCount, cardBase, tx, txMuted }: Props) {
  const [data, setData] = useState<RevenueAttributionResponse | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (clientId) params.set('clientId', clientId);
    params.set('period', String(periodDays));
    if (network) params.set('network', network);
    fetch(`/api/admin/campanhas/dashboard/revenue-attribution?${params}`)
      .then(r => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null));
  }, [clientId, periodDays, network]);

  const available = data?.available ?? false;
  const t = data?.totals;
  const colors = STAGE_COLOR_CLS(isDark);

  const Stage = ({ label, value, colorCls, locked }: { label: string; value: number | null; colorCls: string; locked?: boolean }) => (
    <div className={cn('flex-1 p-3 rounded-xl flex flex-col gap-1', locked ? (isDark ? 'bg-white/[0.02]' : 'bg-slate-50') : colorCls)}>
      <p className={cn('text-[10px] font-black uppercase tracking-wider flex items-center gap-1', locked ? txMuted : '')}>
        {locked && <LockClosedIcon className="w-3 h-3" />}
        {label}
      </p>
      <p className={cn('text-lg font-black', locked ? txMuted : '')}>
        {locked ? '—' : formatNumber(value ?? 0)}
      </p>
    </div>
  );

  return (
    <div className={cn('rounded-2xl p-6', cardBase)}>
      <h3 className={cn('text-sm font-black mb-1', tx)}>Funil de Qualificação</h3>
      <p className={cn('text-xs mb-4', txMuted)}>
        Sinal de interesse → lead identificado → lead qualificado → negócio fechado
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <Stage label="Sinal de Interesse" value={leadCount} colorCls={colors.signal} />
        <Stage label="Lead Identificado" value={available ? t?.leadsIdentified ?? 0 : null} colorCls={colors.identified} locked={!available} />
        <Stage label="Lead Qualificado" value={available ? t?.leadsWithFit ?? 0 : null} colorCls={colors.qualified} locked={!available} />
        <Stage label="Negócio Fechado" value={available ? t?.dealsWon ?? 0 : null} colorCls={colors.won} locked={!available} />
      </div>
      {!available && (
        <div className={cn('mt-3 flex items-center justify-between gap-3 flex-wrap p-3 rounded-xl', isDark ? 'bg-amber-500/5 border border-amber-500/15' : 'bg-amber-50 border border-amber-200')}>
          <p className={cn('text-xs', isDark ? 'text-amber-300' : 'text-amber-800')}>
            Lead identificado, qualificado e negócio fechado exigem o módulo de CRM.
          </p>
          {/* Visual do cadeado pedido no plano — ainda sem destino real de upsell, ver
              Fase 5 no plano: fica como aviso informativo, não um link funcional por ora. */}
          <span className={cn('text-[11px] font-black uppercase tracking-wider px-3 py-1.5 rounded-lg', isDark ? 'bg-amber-500/10 text-amber-400' : 'bg-amber-100 text-amber-700')}>
            Desbloquear com CRM
          </span>
        </div>
      )}
    </div>
  );
}
