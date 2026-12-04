'use client';

/**
 * Card "Plano de calibração": as três ações mais importantes do(s) briefing(s) do tenant, em
 * linguagem direta. Não chama LLM e não cria nada: só organiza o que o briefing já produziu
 * (alertas urgentes → campanhas críticas/atenção → recomendações de budget → ações).
 * Quando há mais de um segmento, a ação indica o segmento; com um só, não repete o nome.
 */
import { cn } from '@/lib/marketing-utils';
import type { StrategicBriefingData } from '@/lib/marketing-api';

interface Acao {
  texto: string;
  contexto?: string;
  prioridade: 'alta' | 'media';
}

const MAX_ACOES = 3;

function montarAcoes(briefings: StrategicBriefingData[]): Acao[] {
  const multi = briefings.length > 1;
  const acoes: Acao[] = [];
  const vistos = new Set<string>();

  const add = (texto: string, prioridade: Acao['prioridade'], contexto?: string) => {
    const chave = texto.trim().toLowerCase();
    if (!texto.trim() || vistos.has(chave)) return;
    vistos.add(chave);
    acoes.push({ texto, prioridade, contexto });
  };

  for (const b of briefings) {
    const c = b.content;
    const ctx = multi && b.segmentName ? b.segmentName : undefined;
    (c.urgentAlerts ?? []).forEach(a => add(a, 'alta', ctx));
    (c.campaignAnalysis ?? [])
      .filter(ca => ca.status === 'critical' || ca.status === 'warning')
      .forEach(ca => add(`${ca.campaignName}: ${ca.recommendation}`, ca.status === 'critical' ? 'alta' : 'media', ctx));
    (c.budgetRecommendations ?? []).forEach(r => add(r, 'media', ctx));
    (c.actionItems ?? []).forEach(a => add(a, 'media', ctx));
  }

  // Alta prioridade primeiro, mantendo a ordem original dentro de cada grupo.
  return [...acoes.filter(a => a.prioridade === 'alta'), ...acoes.filter(a => a.prioridade === 'media')].slice(0, MAX_ACOES);
}

export function PlanoCalibracao({ briefings, isDark }: { briefings: StrategicBriefingData[]; isDark: boolean }) {
  if (briefings.length === 0) return null;
  const acoes = montarAcoes(briefings);

  const cardCls = isDark
    ? 'bg-[rgba(13,20,33,0.92)] border border-[rgba(255,255,255,0.07)] shadow-[0_2px_16px_rgba(0,0,0,0.5)]'
    : 'bg-white border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.06)]';
  const tx = isDark ? 'text-slate-200' : 'text-slate-900';
  const txMuted = isDark ? 'text-slate-400' : 'text-slate-500';
  const txFaint = isDark ? 'text-slate-500' : 'text-slate-400';

  return (
    <div className={cn('rounded-2xl p-5', cardCls)}>
      <div className="flex items-center gap-2 mb-4">
        <span className={cn('text-[10px] font-black px-2.5 py-1 rounded-lg uppercase tracking-wide',
          isDark ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' : 'bg-amber-50 text-amber-700 border border-amber-100')}>
          Plano de calibração
        </span>
        <span className={cn('text-xs', txFaint)}>O que fazer agora, por ordem de prioridade</span>
      </div>

      {acoes.length === 0 ? (
        <p className={cn('text-sm', txMuted)}>Nenhuma ação urgente no período. Continue acompanhando o desempenho.</p>
      ) : (
        <ol className="space-y-3">
          {acoes.map((a, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black',
                a.prioridade === 'alta'
                  ? (isDark ? 'bg-red-500/15 text-red-400' : 'bg-red-50 text-red-600')
                  : (isDark ? 'bg-amber-500/15 text-amber-400' : 'bg-amber-50 text-amber-700'))}>
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className={cn('text-sm font-semibold leading-snug', tx)}>{a.texto}</p>
                {a.contexto && <p className={cn('text-[11px] mt-0.5', txFaint)}>{a.contexto}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
