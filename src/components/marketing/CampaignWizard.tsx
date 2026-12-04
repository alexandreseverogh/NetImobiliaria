'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import axios from 'axios';
import { createCampaign, getMetaIdentity, getWhatsAppConfig, getCreativeAnalysisByIds, type Creative, type CreativeAnalysisStatus } from '@/lib/marketing-api';
import { cn, OBJECTIVES, DAYS_OF_WEEK, formatCurrency, networkLabel } from '@/lib/marketing-utils';
import { LocationPicker, type LocationEntry } from './LocationPicker';
import DateInputPtBR from '@/components/ui/DateInputPtBR';
import { ANGLE_OPTIONS, angleLabel } from '@/lib/marketing/angles';
import {
  ShieldCheckIcon, BoltIcon, XMarkIcon, RocketLaunchIcon, ChevronDownIcon,
  SparklesIcon, CheckCircleIcon, ClockIcon, ArrowRightIcon,
} from '@heroicons/react/24/outline';

/* ── shared input class ──────────────────────────────────── */
const inputCls =
  'px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-medium text-gray-900 ' +
  'placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-600 transition-all disabled:opacity-60';

/* ── types ───────────────────────────────────────────────── */
interface NetworkOption {
  id: string; code: string; name: string; icon: string; color: string;
  network_active: boolean; capabilities: { supported?: boolean }; connected?: boolean;
  contracted?: boolean;
}

interface Props {
  selectedImages?: Creative[];
  onClose: () => void;
  onSuccess: () => void;
  /** UUID do cliente selecionado (null = campanha do próprio tenant). */
  clientId?: string | null;
  /**
   * FASE 6: promessa iniciada no /nova ao abrir o wizard.
   * Quando resolvida, retorna os IDs dos CreativeAssets enviados para a biblioteca.
   * Usados para vincular o ad_id após o lançamento e fechar o loop de correlação.
   */
  getAssetIds?: () => Promise<string[]>;
  /**
   * Pré-preenchimento vindo de "Usar no Wizard" na página Padrões Vencedores.
   * Popula os campos de texto antes do usuário chegar ao step 2.
   */
  initialValues?: {
    body?:        string;
    headline?:    string;
    hookText?:    string;  // exibido como dica no step 2
    /** Pré-seleciona a rede no step 0 — vem do botão específico clicado em /nova (Meta/TikTok). */
    networkCode?: string;
  };
  /**
   * Status de rede já resolvido por /nova (GET /configuracoes/redes) — repassado pra
   * StepNetwork evitar refazer a mesma chamada do zero (achado real: a etapa "Rede" sempre
   * recarregava e reexibia o próprio skeleton, mesmo a rede já tendo sido escolhida no botão
   * clicado em /nova, um dos fatores da demora extrema reportada ao abrir o wizard).
   * Ausente/vazio → StepNetwork busca sozinha (uso standalone continua funcionando).
   */
  networks?: NetworkOption[];
  /**
   * Google Ads (Performance Max) não é suportado neste wizard genérico — tem estrutura
   * fundamentalmente diferente (asset groups, não adSet/ad) e por isso vive num componente
   * próprio (GoogleAiMaxWizard). Sem esse callback, um usuário que já está dentro deste
   * wizard e decide que quer Google não tem NENHUM caminho de volta — precisaria descobrir
   * sozinho que tem que fechar o wizard e clicar no botão separado em /nova. Quando presente,
   * StepNetwork oferece um atalho real: fecha este wizard e abre o do Google diretamente,
   * reaproveitando os mesmos criativos já selecionados.
   */
  onSwitchToGoogle?: () => void;
  /**
   * "Sair" no cabeçalho — abandona a campanha inteira e sai pra fora do fluxo, diferente de
   * "Voltar aos Criativos" (que só retorna à Fase 1, mantendo as imagens já escolhidas). Sem
   * esse callback, cai no mesmo `onClose` — ainda assim fecha o overlay e devolve a sidebar
   * principal, só não pula direto pro dashboard.
   */
  onExit?: () => void;
}

/** Resolve o rótulo legível de um slug de ângulo — prioriza a taxonomia do segmento
 *  (`autoFields.allowedAngles`, curada por nicho), cai pro vocabulário legado global
 *  (`angles.ts`) quando o slug não está na lista do segmento. Compartilhado entre a Revisão
 *  e a tela de confirmação pós-lançamento — mesma lógica, nunca duplicada. */
function resolveAngleLabelFor(
  slug: string | null | undefined,
  allowedAngles?: { slug: string; label: string }[],
): string | null {
  if (!slug) return null;
  return allowedAngles?.find(a => a.slug === slug)?.label ?? angleLabel(slug);
}

/* ── AutoChip ────────────────────────────────────────────── */
function AutoChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 border border-indigo-200 rounded-full text-[10px] font-black text-indigo-600 uppercase tracking-wide">
      <BoltIcon className="h-2.5 w-2.5" />
      {label}
    </span>
  );
}

/* ── steps (Fase 2 — sem criativos, gerenciado fora do wizard) ── */
const STEPS = [
  { key: 'rede',      label: 'Rede',         desc: 'Plataforma de anúncios' },
  { key: 'tipo',      label: 'Tipo',          desc: 'Formato do anúncio' },
  { key: 'texto',     label: 'Texto & CTA',   desc: 'Conteúdo e ação' },
  { key: 'publico',   label: 'Público',       desc: 'Segmentação' },
  { key: 'orcamento', label: 'Orçamento',     desc: 'Investimento e agenda' },
  { key: 'objetivo',  label: 'Objetivo',      desc: 'Meta da campanha' },
  { key: 'revisao',   label: 'Revisão',       desc: 'Confirmar e lançar' },
];

/* ── Section card ────────────────────────────────────────── */
function Section({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-5', className)}>
      {title && <h4 className="text-base font-semibold text-gray-900 tracking-wide">{title}</h4>}
      {children}
    </div>
  );
}

/* ── Field label ─────────────────────────────────────────── */
function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 block', className)}>
      {children}
    </label>
  );
}

/* ══════════════════════════════════════════════════════════
   MAIN WIZARD COMPONENT — FASE 2 (configuração da campanha)
══════════════════════════════════════════════════════════ */
export function CampaignWizard({ selectedImages: selectedImagesProp, onClose, onSuccess, clientId, getAssetIds, initialValues, networks, onSwitchToGoogle, onExit }: Props) {
  const selectedImages = selectedImagesProp ?? [];
  const [step, setStep]             = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Tema do ciclo de vendas: o campo só existe quando o tenant contratou o módulo de CRM.
  const [temaOptions, setTemaOptions] = useState<{ crmContracted: boolean; temas: { id: number; nome: string }[] }>({ crmContracted: false, temas: [] });
  useEffect(() => {
    fetch('/api/admin/campanhas/temas-disponiveis', { credentials: 'include' })
      .then(r => r.json())
      .then(d => { if (d.success) setTemaOptions({ crmContracted: !!d.crmContracted, temas: d.temas || [] }); })
      .catch(() => {});
  }, []);
  // Passos cujo "Próximo"/"Lançar" já foi tentado com erro — só a partir daí os campos
  // obrigatórios ficam vermelhos; evita abrir um passo em branco já gritando erro.
  const [attemptedSteps, setAttemptedSteps] = useState<Set<number>>(new Set());
  /** Preenchido só após o POST /campaigns ter sucesso — troca o wizard pela tela de
   *  confirmação (LaunchSuccessScreen), que tenta mostrar o ângulo que a IA inferiu em vez de
   *  navegar embora sem o usuário nunca saber o que foi decidido. */
  const [launched, setLaunched] = useState<{ assetIds: string[]; declaredAngle: string; launchNow: boolean } | null>(null);

  function handleExit() {
    if (!confirm('Sair agora descarta os dados preenchidos nesta campanha. Deseja continuar?')) return;
    (onExit ?? onClose)();
  }

  // Iniciativas disponíveis para vincular (PLANNED/ACTIVE do cliente/own)
  const [initiatives, setInitiatives] = useState<{ id: string; name: string; status: string }[]>([]);

  const [destinos, setDestinos] = useState<Array<{ id: string; name: string; type: string; cta_type: string | null; is_active: boolean }>>([]);
  const [hookAlert, setHookAlert] = useState<{
    dominantLabel: string; dominantShare: number; suggestion: string | null;
  } | null>(null);

  const [autoFields, setAutoFields] = useState({
    pixelId:            '',
    specialAdCategory:  'NONE',
    allowedSpecialAdCategories: ['NONE'] as string[],   // curado por segmento (network_defaults.meta.special_ad_categories)
    customEventType:    'LEAD',
    objective:          'OUTCOME_LEADS',
    // Achado da auditoria "O Loop Quebrado do ICP" (2026-09-03): resolveSegmentNetworkDefaults()
    // já calcula optimizationGoal/billingEvent certo pro segmento (ex. LEAD_GENERATION pro
    // Imobiliário), mas o wizard nunca lia esses 2 campos do retorno de /segment-defaults — o
    // servidor caía no fallback errado (LINK_CLICKS, campaigns/route.ts) e toda campanha lançada
    // otimizava por clique, nunca por lead, mesmo o segmento pedindo o contrário. 100% automático
    // (sem controle de UI, mesmo espírito de specialAdCategory/customEventType — não é campo que
    // o usuário digita, é resolvido pelo segmento).
    optimizationGoal:   'LEAD_GENERATION',
    billingEvent:       'IMPRESSIONS',
    websiteDefault:     '',
    suggestedInterests: [] as { id: string; name: string }[],
    whatsappNumber:     '',
    whatsappMessage:    '',
    // FASE 18.2 — ângulos do segmento do cliente (dirigido por banco)
    allowedAngles:      [] as { slug: string; label: string }[],
    segmentName:        '' as string,
  });

  const [form, setForm] = useState({
    networkCode:  initialValues?.networkCode || 'meta',
    creativeType: selectedImages.length === 1 ? 'SINGLE_IMAGE' : '',
    name:         '',
    body:         initialValues?.body     || '',
    headline:     initialValues?.headline || '',
    // Carrossel: título e descrição de cada cartão (um por imagem, na ordem de seleção)
    cards:        [] as { headline: string; description: string }[],
    linkUrl:      '',
    ctaType:      'WHATSAPP_MESSAGE',
    ageMin:  18,
    ageMax:  65,
    genders: [] as number[],
    locationEntries: [] as LocationEntry[],
    locations: { countries: ['BR'] } as any,
    interests: [] as any[],
    dailyBudget:  20,
    startTime:    new Date().toISOString().split('T')[0],
    endTime:      '',
    scheduleDays:      [0, 1, 2, 3, 4, 5, 6],
    // Padrão: dia inteiro (0 a 24). Sem restrição de horário, a campanha veicula 24h.
    scheduleTimeSlots: [{ start: 0, end: 24 }] as { start: number; end: number }[],
    scheduleMode:  'uniform' as 'uniform' | 'perday',
    perDaySlots:   {} as Record<number, { start: number; end: number }>,
    objective:         'OUTCOME_LEADS',
    specialAdCategory: '',
    pixelId:           '',
    customEventType:   '',
    declaredAngle:     '',   // FASE 14 — vazio = deixa o Vision inferir
    temaId:            '',   // Tema do ciclo de vendas — só exigido com o módulo de CRM contratado
    initiativeId:      '',   // vínculo opcional a uma Iniciativa de Marketing
  });

  /* pre-fill from identity + segment + whatsapp */
  useEffect(() => {
    async function loadAutoFields() {
      try {
        // Carregar em paralelo: identidade Meta, WhatsApp config e segment defaults
        const hookSatQs = clientId ? `?clientId=${clientId}` : '';
        const [identity, whatsapp, clientSettings, segDefaultsRaw, hookSat, destinosRaw] = await Promise.all([
          getMetaIdentity().catch(() => null),
          getWhatsAppConfig().catch(() => null),
          clientId
            ? fetch(`/api/admin/clientes/${clientId}/campaign-settings`, { credentials: 'include' })
                .then(r => r.ok ? r.json() : null).catch(() => null)
            : Promise.resolve(null),
          fetch(
            clientId
              ? `/api/admin/campanhas/segment-defaults?clientId=${clientId}&network=meta`
              : `/api/admin/campanhas/segment-defaults?network=meta`,
            { credentials: 'include' },
          ).then(r => r.ok ? r.json() : null).catch(() => null),
          fetch(`/api/admin/campanhas/criativos/hook-saturation${hookSatQs}`, { credentials: 'include' })
            .then(r => r.ok ? r.json() : null).catch(() => null),
          // Destinos de CTA cadastrados pelo tenant (ex.: formulários, links). WhatsApp é sempre
          // oferecido à parte, por ser o destino nativo do tenant e não depender de cadastro.
          fetch('/api/admin/campanhas/destinos', { credentials: 'include' })
            .then(r => r.ok ? r.json() : null).catch(() => null),
        ]);
        setDestinos(
          Array.isArray(destinosRaw?.destinos ?? destinosRaw)
            ? (destinosRaw?.destinos ?? destinosRaw).filter((d: any) => d.is_active)
            : [],
        );
        if (hookSat?.saturationAlert) {
          setHookAlert({
            dominantLabel: hookSat.hookStats?.[0]?.label ?? hookSat.dominantHook,
            dominantShare: hookSat.dominantShare,
            suggestion: hookSat.suggestion,
          });
        }

        const segDefaults = segDefaultsRaw;

        // Cascade de pixel/website/whatsapp: cliente → fallback tenant (via campaign-settings)
        // → identity/WhatsAppConfig direto (quando não há clientId, ou campaign-settings falhou)
        const resolvedPixelId = clientSettings?.pixelId
          || clientSettings?.fallback?.pixelId
          || identity?.pixelId
          || '';
        const resolvedWebsite = clientSettings?.website
          || clientSettings?.fallback?.website
          || identity?.website
          || '';
        // Achado #1 (2026-10-27): número/mensagem de WhatsApp do wizard eram editáveis mas
        // nunca chegavam a lugar nenhum — Ad não tem coluna pra isso, e o redirect real
        // (/api/r/[trackingId]) sempre usou campanhasmarketingdigital."WhatsAppConfig", nunca
        // o que era digitado aqui. Virou 100% resolvido/somente-leitura, mesma mecânica de
        // optimizationGoal/billingEvent — e passou a respeitar o override por CLIENTE, que
        // antes não existia (bug #2, corrigido em whatsappConfigResolver.ts).
        const resolvedWhatsappNumber = clientSettings?.whatsappNumber
          || clientSettings?.fallback?.whatsappNumber
          || whatsapp?.phoneNumber
          || '';
        const resolvedWhatsappMessage = clientSettings?.whatsappMessage
          || clientSettings?.fallback?.whatsappMessage
          || whatsapp?.defaultMessage
          || '';

        const resolved = {
          pixelId:            resolvedPixelId,
          websiteDefault:     resolvedWebsite,
          specialAdCategory:  segDefaults?.specialAdCategory || 'NONE',
          allowedSpecialAdCategories: segDefaults?.allowedSpecialAdCategories || ['NONE'],
          customEventType:    segDefaults?.customEventType   || 'LEAD',
          objective:          segDefaults?.objective         || 'OUTCOME_LEADS',
          optimizationGoal:   segDefaults?.optimizationGoal  || 'LEAD_GENERATION',
          billingEvent:       segDefaults?.billingEvent      || 'IMPRESSIONS',
          suggestedInterests: segDefaults?.suggestedInterests || [],
          whatsappNumber:     resolvedWhatsappNumber,
          whatsappMessage:    resolvedWhatsappMessage,
          allowedAngles:      segDefaults?.allowedAngles || [],
          segmentName:        segDefaults?.segmentName   || '',
        };

        setAutoFields(resolved);
        setForm(f => ({
          ...f,
          linkUrl:   f.linkUrl   || resolved.websiteDefault,
          objective: f.objective === 'OUTCOME_LEADS' ? resolved.objective : f.objective,
        }));
      } catch { /* graceful fallback */ }
    }
    loadAutoFields();

    // Carregar iniciativas vinculáveis (mesmo escopo de cliente da campanha)
    async function loadInitiatives() {
      try {
        const scope = clientId ? clientId : 'own';
        const res   = await fetch(`/api/admin/campanhas/iniciativas?clientId=${scope}&limit=100`, { credentials: 'include' });
        if (!res.ok) return;
        const data  = await res.json();
        // Só faz sentido vincular a iniciativas em andamento (planejada ou ativa)
        const linkable = (data.items ?? []).filter(
          (i: { status: string }) => i.status === 'PLANNED' || i.status === 'ACTIVE',
        );
        setInitiatives(linkable);
      } catch { /* silencioso — vínculo é opcional */ }
    }
    loadInitiatives();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  function updateForm(updates: Partial<typeof form>) {
    setForm(prev => ({ ...prev, ...updates }));
  }

  // Validação dos campos realmente indispensáveis pra lançar a campanha — índices de `step`
  // batendo com STEPS (1=Tipo, 2=Texto & CTA, 3=Público, 4=Orçamento). Deliberadamente NÃO
  // exaustiva: nome da campanha, pixel, interesses, ângulo e iniciativa continuam opcionais,
  // cada um já com uma explicação própria na tela ("Opcional...", fallback automático etc.).
  const validationErrors = useMemo(() => {
    const errors: { field: string; message: string; step: number }[] = [];

    if (selectedImages.length > 1 && !form.creativeType) {
      errors.push({ field: 'creativeType', message: 'Escolha o formato do anúncio.', step: 1 });
    }

    if (!form.body.trim()) {
      errors.push({ field: 'body', message: 'O texto do anúncio é obrigatório.', step: 2 });
    }
    if (!form.headline.trim()) {
      errors.push({ field: 'headline', message: 'O título/headline é obrigatório.', step: 2 });
    }
    // Ângulo obrigatório: sem ele a campanha nasce sem tema e não aparece no Radar de Demanda.
    if (!form.declaredAngle) {
      errors.push({ field: 'declaredAngle', message: 'Escolha o ângulo da comunicação.', step: 5 });
    }
    if (form.creativeType === 'CAROUSEL') {
      // Cada cartão precisa do seu título (a Meta exibe o título de cada cartão)
      Array.from({ length: selectedImages.length }).forEach((_, i: number) => {
        if (!form.cards?.[i]?.headline?.trim()) {
          errors.push({ field: `cardHeadline${i}`, message: `Informe o título do cartão ${i + 1}.`, step: 2 });
        }
      });
    }
    if (form.ctaType === 'WHATSAPP_MESSAGE') {
      // Achado #1 (2026-10-27): não é mais editável aqui — é sempre resolvido via
      // whatsappConfigResolver.ts (cliente → tenant). Sem nenhum número configurado em
      // nenhum nível, o clique no anúncio real redirecionaria pra home em vez do WhatsApp —
      // bloqueia o lançamento com uma mensagem apontando onde configurar, em vez de deixar
      // passar uma campanha que nunca vai funcionar de verdade.
      if (!autoFields.whatsappNumber.trim() || !autoFields.whatsappMessage.trim()) {
        errors.push({
          field: 'whatsappNumber',
          message: clientId
            ? 'Número de WhatsApp não configurado — configure em "Config. Meta" deste cliente, ou no tenant.'
            : 'Número de WhatsApp não configurado — configure em Configurações → WhatsApp.',
          step: 2,
        });
      }
    } else if (!form.linkUrl.trim()) {
      errors.push({ field: 'linkUrl', message: 'Informe a URL de destino.', step: 2 });
    }

    if (!form.ageMin || !form.ageMax || isNaN(form.ageMin) || isNaN(form.ageMax) || form.ageMin > form.ageMax) {
      errors.push({ field: 'ageRange', message: 'Informe uma faixa etária válida (mínimo até máximo).', step: 3 });
    }

    if (!form.dailyBudget || isNaN(form.dailyBudget) || form.dailyBudget <= 0) {
      errors.push({ field: 'dailyBudget', message: 'Informe um orçamento diário maior que zero.', step: 4 });
    } else if (form.dailyBudget < 5.7) {
      errors.push({ field: 'dailyBudget', message: 'O orçamento diário mínimo da Meta é R$ 5,70.', step: 4 });
    }
    if (!form.startTime) {
      errors.push({ field: 'startTime', message: 'Informe a data de início.', step: 4 });
    }
    if (form.endTime && form.startTime && form.endTime < form.startTime) {
      errors.push({ field: 'endTime', message: 'A data de fim não pode ser anterior à data de início.', step: 4 });
    }
    if (!form.scheduleDays || form.scheduleDays.length === 0) {
      errors.push({ field: 'scheduleDays', message: 'Selecione pelo menos um dia de veiculação.', step: 4 });
    }
    // Tema do ciclo de vendas: obrigatório só com o módulo de CRM contratado. Fica no step 5
    // (Objetivo). Sem esta checagem o usuário avançava até a Revisão e só era barrado no lançamento.
    if (temaOptions.crmContracted && !form.temaId) {
      errors.push({ field: 'temaId', message: 'Selecione o tema do ciclo de vendas desta campanha.', step: 5 });
    }

    return errors;
  }, [form, selectedImages.length, autoFields.whatsappNumber, autoFields.whatsappMessage, clientId, temaOptions.crmContracted]);

  const errorsByField = useMemo(() => {
    const map: Record<string, string> = {};
    validationErrors.forEach(e => { map[e.field] = e.message; });
    return map;
  }, [validationErrors]);

  const currentStepErrors = useMemo(
    () => validationErrors.filter(e => e.step === step),
    [validationErrors, step],
  );
  const showErrorsForStep = attemptedSteps.has(step);

  function goNext() {
    if (currentStepErrors.length > 0) {
      setAttemptedSteps(prev => new Set(prev).add(step));
      return;
    }
    setStep(step + 1);
  }

  function attemptSubmit(launchNow = false) {
    if (validationErrors.length > 0) {
      const affectedSteps = new Set(validationErrors.map(e => e.step));
      setAttemptedSteps(prev => new Set([...Array.from(prev), ...Array.from(affectedSteps)]));
      setStep(Math.min(...Array.from(affectedSteps)));
      return;
    }
    // Lançar ativa a campanha na Meta e começa a gastar verba. Pede confirmação para evitar clique por descuido.
    if (launchNow) {
      const verba = Number(form.dailyBudget || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const ok = window.confirm(
        `Lançar a campanha AGORA?\n\nEla será ATIVADA na Meta e começará a gastar verba de ${verba} por dia.\n\nPara apenas salvar sem veicular, cancele e use "Salvar pausada".`,
      );
      if (!ok) return;
    }
    handleSubmit(launchNow);
  }

  function buildLocationsPayload(entries: LocationEntry[]) {
    if (entries.length === 0) return { countries: ['BR'] };
    return {
      custom_locations: entries.map(e => ({
        latitude: e.latitude, longitude: e.longitude,
        radius: e.radius, distance_unit: 'kilometer', name: e.name,
      })),
    };
  }

  async function handleSubmit(launchNow = false) {
    if (temaOptions.crmContracted && !form.temaId) {
      alert('Selecione o tema do ciclo de vendas desta campanha.');
      return;
    }
    setSubmitting(true);
    try {
      // Build Meta API adset_schedule format
      const metaScheduleSlots = (() => {
        if (form.scheduleMode === 'perday') {
          // Group days that share the same time slot → fewer API entries
          const groups = new Map<string, number[]>();
          form.scheduleDays.forEach((day: number) => {
            const s = form.perDaySlots[day] || { start: 0, end: 24 };
            const key = `${s.start}-${s.end}`;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)!.push(day);
          });
          return Array.from(groups.entries()).map(([key, days]) => {
            const [start, end] = key.split('-').map(Number);
            return { days, start_minute: start * 60, end_minute: Math.min(end * 60, 1440), timezone_type: 'USER' };
          });
        }
        // Uniform: same time slots for all selected days
        return form.scheduleTimeSlots.map((slot: { start: number; end: number }) => ({
          days:          form.scheduleDays,
          start_minute:  slot.start * 60,
          end_minute:    Math.min(slot.end * 60, 1440),
          timezone_type: 'USER',
        }));
      })();

      // FASE 6: aguarda os uploads iniciados no /nova para obter os assetIds
      const assetIds = getAssetIds ? await getAssetIds() : [];

      const created = await createCampaign({
        networkCode:       form.networkCode,
        name:              form.name || `Campanha ${new Date().toLocaleDateString('pt-BR')}`,
        objective:         form.objective,
        creativeType:      form.creativeType || 'SINGLE_IMAGE',
        images:            selectedImages.map(img => img.path),
        body:              form.body,
        headline:          form.headline,
        cards:             form.creativeType === 'CAROUSEL'
          ? selectedImages.map((_, i: number) => ({
              headline:    form.cards?.[i]?.headline?.trim() || undefined,
              description: form.cards?.[i]?.description?.trim() || undefined,
            }))
          : undefined,
        linkUrl:           form.linkUrl,
        ctaType:           form.ctaType,
        // whatsappNumber/whatsappMessage removidos do payload (achado #1, 2026-10-27) — nunca
        // eram lidos por nenhum adapter de rede nem salvos em "Ad"; o número real usado no
        // clique do anúncio sempre veio de WhatsAppConfig, resolvido no servidor em runtime
        // via /api/r/[trackingId], nunca da campanha em si.
        ageMin:            form.ageMin,
        ageMax:            form.ageMax,
        genders:           form.genders,
        locations:         buildLocationsPayload(form.locationEntries),
        interests:         form.interests,
        dailyBudget:       form.dailyBudget,
        startTime:         form.startTime,
        endTime:           form.endTime || undefined,
        scheduleDays:      form.scheduleDays,
        scheduleTimeSlots: metaScheduleSlots,
        specialAdCategory: form.specialAdCategory || autoFields.specialAdCategory || 'NONE',
        pixelId:           form.pixelId           || autoFields.pixelId           || undefined,
        customEventType:   form.customEventType   || autoFields.customEventType   || 'LEAD',
        optimizationGoal:  autoFields.optimizationGoal || 'LEAD_GENERATION',
        billingEvent:      autoFields.billingEvent     || 'IMPRESSIONS',
        declaredAngle:     form.declaredAngle || undefined,   // FASE 14
        temaId:            temaOptions.crmContracted && form.temaId ? Number(form.temaId) : undefined,
        initiativeId:      form.initiativeId || undefined,    // vínculo opcional à iniciativa
        clientId:          clientId || undefined,
        assetIds:          assetIds.length > 0 ? assetIds : undefined,
        // false = salva PAUSADA (ativar depois); true = lança já ATIVA (gasta verba)
        launchNow,
      });
      // Rascunho com vídeo: salvo localmente, nada foi publicado na rede. Avisa e volta ao início.
      if (created?.draft) {
        alert('Rascunho salvo com o vídeo. Ele ainda não foi publicado na rede; a publicação será feita numa etapa seguinte.');
        onSuccess();
        return;
      }
      // Troca pela tela de confirmação em vez de navegar embora na hora — é ela quem chama
      // onSuccess() quando o usuário clicar em continuar (ver LaunchSuccessScreen).
      setLaunched({ assetIds, declaredAngle: form.declaredAngle || '', launchNow });
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Erro ao criar campanha. Verifique os dados e tente novamente.';
      alert(msg);
    } finally {
      setSubmitting(false);
    }
  }

  if (launched) {
    return (
      <LaunchSuccessScreen
        assetIds={launched.assetIds}
        declaredAngle={launched.declaredAngle}
        launchNow={launched.launchNow}
        allowedAngles={autoFields?.allowedAngles}
        onContinue={onSuccess}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex bg-white">

      {/* ── Sidebar ── */}
      <div className="w-64 shrink-0 border-r border-gray-100 bg-white flex flex-col">

        {/* Brand + phase indicator */}
        <div className="p-6 border-b border-gray-100">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-[9px] font-black bg-gray-100 text-gray-500 rounded-full px-2 py-0.5 uppercase tracking-widest">Fase 1</span>
            <span className="text-[9px] text-gray-300">→</span>
            <span className="text-[9px] font-black bg-indigo-100 text-indigo-600 rounded-full px-2 py-0.5 uppercase tracking-widest">Fase 2</span>
          </div>
          <h2 className="text-xl font-black text-gray-900">Configurar Campanha</h2>
          <p className="text-xs text-gray-400 mt-1">
            {selectedImages.length === 0
              ? 'Sem criativos anexados'
              : `${selectedImages.length} criativo(s) selecionado(s)`}
          </p>
        </div>

        {/* Steps nav */}
        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {STEPS.map((s, i) => (
            <button
              key={s.key}
              onClick={() => setStep(i)}
              className={cn(
                'w-full text-left px-4 py-3 rounded-xl transition-colors flex items-center gap-3',
                i === step   ? 'bg-gold-premium/10 border border-gold-premium/30' :
                i < step     ? 'hover:bg-gray-50 cursor-pointer' :
                               'opacity-40 cursor-default'
              )}
            >
              <div className={cn(
                'w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                i === step   ? 'bg-gold-premium text-navy-dark' :
                i < step     ? 'bg-emerald-100 text-emerald-600' :
                               'bg-gray-100 text-gray-400'
              )}>
                {i < step ? (
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                ) : i + 1}
              </div>
              <div>
                <p className={cn(
                  'text-sm font-semibold',
                  i === step ? 'text-gray-900' : i < step ? 'text-gray-700' : 'text-gray-400'
                )}>{s.label}</p>
                <p className="text-[11px] text-gray-400">{s.desc}</p>
              </div>
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-gray-100">
          <button
            onClick={onClose}
            className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-all"
          >
            ← Voltar aos Criativos
          </button>
        </div>
      </div>

      {/* ── Main content ── */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* Header */}
        <div className="px-10 py-5 border-b border-gray-100 bg-white flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-lg font-black text-gray-900">{STEPS[step].label}</h3>
            <p className="text-sm text-gray-500">{STEPS[step].desc}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-gray-400 bg-gray-100 px-3 py-1 rounded-full">
              {step + 1} / {STEPS.length}
            </span>
            <button
              onClick={handleExit}
              title="Sair e voltar à área administrativa"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-gray-200 text-xs font-bold text-gray-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors"
            >
              <XMarkIcon className="h-4 w-4" />
              Sair
            </button>
          </div>
        </div>

        {/* Scrollable step content */}
        <div className="flex-1 overflow-y-auto p-10 bg-gray-50">
          <AnimatePresence>
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2 }}
              className={step === 6 ? 'w-full' : 'max-w-4xl'}
            >
              {step === 0 && <StepNetwork   form={form} updateForm={updateForm} networks={networks} onSwitchToGoogle={onSwitchToGoogle} />}
              {step === 1 && <StepType      form={form} updateForm={updateForm} selectedImages={selectedImages} hookAlert={hookAlert} clientId={clientId} onGoToTextStep={() => setStep(2)} errors={errorsByField} showErrors={showErrorsForStep} />}
              {step === 2 && <StepTextCta   form={form} updateForm={updateForm} autoFields={autoFields} hookTextHint={initialValues?.hookText} isPrefilled={!!(initialValues?.body || initialValues?.headline)} errors={errorsByField} showErrors={showErrorsForStep} clientId={clientId} imageCount={selectedImages.length} />}
              {step === 3 && <StepTargeting form={form} updateForm={updateForm} clientId={clientId} suggestedInterests={autoFields.suggestedInterests} errors={errorsByField} showErrors={showErrorsForStep} />}
              {step === 4 && <StepBudget    form={form} updateForm={updateForm} errors={errorsByField} showErrors={showErrorsForStep} />}
              {step === 5 && <StepObjective form={form} updateForm={updateForm} autoFields={autoFields} initiatives={initiatives} temaOptions={temaOptions} errors={errorsByField} showErrors={showErrorsForStep} />}
              {step === 6 && <StepReview    form={form} selectedImages={selectedImages} autoFields={autoFields} initiatives={initiatives} destinos={destinos} />}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Footer navigation */}
        <div className="px-10 py-5 border-t border-gray-100 bg-white flex justify-between items-center shrink-0">
          <button
            onClick={() => step > 0 ? setStep(step - 1) : onClose()}
            className="px-6 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-all"
          >
            {step === 0 ? '← Criativos' : '← Voltar'}
          </button>

          {step < STEPS.length - 1 ? (
            <div className="flex flex-col items-end gap-1.5">
              {showErrorsForStep && currentStepErrors.length > 0 && (
                <p className="text-xs text-red-600 font-medium">
                  {currentStepErrors.length === 1
                    ? currentStepErrors[0].message
                    : `${currentStepErrors.length} campos obrigatórios precisam ser preenchidos nesta etapa.`}
                </p>
              )}
              <button
                onClick={goNext}
                className={cn(
                  'px-8 py-2.5 rounded-xl text-sm font-black uppercase tracking-widest transition-colors',
                  showErrorsForStep && currentStepErrors.length > 0
                    ? 'bg-red-50 text-red-500 border border-red-200 hover:bg-red-100'
                    : 'text-navy-dark bg-gold-premium hover:bg-gold',
                )}
              >
                Próximo →
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-end gap-1.5">
              {validationErrors.length > 0 && (
                <p className="text-xs text-red-600 font-medium">
                  {validationErrors.length === 1
                    ? validationErrors[0].message
                    : `${validationErrors.length} campos obrigatórios ainda precisam ser preenchidos.`}
                </p>
              )}
              <div className="flex items-center gap-3">
                {/* Salva a campanha PAUSADA: nada é veiculado até ser ativada pelo painel
                    (botão "Ativar") ou no Gerenciador de Anúncios da Meta. */}
                <button
                  onClick={() => attemptSubmit(false)}
                  disabled={submitting}
                  className={cn(
                    'inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-black uppercase tracking-widest transition-colors disabled:opacity-60',
                    submitting
                      ? 'bg-slate-400 text-white'
                      : validationErrors.length > 0
                        ? 'bg-red-50 text-red-500 border border-red-200 hover:bg-red-100'
                        : 'bg-white text-navy-dark border border-gold-premium hover:bg-gold-premium/10',
                  )}
                >
                  Salvar (ativar depois)
                </button>
                {/* Lança já ATIVA: a Meta começa a veicular e gastar verba imediatamente. */}
                <button
                  onClick={() => attemptSubmit(true)}
                  disabled={submitting}
                  className={cn(
                    'inline-flex items-center gap-2 px-8 py-2.5 rounded-xl text-sm font-black uppercase tracking-widest transition-colors disabled:opacity-60',
                    submitting
                      ? 'bg-slate-400 text-white'
                      : validationErrors.length > 0
                        ? 'bg-red-50 text-red-500 border border-red-200 hover:bg-red-100'
                        : 'bg-gold-premium text-navy-dark hover:bg-gold',
                  )}
                >
                  {submitting ? (
                    <>
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      Lançando...
                    </>
                  ) : (
                    <>
                      <RocketLaunchIcon className="h-4 w-4" />
                      Lançar campanha
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   STEP 0 — REDE
══════════════════════════════════════════════════════════ */

function StepNetwork({ form, updateForm, networks: networksProp, onSwitchToGoogle }: any) {
  // /nova já buscou o status de rede pra habilitar os botões macro (Meta/TikTok/Google) —
  // se ele repassou a lista aqui, reaproveita direto: sem refetch, sem skeleton próprio.
  // Só busca sozinha se usada sem esse prop (fallback, uso standalone).
  const hasPreloaded = Array.isArray(networksProp) && networksProp.length > 0;
  const [networks, setNetworks] = useState<NetworkOption[]>(hasPreloaded ? networksProp : []);
  const [loading, setLoading]   = useState(!hasPreloaded);

  useEffect(() => {
    if (hasPreloaded) return;
    axios.get('/api/admin/campanhas/configuracoes/redes')
      .then(r => setNetworks(r.data.networks || []))
      .catch(() => {
        setNetworks([{
          id: '', code: 'meta', name: 'Meta Ads', icon: 'meta', color: '#1877f2',
          network_active: true, capabilities: { supported: true }, connected: true,
        }]);
      })
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPreloaded]);

  const ICONS: Record<string, string> = { meta: '𝕗', google: 'G', linkedin: 'in', tiktok: '♪' };

  if (loading) {
    return (
      <Section title="Rede de Anúncios">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <div key={i} className="h-32 rounded-xl bg-gray-100 animate-pulse" />)}
        </div>
      </Section>
    );
  }

  return (
    <div className="space-y-8">
      <Section title="Rede de Anúncios">
        <p className="text-sm text-gray-500 -mt-2 mb-4">
          Selecione a plataforma onde esta campanha será veiculada.
          Cada campanha tem seu próprio budget independente.
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {networks.map(net => {
            const isSupported  = net.capabilities?.supported !== false;
            // Contratação (modelo de negócio: cada rede é cobrada separadamente) tem
            // prioridade sobre "conectado" — sem contratar, nem adianta ter credencial.
            const isContracted = net.contracted !== false;
            const isSelected   = form.networkCode === net.code;
            // Google Ads (Performance Max) nunca é "isSupported" AQUI de propósito — não é
            // que falte configurar, é que o formato é estruturalmente diferente (asset
            // groups, não adSet/ad) e vive num wizard próprio. Em vez de deixar o usuário
            // sem nenhum caminho de volta, oferece o atalho real pra trocar de wizard.
            const isGoogleSwitch = net.code === 'google' && !isSupported && typeof onSwitchToGoogle === 'function';
            const isClickable  = (isSupported && isContracted && net.connected) || isGoogleSwitch;
            return (
              <button
                key={net.code}
                disabled={!isClickable}
                onClick={() => {
                  if (isGoogleSwitch) return onSwitchToGoogle();
                  if (isSupported && isContracted && net.connected) updateForm({ networkCode: net.code });
                }}
                className={cn(
                  'bg-white rounded-2xl border border-gray-100 shadow-sm p-5 text-center transition-colors relative',
                  isSelected && 'ring-2 ring-gold-premium bg-amber-50 border-gold-premium/40',
                  !isClickable && 'opacity-50 cursor-not-allowed',
                  isClickable && !isSelected && 'hover:bg-gray-50 cursor-pointer',
                )}
              >
                <div
                  className="w-12 h-12 rounded-xl mx-auto mb-3 flex items-center justify-center text-white font-bold text-lg"
                  style={{ backgroundColor: net.color }}
                >
                  {ICONS[net.code] || net.code.slice(0, 2).toUpperCase()}
                </div>
                <p className="text-sm font-semibold text-gray-900">{net.name}</p>
                {isGoogleSwitch ? (
                  <p className="text-xs text-indigo-600 mt-1 font-semibold">Abrir assistente próprio →</p>
                ) : !isSupported ? (
                  <p className="text-xs text-gray-400 mt-1">Em breve</p>
                ) : !isContracted ? (
                  <p className="text-xs text-gray-400 mt-1">Não contratado</p>
                ) : net.connected ? (
                  <p className="text-xs text-emerald-600 mt-1 font-medium">Conectado</p>
                ) : (
                  <p className="text-xs text-amber-500 mt-1">Não conectado</p>
                )}
                {isSelected && (
                  <div className="absolute top-2 right-2 w-5 h-5 rounded-full bg-gold-premium flex items-center justify-center">
                    <svg className="w-3 h-3 text-navy-dark" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                )}
              </button>
            );
          })}
        </div>
        {networks.some(n => n.capabilities?.supported !== false && n.contracted !== false && !n.connected) && (
          <p className="text-xs text-gray-400 mt-3">
            Redes com "Não conectado" precisam de credenciais em{' '}
            <a href="/admin/campanhas/configuracoes/redes" target="_blank" className="text-indigo-600 underline">
              Configurações → Redes
            </a>.
          </p>
        )}
      </Section>
    </div>
  );
}

/* ── Hook Alert + sugestão concreta ─────────────────────────
 * Caminho A ("com histórico"): reaproveita o padrão vencedor real do tenant (CTR/CPL).
 * Caminho B ("sem histórico"): ancorado só na cena real de criativos já analisados —
 * nunca Prova Social/Urgência-de-estoque, nunca número/fato inventado. Decisão de produto
 * fechada em conversa com o usuário (ver docs/CHECKPOINT.md, sessão 2026-07-30). */

interface HookConceptA {
  format: string; scene: string; hook_text: string; body: string;
  headline: string; cta: string; why_it_works: string;
}
interface HookSuggestionB {
  hookType: string; sceneAssetId: string | null; hookText: string; why: string;
}
interface HookSuggestResponse {
  path: 'history' | 'coldstart';
  basedOn: { hookType: string; label: string; leads: number; daysRunning: number } | null;
  concepts?: HookConceptA[];
  suggestions?: HookSuggestionB[];
  message?: string;
}

function HookAlertPanel({
  hookAlert,
  clientId,
  currentBody,
  currentHeadline,
  onApply,
  onGoToTextStep,
}: {
  hookAlert: any;
  clientId?: string | null;
  currentBody: string;
  currentHeadline: string;
  onApply: (fields: { headline?: string; body?: string }) => void;
  onGoToTextStep: () => void;
}) {
  const [state, setState] = useState<{
    status: 'idle' | 'loading' | 'done' | 'error';
    result?: HookSuggestResponse;
    error?: string;
  }>({ status: 'idle' });
  // Marca qual card foi aplicado por último, pra trocar "Usar este hook" por uma confirmação
  // visível ("✓ Aplicado") sem forçar navegação — o usuário pode continuar lendo as outras
  // sugestões antes de decidir ir conferir o resultado em Texto & CTA.
  const [appliedKey, setAppliedKey] = useState<string | null>(null);

  async function loadSuggestions() {
    setState({ status: 'loading' });
    try {
      const res = await axios.post('/api/admin/campanhas/criativos/hook-suggestions', { clientId: clientId || undefined });
      setState({ status: 'done', result: res.data });
    } catch (err: any) {
      setState({ status: 'error', error: err?.response?.data?.error || 'Erro ao gerar sugestões.' });
    }
  }

  /** Confirma antes de sobrescrever texto já digitado — nunca apaga em silêncio. */
  function confirmOverwriteIfNeeded(hasExistingContent: boolean): boolean {
    if (!hasExistingContent) return true;
    return confirm('Isso vai substituir o texto/título já preenchidos em "Texto & CTA". Continuar?');
  }

  function applyConcept(c: HookConceptA, key: string) {
    const hasContent = !!(currentBody.trim() || currentHeadline.trim());
    if (!confirmOverwriteIfNeeded(hasContent)) return;
    onApply({ headline: c.headline, body: c.body });
    setAppliedKey(key);
  }

  function applySuggestion(s: HookSuggestionB, key: string) {
    const hasContent = !!currentBody.trim();
    if (!confirmOverwriteIfNeeded(hasContent)) return;
    onApply({ body: s.hookText });
    setAppliedKey(key);
  }

  function ApplyButton({ cardKey, onClick }: { cardKey: string; onClick: () => void }) {
    if (appliedKey === cardKey) {
      return (
        <button
          onClick={onGoToTextStep}
          className="mt-2 inline-flex items-center gap-1 text-[11px] font-black text-emerald-600 hover:text-emerald-700"
        >
          ✓ Aplicado — Ver em Texto & CTA →
        </button>
      );
    }
    return (
      <button
        onClick={onClick}
        className="mt-2 inline-flex items-center gap-1 text-[11px] font-black text-amber-700 hover:text-amber-900"
      >
        Usar este hook →
      </button>
    );
  }

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3">
      <div className="flex items-start gap-3">
        <span className="text-lg shrink-0">⚠️</span>
        <div className="flex-1">
          <p className="text-sm font-black text-amber-800">
            Portfólio saturado com hook "{hookAlert.dominantLabel}" ({hookAlert.dominantShare}%)
          </p>
          {hookAlert.suggestion && (
            <p className="text-xs text-amber-700 mt-0.5">{hookAlert.suggestion} para maior alcance.</p>
          )}
        </div>
        {state.status !== 'done' && (
          <button
            onClick={loadSuggestions}
            disabled={state.status === 'loading'}
            className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-black bg-amber-800 text-amber-50 hover:bg-amber-900 transition-colors disabled:opacity-50"
          >
            {state.status === 'loading' ? 'Gerando…' : 'Ver sugestões de hook'}
          </button>
        )}
      </div>

      {state.status === 'error' && (
        <p className="text-xs text-red-600">{state.error}</p>
      )}

      {state.status === 'done' && state.result && (
        <div className="pt-1 border-t border-amber-200/60 space-y-2.5">
          <p className="text-[11px] font-bold text-amber-700 uppercase tracking-wide">
            {state.result.path === 'history' && state.result.basedOn
              ? `Baseado no seu histórico real — hook "${state.result.basedOn.label}" (${state.result.basedOn.leads} leads em ${state.result.basedOn.daysRunning} dias)`
              : 'Sem histórico maduro ainda — sugestões geradas só a partir das fotos reais dos seus criativos, sem inventar dado'}
          </p>

          {state.result.message && (
            <p className="text-xs text-amber-700">{state.result.message}</p>
          )}

          {/* Caminho A — conceitos completos (headline + corpo prontos) */}
          {state.result.concepts?.map((c, i) => {
            const key = `A-${i}`;
            return (
              <div key={key} className="bg-white border border-amber-100 rounded-xl p-3">
                <p className="text-sm font-bold text-gray-900">{c.headline}</p>
                <p className="text-xs text-gray-600 mt-0.5">{c.hook_text}</p>
                <p className="text-xs text-gray-500 mt-1">{c.body}</p>
                <p className="text-[10px] text-amber-600 mt-1.5 italic">{c.why_it_works}</p>
                <ApplyButton cardKey={key} onClick={() => applyConcept(c, key)} />
              </div>
            );
          })}

          {/* Caminho B — sugestões ancoradas em cena real (só o texto do hook) */}
          {state.result.suggestions?.map((s, i) => {
            const key = `B-${i}`;
            return (
              <div key={key} className="bg-white border border-amber-100 rounded-xl p-3">
                <span className="inline-block text-[9px] font-black text-amber-600 uppercase tracking-wider mb-1">
                  {HOOK_LABELS_PT[s.hookType] ?? s.hookType}
                </span>
                <p className="text-sm font-bold text-gray-900">{s.hookText}</p>
                <p className="text-[10px] text-gray-500 mt-1 italic">{s.why}</p>
                <ApplyButton cardKey={key} onClick={() => applySuggestion(s, key)} />
              </div>
            );
          })}

          {(!state.result.concepts?.length && !state.result.suggestions?.length && !state.result.message) && (
            <p className="text-xs text-amber-700">Nenhuma sugestão gerada — tente novamente.</p>
          )}
        </div>
      )}
    </div>
  );
}

const HOOK_LABELS_PT: Record<string, string> = {
  urgency: 'Urgência', curiosity: 'Curiosidade', social_proof: 'Prova Social',
  benefit: 'Benefício', story: 'História', problem: 'Problema', other: 'Outro',
};

/* ══════════════════════════════════════════════════════════
   STEP 1 — TIPO
══════════════════════════════════════════════════════════ */

function StepType({ form, updateForm, selectedImages, hookAlert, clientId, onGoToTextStep, errors = {}, showErrors }: any) {
  /* Single image: show preview + name field */
  if (selectedImages.length === 1) {
    return (
      <div className="space-y-8">
        {hookAlert && (
          <HookAlertPanel
            hookAlert={hookAlert}
            clientId={clientId}
            currentBody={form.body}
            currentHeadline={form.headline}
            onApply={updateForm}
            onGoToTextStep={onGoToTextStep}
          />
        )}
        <Section title="Criativo Selecionado">
          <div className="flex items-start gap-8">
            <div className="w-56 h-56 rounded-2xl overflow-hidden border border-gray-200 shrink-0">
              <CreativeMedia item={selectedImages[0]} className="w-full h-full object-cover" controls={false} />
            </div>
            <div className="flex-1 space-y-4 pt-2">
              <p className="text-sm text-gray-600">Formato: <span className="text-gray-900 font-semibold">Imagem única</span></p>
              <div>
                <Label>Nome da campanha</Label>
                <input
                  type="text"
                  placeholder="Ex: Lançamento Edif. Aurora — Maio 2026"
                  value={form.name}
                  onChange={e => updateForm({ name: e.target.value })}
                  className={cn(inputCls, 'w-full')}
                />
                <p className="text-xs text-gray-400 mt-1.5">Opcional. Se vazio, será gerado automaticamente.</p>
              </div>
            </div>
          </div>
        </Section>
      </div>
    );
  }

  /* No images: show info + name field only */
  if (selectedImages.length === 0) {
    return (
      <div className="space-y-8">
        <div className="bg-amber-50 border border-amber-100 rounded-2xl p-5 flex items-start gap-3">
          <span className="text-xl shrink-0">📭</span>
          <div>
            <p className="text-sm font-bold text-amber-800">Nenhum criativo selecionado</p>
            <p className="text-sm text-amber-700 mt-1">
              A campanha será criada sem imagem. Você poderá adicionar criativos diretamente no {networkLabel(form.networkCode)} Ads Manager após o lançamento.
            </p>
          </div>
        </div>
        <Section title="Identificação">
          <div>
            <Label>Nome da campanha</Label>
            <input
              type="text"
              placeholder="Ex: Lançamento Edif. Aurora — Maio 2026"
              value={form.name}
              onChange={e => updateForm({ name: e.target.value })}
              className={cn(inputCls, 'w-full max-w-lg')}
            />
            <p className="text-xs text-gray-400 mt-1.5">Opcional. Se vazio, será gerado automaticamente.</p>
          </div>
        </Section>
      </div>
    );
  }

  /* Multiple images: show format cards */
  return (
    <div className="space-y-8">
      <Section title="Formato do Anúncio *">
        <div className={cn(
          'grid grid-cols-2 gap-5 rounded-2xl',
          showErrors && errors.creativeType && 'ring-1 ring-red-300 p-1',
        )}>
          {[
            { value: 'CAROUSEL',     emoji: '🎠', label: 'Carrossel',          desc: 'Múltiplas imagens deslizáveis em um único anúncio' },
            { value: 'SINGLE_IMAGE', emoji: '📸', label: 'Múltiplos Anúncios', desc: 'Um anúncio separado para cada imagem' },
          ].map(opt => (
            <button
              key={opt.value}
              onClick={() => updateForm({ creativeType: opt.value })}
              className={cn(
                'bg-white rounded-2xl border border-gray-100 shadow-sm p-6 text-center transition-colors',
                form.creativeType === opt.value
                  ? 'ring-2 ring-gold-premium bg-amber-50 border-gold-premium/40'
                  : 'hover:bg-gray-50'
              )}
            >
              <div className="text-4xl mb-3">{opt.emoji}</div>
              <p className="text-lg font-semibold text-gray-900">{opt.label}</p>
              <p className="text-sm text-gray-500 mt-1">{opt.desc}</p>
            </button>
          ))}
        </div>
        {showErrors && errors.creativeType && (
          <p className="text-xs text-red-600 font-medium">{errors.creativeType}</p>
        )}
      </Section>
      <Section title="Identificação">
        <div>
          <Label>Nome da campanha</Label>
          <input
            type="text"
            placeholder="Ex: Lançamento Edif. Aurora — Maio 2026"
            value={form.name}
            onChange={e => updateForm({ name: e.target.value })}
            className={cn(inputCls, 'w-full max-w-lg')}
          />
          <p className="text-xs text-gray-400 mt-1.5">Opcional. Se vazio, será gerado automaticamente.</p>
        </div>
      </Section>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   STEP 2 — TEXTO & CTA
══════════════════════════════════════════════════════════ */

function StepTextCta({ form, updateForm, autoFields, hookTextHint, isPrefilled, errors = {}, showErrors, clientId, imageCount = 0 }: any) {

  /* Carrossel: um título e uma descrição por cartão (um cartão por imagem, na ordem de seleção) */
  const isCarousel = form.creativeType === 'CAROUSEL' && imageCount > 1;
  const setCard = (i: number, patch: { headline?: string; description?: string }) => {
    const next = Array.from({ length: imageCount }).map((_, idx: number) => ({
      headline:    form.cards?.[idx]?.headline    ?? '',
      description: form.cards?.[idx]?.description ?? '',
    }));
    next[i] = { ...next[i], ...patch };
    updateForm({ cards: next });
  };

  /* Destinos cadastrados (formulários hospedados / links) para o seletor de CTA */
  const [destinos, setDestinos] = useState<any[]>([]);
  useEffect(() => {
    fetch('/api/admin/campanhas/destinos', { credentials: 'include' })
      .then(r => r.json())
      .then(d => setDestinos(Array.isArray(d?.destinos) ? d.destinos.filter((x: any) => x.is_active) : []))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-8">

      {/* Banner: texto pré-preenchido pela IA */}
      {isPrefilled && (
        <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4">
          <span className="text-lg shrink-0">✨</span>
          <div>
            <p className="text-sm font-bold text-amber-800">Texto gerado pela IA</p>
            <p className="text-xs text-amber-700 mt-0.5">
              Headline e copy foram pré-preenchidos a partir do conceito que você escolheu em <strong>Padrões Vencedores</strong>.
              Edite à vontade antes de lançar.
            </p>
          </div>
        </div>
      )}

      <Section title="Conteúdo do Anúncio">
        <div>
          <Label>Texto do Anúncio *</Label>
          <textarea
            value={form.body}
            onChange={e => updateForm({ body: e.target.value })}
            placeholder="Escreva o texto principal do seu anúncio..."
            rows={5}
            className={cn(
              inputCls, 'w-full resize-none',
              showErrors && errors.body && 'border-red-400 focus:ring-red-400',
            )}
          />
          {showErrors && errors.body && (
            <p className="text-xs text-red-600 font-medium mt-1.5">{errors.body}</p>
          )}
          {hookTextHint && (
            <div className="mt-2 flex items-start gap-2 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2">
              <span className="text-xs shrink-0 mt-0.5">🪝</span>
              <p className="text-xs text-amber-800">
                <span className="font-bold">Hook sugerido:</span>{' '}
                <span className="italic">"{hookTextHint}"</span>
                <span className="text-amber-600 ml-1">(já incluído no texto acima)</span>
              </p>
            </div>
          )}
        </div>
        <div className="max-w-lg">
          <Label>Título / Headline *</Label>
          <input
            type="text"
            value={form.headline}
            onChange={e => updateForm({ headline: e.target.value })}
            placeholder="Título curto e impactante"
            className={cn(
              inputCls, 'w-full',
              showErrors && errors.headline && 'border-red-400 focus:ring-red-400',
            )}
          />
          {showErrors && errors.headline && (
            <p className="text-xs text-red-600 font-medium mt-1.5">{errors.headline}</p>
          )}
        </div>
      </Section>

      {isCarousel && (
        <Section title={`Textos de cada cartão (${imageCount})`}>
          <p className="text-xs text-gray-500 mb-3">
            Cada cartão do carrossel tem o seu título e uma descrição opcional, na ordem em que as imagens foram escolhidas. A ordem é mantida na Meta.
          </p>
          <div className="space-y-4">
            {Array.from({ length: imageCount }).map((_, i: number) => (
              <div key={i} className="grid gap-2 md:grid-cols-2 rounded-xl border border-gray-200 p-3">
                <div className="md:col-span-2 text-xs font-semibold text-gray-600">Cartão {i + 1}</div>
                <div>
                  <Label>Título do cartão *</Label>
                  <input
                    type="text"
                    value={form.cards?.[i]?.headline ?? ''}
                    onChange={e => setCard(i, { headline: e.target.value })}
                    placeholder="Título curto deste cartão"
                    className={cn(
                      inputCls, 'w-full',
                      showErrors && errors[`cardHeadline${i}`] && 'border-red-400 focus:ring-red-400',
                    )}
                  />
                  {showErrors && errors[`cardHeadline${i}`] && (
                    <p className="text-xs text-red-600 font-medium mt-1.5">{errors[`cardHeadline${i}`]}</p>
                  )}
                </div>
                <div>
                  <Label>Descrição (opcional)</Label>
                  <input
                    type="text"
                    value={form.cards?.[i]?.description ?? ''}
                    onChange={e => setCard(i, { description: e.target.value })}
                    placeholder="Linha de apoio deste cartão"
                    className={cn(inputCls, 'w-full')}
                  />
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Chamada para Ação (CTA)">
        <div className="max-w-sm">
          <Label>Tipo de CTA</Label>
          <select
            value={form.ctaType}
            onChange={e => updateForm({ ctaType: e.target.value })}
            className={cn(inputCls, 'w-full')}
          >
            <option value="WHATSAPP_MESSAGE">WhatsApp</option>
            {destinos.map(d => (
              <option key={d.id} value={`DEST:${d.id}`}>{d.name}</option>
            ))}
          </select>
        </div>

        {form.ctaType === 'WHATSAPP_MESSAGE' ? (
          // Achado #1 (2026-10-27): deixou de ser editável aqui — o número real do clique no
          // anúncio sempre vem de WhatsAppConfig (resolvido no servidor em
          // /api/r/[trackingId]), nunca do que era digitado no wizard. Editável só vinha pra
          // confundir; agora mostra o valor REALMENTE resolvido (cliente → tenant), com link
          // direto pra onde de fato editar.
          <div className="max-w-lg">
            <div className={cn(
              'rounded-xl border p-4',
              showErrors && errors.whatsappNumber ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-gray-50',
            )}>
              <div className="flex items-center gap-2 mb-2">
                <Label className="mb-0">Número e mensagem de WhatsApp</Label>
                <AutoChip label="configurações" />
              </div>
              {autoFields.whatsappNumber ? (
                <div className="space-y-1 text-sm text-gray-700">
                  <p><span className="font-semibold">Número:</span> {autoFields.whatsappNumber}</p>
                  <p><span className="font-semibold">Mensagem padrão:</span> {autoFields.whatsappMessage}</p>
                </div>
              ) : (
                <p className="text-sm text-gray-500 italic">Nenhum número de WhatsApp configurado ainda.</p>
              )}
              <p className="text-xs text-gray-400 mt-2">
                Resolvido automaticamente das Configurações — não é editável aqui, pra sempre
                bater com o número que de verdade recebe o clique no anúncio real.{' '}
                <a
                  href={clientId ? `/admin/clientes/${clientId}/editar` : '/admin/campanhas/configuracoes'}
                  target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline"
                >
                  {clientId ? 'Editar nas configurações deste cliente' : 'Editar em Configurações'}
                </a>
              </p>
              {showErrors && errors.whatsappNumber && (
                <p className="text-xs text-red-600 font-medium mt-2">{errors.whatsappNumber}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="max-w-lg space-y-3">
            {destinos.length > 0 && (
              <div>
                <Label>Destino cadastrado</Label>
                <select
                  className={cn(inputCls, 'w-full')}
                  value=""
                  onChange={e => {
                    const d = destinos.find((x: any) => x.id === e.target.value);
                    if (d) updateForm({ linkUrl: `${window.location.origin}/l/${d.slug}` });
                  }}
                >
                  <option value="">— selecionar formulário/landing hospedado —</option>
                  {destinos.map((d: any) => (
                    <option key={d.id} value={d.id}>
                      {d.name} {d.type === 'APP_FORM' ? '(Formulário)' : d.type === 'EXTERNAL_URL' ? '(Link)' : '(WhatsApp)'}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-400 mt-1.5">
                  Destinos hospedados capturam os dados e geram leads no CRM automaticamente.{' '}
                  <a href="/admin/campanhas/destinos" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                    Gerenciar destinos
                  </a>
                </p>
              </div>
            )}
            <div>
              <Label>URL de Destino *</Label>
              <input
                type="url"
                value={form.linkUrl}
                onChange={e => updateForm({ linkUrl: e.target.value })}
                placeholder="https://seusite.com.br"
                className={cn(
                  inputCls, 'w-full',
                  showErrors && errors.linkUrl && 'border-red-400 focus:ring-red-400',
                )}
              />
              {showErrors && errors.linkUrl ? (
                <p className="text-xs text-red-600 font-medium mt-1.5">{errors.linkUrl}</p>
              ) : (
                <p className="text-[11px] text-gray-400 mt-1.5">
                  Pré-preenchido com o site da conta. Selecione um destino acima ou edite manualmente.
                </p>
              )}
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   STEP 3 — PÚBLICO
══════════════════════════════════════════════════════════ */

/**
 * Sugestão de público a partir do histórico de desempenho da própria empresa (ver
 * segmentSuggestionService). Cada campo tem Aplicar ou Manter: nada é alterado sem o clique.
 * Sem dado suficiente, o cartão mostra só o motivo; nunca bloqueia o avanço.
 */
/** Distância em km entre dois pontos (haversine). */
function kmBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Converte o nome de uma região sugerida (ex.: "Pernambuco") em um ponto com raio, usando o mesmo
 * serviço de geocodificação do seletor de localização. O raio cobre a caixa do estado/cidade,
 * limitado a 200 km (máximo do seletor). É uma aproximação: a Meta segmenta por região, o wizard
 * usa círculos — por isso o usuário vê e confirma cada região.
 */
async function geocodeRegion(name: string): Promise<any | null> {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(name + ', Brasil')}&format=json&limit=1&countrycodes=br`,
    { headers: { 'User-Agent': 'TrafegoPago/1.0' } },
  );
  const [hit] = await res.json();
  if (!hit) return null;
  const lat = parseFloat(hit.lat), lon = parseFloat(hit.lon);
  let radius = 25;
  if (Array.isArray(hit.boundingbox) && hit.boundingbox.length === 4) {
    const [south, north, west, east] = hit.boundingbox.map(parseFloat);
    radius = Math.min(200, Math.max(5, Math.round(kmBetween(lat, lon, north, east))));
    radius = Math.max(radius, Math.round(kmBetween(lat, lon, south, west)));
    radius = Math.min(200, radius);
  }
  return { id: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, latitude: lat, longitude: lon, radius };
}

function SegmentSuggestionCard({ clientId, form, updateForm }: any) {
  const [data, setData] = useState<any>(null);
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [regionNote, setRegionNote] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/campanhas/segment-suggestion?clientId=${clientId || 'own'}`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setData(null); });
    return () => { cancelled = true; };
  }, [clientId]);

  if (!data) return null;

  if (!data.ready) {
    return (
      <div className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 text-xs text-gray-500">
        <span className="font-bold text-gray-600">Sugestão de público:</span> {data.reason}
      </div>
    );
  }

  const f = data.fields || {};
  const ageLabel = f.ageMin != null ? `${f.ageMin}–${f.ageMax} anos` : null;
  const genderLabel = f.genders ? (f.genders.includes(1) ? 'Masculino' : 'Feminino') : null;
  const ageEv = data.evidence?.age || [];
  const genderEv = data.evidence?.gender || [];

  const hourLabel = f.scheduleStartHour != null ? `${f.scheduleStartHour}h–${f.scheduleEndHour}h` : null;
  const regionList: string[] = f.regions || [];

  const applyRegions = async () => {
    setBusy('region');
    setRegionNote('');
    const existing = new Set((form.locationEntries || []).map((l: any) => l.name));
    const added: any[] = [];
    let failed = 0;
    for (const name of regionList) {
      if (existing.has(name)) continue;
      try {
        const entry = await geocodeRegion(name);
        if (entry) added.push(entry); else failed++;
      } catch { failed++; }
      // Nominatim: no máximo 1 requisição por segundo.
      await new Promise(r => setTimeout(r, 1100));
    }
    updateForm({ locationEntries: [...(form.locationEntries || []), ...added] });
    setApplied(a => ({ ...a, region: true }));
    setBusy(null);
    if (failed > 0) setRegionNote(`${failed} região(ões) não foram localizadas e ficaram de fora.`);
  };

  const rows: { key: string; label: string; detail: string; apply: () => void | Promise<void> }[] = [];
  if (hourLabel) {
    rows.push({
      key: 'hour',
      label: `Horário: ${hourLabel}`,
      detail: 'Faixa de horário com CPL abaixo da média desta campanha',
      apply: () => updateForm({ scheduleMode: 'uniform', scheduleTimeSlots: [{ start: f.scheduleStartHour, end: f.scheduleEndHour }] }),
    });
  }
  if (regionList.length > 0) {
    rows.push({
      key: 'region',
      label: `Regiões: ${regionList.join(', ')}`,
      detail: 'Estados com CPL abaixo da média. Aproximado: o alcance é um círculo sobre cada região.',
      apply: applyRegions,
    });
  }
  if (ageLabel) {
    rows.push({
      key: 'age',
      label: `Idade: ${ageLabel}`,
      detail: ageEv.length ? `Faixas com CPL abaixo da média: ${ageEv.map((e: any) => e.key).join(', ')}` : '',
      apply: () => updateForm({ ageMin: f.ageMin, ageMax: f.ageMax }),
    });
  }
  if (genderLabel) {
    rows.push({
      key: 'gender',
      label: `Gênero: ${genderLabel}`,
      detail: genderEv.length ? 'Gênero com CPL abaixo da média desta campanha' : '',
      apply: () => updateForm({ genders: f.genders }),
    });
  }

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
      <p className="text-[10px] font-black uppercase tracking-widest text-amber-700 mb-1">Sugestão de público</p>
      <p className="text-xs text-gray-600 mb-4">
        Baseada no histórico de {data.windowDays} dias de {data.segmentName} ({data.totalLeads} leads). Você decide cada campo.
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-gray-500">Nenhum campo mostrou diferença real de custo por lead. Mantenha o seu público.</p>
      ) : (
        <div className="space-y-3">
          {rows.map(r => (
            <div key={r.key} className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-bold text-gray-800">{r.label}</p>
                {r.detail && <p className="text-[11px] text-gray-500">{r.detail}</p>}
              </div>
              {applied[r.key] ? (
                <span className="text-xs font-bold text-emerald-700 shrink-0">Aplicado</span>
              ) : (
                <button type="button" disabled={busy !== null}
                  onClick={async () => { await r.apply(); if (r.key !== 'region') setApplied(a => ({ ...a, [r.key]: true })); }}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-gold-premium text-navy-dark text-xs font-black disabled:opacity-50">
                  {busy === r.key ? 'Localizando…' : 'Aplicar'}
                </button>
              )}
            </div>
          ))}
          {regionNote && <p className="text-[11px] text-amber-700">{regionNote}</p>}
        </div>
      )}
    </div>
  );
}

function StepTargeting({ form, updateForm, clientId, suggestedInterests, errors = {}, showErrors }: any) {
  const [showInterests, setShowInterests] = useState(false);
  const hasInterests = form.interests.length > 0;

  // Auto-expand if there are already selected interests
  useEffect(() => {
    if (hasInterests) setShowInterests(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-8">
      <SegmentSuggestionCard clientId={clientId} form={form} updateForm={updateForm} />
      <Section title="Demográfico">
        <div className="grid grid-cols-2 gap-8">
          <div>
            <Label>Faixa Etária *</Label>
            <div className="flex items-center gap-3">
              <input type="number" value={form.ageMin}
                onChange={e => updateForm({ ageMin: parseInt(e.target.value) })}
                min={13} max={65}
                className={cn(inputCls, 'w-24', showErrors && errors.ageRange && 'border-red-400 focus:ring-red-400')} />
              <span className="text-gray-400 text-sm">até</span>
              <input type="number" value={form.ageMax}
                onChange={e => updateForm({ ageMax: parseInt(e.target.value) })}
                min={13} max={65}
                className={cn(inputCls, 'w-24', showErrors && errors.ageRange && 'border-red-400 focus:ring-red-400')} />
              <span className="text-gray-400 text-sm">anos</span>
            </div>
            {showErrors && errors.ageRange && (
              <p className="text-xs text-red-600 font-medium mt-1.5">{errors.ageRange}</p>
            )}
          </div>
          <div>
            <Label>Gênero</Label>
            <div className="flex gap-2">
              {[
                { value: [],  label: 'Todos' },
                { value: [1], label: 'Masculino' },
                { value: [2], label: 'Feminino' },
              ].map(opt => (
                <button key={opt.label} onClick={() => updateForm({ genders: opt.value })}
                  className={cn('px-5 py-2.5 rounded-xl border transition-colors text-sm font-medium',
                    JSON.stringify(form.genders) === JSON.stringify(opt.value)
                      ? 'border-gold-premium bg-amber-50 text-[#8a6f1c]'
                      : 'border-gray-200 text-gray-600 hover:text-gray-900 hover:border-gray-300'
                  )}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Section>

      <Section title="Localização">
        <LocationPicker locations={form.locationEntries} onChange={entries => updateForm({ locationEntries: entries })} />
      </Section>

      {/* ── Interesses: colapsável (impacto baixo, avançado) ── */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <button
          onClick={() => setShowInterests(v => !v)}
          className="w-full flex items-center justify-between px-6 py-4 hover:bg-gray-50 transition-all text-left"
        >
          <div>
            <p className="text-base font-semibold text-gray-900">Interesses</p>
            <p className="text-xs text-gray-400 mt-0.5">
              Segmentação por interesse — opcional, avançado
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {hasInterests && (
              <span className="text-[10px] font-black bg-indigo-100 text-indigo-700 px-2.5 py-1 rounded-full uppercase tracking-wide">
                {form.interests.length} selecionado{form.interests.length !== 1 ? 's' : ''}
              </span>
            )}
            {(suggestedInterests || []).length > 0 && !hasInterests && (
              <span className="text-[10px] font-medium text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                {(suggestedInterests || []).length} sugestão{(suggestedInterests || []).length !== 1 ? 'ões' : ''} do segmento
              </span>
            )}
            <ChevronDownIcon className={cn('h-5 w-5 text-gray-400 transition-transform duration-200', showInterests && 'rotate-180')} />
          </div>
        </button>

        {showInterests && (
          <div className="px-6 pb-6 pt-2 border-t border-gray-100">
            <div className="mb-4 bg-amber-50 border border-amber-100 rounded-xl p-3 flex items-start gap-2.5">
              <span className="shrink-0 mt-0.5">💡</span>
              <p className="text-xs text-amber-800">
                <span className="font-semibold">Interesses são opcionais e de impacto variável.</span>{' '}
                Campanhas sem interesse (broad) frequentemente superam campanhas restritas, pois o algoritmo
                do Meta tem acesso a muito mais sinais de conversão do que interesses declarados.
                Para campanhas de <strong>habitação (HOUSING)</strong>, parte do targeting por interesse é restrito por lei.
              </p>
            </div>
            <InterestsPicker
              interests={form.interests}
              onChange={interests => updateForm({ interests })}
              clientId={clientId}
              suggestedInterests={suggestedInterests || []}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   INTERESTS PICKER — Meta Targeting Search API (IDs reais)
══════════════════════════════════════════════════════════ */

interface MetaInterest {
  id: string;
  name: string;
  topic?: string;
  path?: string[];
  audienceLower?: number;
  audienceUpper?: number;
}

function formatAudienceSize(lower?: number, upper?: number): string | null {
  if (!lower) return null;
  const fmt = (n: number) =>
    n >= 1_000_000 ? `${(n / 1_000_000).toFixed(0)}M` :
    n >= 1_000     ? `${(n / 1_000).toFixed(0)}K`     : String(n);
  return upper ? `${fmt(lower)}–${fmt(upper)}` : `${fmt(lower)}+`;
}

function InterestsPicker({ interests, onChange, clientId, suggestedInterests }: {
  interests: any[];
  onChange: (v: any[]) => void;
  clientId?: string | null;
  suggestedInterests?: { id: string; name: string }[];
}) {
  const [query, setQuery]         = useState('');
  const [results, setResults]     = useState<MetaInterest[]>([]);
  const [searching, setSearching] = useState(false);
  const [apiMsg, setApiMsg]       = useState('');   // warning/error from API
  const [configured, setConfigured] = useState(true);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  async function fetchInterests(q: string) {
    if (q.trim().length < 2) { setResults([]); return; }
    setSearching(true); setApiMsg('');
    try {
      const params = new URLSearchParams({ q: q.trim() });
      if (clientId) params.append('clientId', clientId);
      const res  = await fetch(`/api/admin/campanhas/interests/search?${params}`, { credentials: 'include' });
      const data = await res.json();
      setConfigured(data.configured !== false);
      setResults(data.data || []);
      if (data.message) setApiMsg(data.message);
    } catch {
      setApiMsg('Erro de conexão ao buscar interesses.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchInterests(value), 350);
  }

  function addInterest(item: MetaInterest) {
    if (!interests.some((i: any) => i.id === item.id)) {
      onChange([...interests, { id: item.id, name: item.name }]);
    }
    setQuery(''); setResults([]);
  }

  function addCustom() {
    if (query.trim().length < 2) return;
    const id = `custom_${query.trim().toLowerCase().replace(/\s+/g, '_')}`;
    if (interests.some((i: any) => i.id === id)) return;
    onChange([...interests, { id, name: query.trim() }]);
    setQuery(''); setResults([]);
  }

  function removeInterest(id: string) { onChange(interests.filter((i: any) => i.id !== id)); }

  const filteredResults = results.filter(r => !interests.some((i: any) => i.id === r.id));
  const segmentChips = (suggestedInterests || []).filter(s => !interests.some((i: any) => i.id === s.id));

  return (
    <div className="space-y-4">

      {/* Selected chips */}
      {interests.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {interests.map((i: any) => (
            <span key={i.id}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-indigo-50 border border-indigo-200 text-sm text-indigo-700 font-medium">
              {i.name}
              <button onClick={() => removeInterest(i.id)}
                className="text-indigo-300 hover:text-indigo-600 transition-colors ml-0.5">
                <XMarkIcon className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
          <button onClick={() => onChange([])}
            className="text-xs px-3 py-1.5 rounded-full border border-dashed border-gray-200 text-gray-400 hover:text-red-500 hover:border-red-200 transition-all">
            Limpar todos
          </button>
        </div>
      )}

      {/* Segment suggestions */}
      {segmentChips.length > 0 && (
        <div>
          <p className="text-[10px] font-black text-indigo-500 uppercase tracking-widest mb-2 flex items-center gap-1">
            <BoltIcon className="h-3 w-3" /> Sugeridos para este segmento
          </p>
          <div className="flex flex-wrap gap-2">
            {segmentChips.map(item => (
              <button key={item.id} onClick={() => addInterest(item)}
                className="text-xs px-3 py-1.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 font-medium transition-all">
                + {item.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search input */}
      <div className="max-w-lg relative">
        <input
          type="text"
          value={query}
          onChange={e => handleQueryChange(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              if (filteredResults.length > 0) addInterest(filteredResults[0]);
              else if (query.trim().length >= 2) addCustom();
            }
          }}
          placeholder="Buscar interesses na Meta (ex: imóveis, fitness, viagens)..."
          className={cn(inputCls, 'w-full pr-9')}
        />
        {searching && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            <div className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </div>

      {/* Status messages */}
      {!configured && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 rounded-xl p-3">
          <span className="text-amber-500 shrink-0 mt-0.5">⚠️</span>
          <div>
            <p className="text-xs font-semibold text-amber-800">Token Meta não configurado</p>
            <p className="text-xs text-amber-700 mt-0.5">
              Configure em <a href="/admin/campanhas/configuracoes/redes" target="_blank"
                className="underline">Configurações → Redes de Anúncios</a> para buscar
              interesses reais com IDs válidos.
            </p>
          </div>
        </div>
      )}
      {configured && apiMsg && (
        <p className="text-xs text-amber-600 font-medium">⚠️ {apiMsg}</p>
      )}

      {/* Results from Meta API */}
      {query.length >= 2 && filteredResults.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
            {filteredResults.length} interesse{filteredResults.length !== 1 ? 's' : ''} encontrado{filteredResults.length !== 1 ? 's' : ''} na Meta API
          </p>
          <div className="flex flex-wrap gap-2">
            {filteredResults.map(item => {
              const audience = formatAudienceSize(item.audienceLower, item.audienceUpper);
              return (
                <button key={item.id} onClick={() => addInterest(item)}
                  className="group flex items-center gap-2 text-xs px-3 py-2 rounded-xl border border-gray-200 text-gray-700 hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50 transition-all">
                  <span>+ {item.name}</span>
                  {audience && (
                    <span className="text-[9px] font-bold text-gray-400 group-hover:text-indigo-400 bg-gray-100 group-hover:bg-indigo-100 rounded-full px-1.5 py-0.5 transition-all">
                      {audience}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-gray-400">↩ Enter para adicionar o primeiro resultado</p>
        </div>
      )}

      {/* No results + add custom */}
      {query.length >= 2 && !searching && filteredResults.length === 0 && !apiMsg && configured && (
        <div className="flex items-center gap-3">
          <button onClick={addCustom}
            className="text-xs px-3 py-2 rounded-xl border border-dashed border-indigo-300 text-indigo-600 hover:bg-indigo-50 transition-all">
            + Adicionar "{query.trim()}" como interesse livre
          </button>
          <p className="text-xs text-gray-400">Nenhum resultado na Meta API. Interesses livres não têm ID validado.</p>
        </div>
      )}

      {/* Empty state */}
      {query.length === 0 && interests.length === 0 && (
        <div className="bg-gray-50 border border-gray-100 rounded-xl p-4">
          <p className="text-xs text-gray-500 font-medium mb-1">
            💡 Os interesses são buscados diretamente na Meta API
          </p>
          <p className="text-xs text-gray-400">
            Os resultados incluem IDs reais do Meta e o tamanho estimado da audiência.
            Ex: "imóveis", "construção civil", "financiamento".
          </p>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   STEP 4 — ORÇAMENTO
══════════════════════════════════════════════════════════ */

function StepBudget({ form, updateForm, errors = {}, showErrors }: any) {
  const scheduleMode = (form.scheduleMode || 'uniform') as 'uniform' | 'perday';
  const perDaySlots  = (form.perDaySlots  || {}) as Record<number, { start: number; end: number }>;

  function switchToPerDay() {
    // Pre-fill from global slot so it feels seamless
    const globalSlot = form.scheduleTimeSlots?.[0] || { start: 0, end: 24 };
    const slots: Record<number, { start: number; end: number }> = {};
    for (let d = 0; d < 7; d++) slots[d] = { ...globalSlot };
    updateForm({ scheduleMode: 'perday', perDaySlots: slots });
  }

  function updateSlot(i: number, field: 'start' | 'end', val: number) {
    const slots = [...(form.scheduleTimeSlots as { start: number; end: number }[])];
    slots[i] = { ...slots[i], [field]: val };
    updateForm({ scheduleTimeSlots: slots });
  }

  function updatePerDay(day: number, field: 'start' | 'end', val: number) {
    updateForm({
      perDaySlots: {
        ...perDaySlots,
        [day]: { ...(perDaySlots[day] || { start: 0, end: 24 }), [field]: val },
      },
    });
  }

  function toggleDay(dayValue: number) {
    const days = form.scheduleDays.includes(dayValue)
      ? form.scheduleDays.filter((d: number) => d !== dayValue)
      : [...form.scheduleDays, dayValue];
    updateForm({ scheduleDays: days });
  }

  return (
    <div className="space-y-8">
      <Section title="Investimento">
        <div className="grid grid-cols-2 gap-8">
          <div>
            <Label>Orçamento Diário *</Label>
            <div className="flex items-center gap-2">
              <span className="text-gray-500 font-semibold text-sm">R$</span>
              <input type="number" value={form.dailyBudget}
                onChange={e => updateForm({ dailyBudget: parseFloat(e.target.value) })}
                min={1} step={1}
                className={cn(inputCls, 'w-32', showErrors && errors.dailyBudget && 'border-red-400 focus:ring-red-400')} />
              <span className="text-gray-400 text-sm">/ dia</span>
            </div>
            {showErrors && errors.dailyBudget ? (
              <p className="text-xs text-red-600 font-medium mt-1.5">{errors.dailyBudget}</p>
            ) : (
              <p className="text-xs text-gray-400 mt-1.5">
                Estimativa mensal:{' '}
                <span className="text-indigo-600 font-semibold">{formatCurrency(form.dailyBudget * 30)}</span>
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Data Início *</Label>
              <DateInputPtBR
                value={form.startTime}
                onChange={v => updateForm({ startTime: v })}
                className={cn(inputCls, 'w-full', showErrors && errors.startTime && 'border-red-400 focus:ring-red-400')}
              />
              {showErrors && errors.startTime && (
                <p className="text-xs text-red-600 font-medium mt-1.5">{errors.startTime}</p>
              )}
            </div>
            <div>
              <Label>Data Fim (opcional)</Label>
              <DateInputPtBR
                value={form.endTime}
                onChange={v => updateForm({ endTime: v })}
                className={cn(inputCls, 'w-full', showErrors && errors.endTime && 'border-red-400 focus:ring-red-400')}
              />
              {showErrors && errors.endTime && (
                <p className="text-xs text-red-600 font-medium mt-1.5">{errors.endTime}</p>
              )}
            </div>
          </div>
        </div>
      </Section>

      <Section title="Programação de Veiculação">
        {/* Mode toggle */}
        <div className="flex gap-2 mb-6">
          <button
            onClick={() => updateForm({ scheduleMode: 'uniform' })}
            className={cn(
              'flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border transition-colors',
              scheduleMode === 'uniform'
                ? 'bg-gold-premium text-navy-dark border-gold-premium'
                : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:text-gray-900'
            )}
          >
            🗓️ Mesmo horário todos os dias
          </button>
          <button
            onClick={switchToPerDay}
            className={cn(
              'flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border transition-colors',
              scheduleMode === 'perday'
                ? 'bg-gold-premium text-navy-dark border-gold-premium'
                : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:text-gray-900'
            )}
          >
            ⚙️ Personalizar por dia
          </button>
        </div>

        {showErrors && errors.scheduleDays && (
          <p className="text-xs text-red-600 font-medium -mt-3">{errors.scheduleDays}</p>
        )}

        {scheduleMode === 'uniform' ? (
          <div className="grid grid-cols-2 gap-8">
            <div>
              <Label>Dias da Semana *</Label>
              <div className="flex gap-2 flex-wrap">
                {DAYS_OF_WEEK.map(day => (
                  <button key={day.value} onClick={() => toggleDay(day.value)}
                    className={cn('w-11 h-11 rounded-xl text-sm font-semibold transition-colors',
                      form.scheduleDays.includes(day.value)
                        ? 'bg-gold-premium text-navy-dark'
                        : 'bg-gray-100 text-gray-600 border border-gray-200 hover:border-gray-300'
                    )}>
                    {day.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label>Horários de Veiculação</Label>
              <div className="space-y-3">
                {(form.scheduleTimeSlots as { start: number; end: number }[]).map((slot, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <input type="number" value={slot.start}
                      onChange={e => updateSlot(i, 'start', parseInt(e.target.value))}
                      min={0} max={23} className={cn(inputCls, 'w-20 text-center')} />
                    <span className="text-gray-400 text-sm">h até</span>
                    <input type="number" value={slot.end}
                      onChange={e => updateSlot(i, 'end', parseInt(e.target.value))}
                      min={0} max={23} className={cn(inputCls, 'w-20 text-center')} />
                    <span className="text-gray-400 text-sm">h</span>
                    {form.scheduleTimeSlots.length > 1 && (
                      <button
                        onClick={() => updateForm({ scheduleTimeSlots: form.scheduleTimeSlots.filter((_: any, idx: number) => idx !== i) })}
                        className="text-red-400 hover:text-red-600 transition-colors" title="Remover">
                        <XMarkIcon className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  onClick={() => updateForm({ scheduleTimeSlots: [...form.scheduleTimeSlots, { start: 0, end: 6 }] })}
                  className="text-sm text-indigo-600 hover:text-indigo-800 font-medium">
                  + Adicionar intervalo
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Per-day mode */
          <div className="space-y-2">
            <p className="text-xs text-gray-400 mb-3">
              Clique no dia para ativar / desativar. Defina horários individuais para cada dia.
            </p>
            {DAYS_OF_WEEK.map(day => {
              const isActive = form.scheduleDays.includes(day.value);
              const slot = perDaySlots[day.value] || { start: 0, end: 24 };
              return (
                <div key={day.value} className={cn(
                  'flex items-center gap-4 px-4 py-3 rounded-xl border transition-colors',
                  isActive ? 'border-gold-premium/30 bg-amber-50/40' : 'border-gray-100 bg-gray-50 opacity-50'
                )}>
                  <button
                    onClick={() => toggleDay(day.value)}
                    className={cn(
                      'w-12 h-10 rounded-xl text-sm font-bold shrink-0 transition-colors',
                      isActive ? 'bg-gold-premium text-navy-dark' : 'bg-gray-200 text-gray-400'
                    )}>
                    {day.label}
                  </button>
                  <div className="flex items-center gap-2">
                    <input type="number" value={slot.start} min={0} max={23} disabled={!isActive}
                      onChange={e => updatePerDay(day.value, 'start', parseInt(e.target.value))}
                      className={cn(inputCls, 'w-20 text-center disabled:opacity-40 disabled:cursor-not-allowed')} />
                    <span className="text-gray-400 text-sm">h até</span>
                    <input type="number" value={slot.end} min={0} max={23} disabled={!isActive}
                      onChange={e => updatePerDay(day.value, 'end', parseInt(e.target.value))}
                      className={cn(inputCls, 'w-20 text-center disabled:opacity-40 disabled:cursor-not-allowed')} />
                    <span className="text-gray-400 text-sm">h</span>
                  </div>
                  {!isActive && <span className="text-[10px] text-gray-400 italic">desativado</span>}
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   STEP 5 — OBJETIVO & CONVERSÃO
══════════════════════════════════════════════════════════ */

function StepObjective({ form, updateForm, autoFields, initiatives = [], temaOptions, errors = {}, showErrors }: any) {
  const effectiveSpecial = form.specialAdCategory || autoFields.specialAdCategory || 'NONE';
  const effectivePixel   = form.pixelId           || autoFields.pixelId           || '';
  const effectiveEvent   = form.customEventType   || autoFields.customEventType   || 'LEAD';
  const isAutoSpecial    = !form.specialAdCategory && !!autoFields.specialAdCategory;
  const isAutoPixel      = !form.pixelId           && !!autoFields.pixelId;
  const isAutoEvent      = !form.customEventType   && !!autoFields.customEventType;

  const SPECIAL_AD_OPTIONS = [
    { value: 'NONE',                        label: 'Nenhuma (padrão)' },
    { value: 'HOUSING',                     label: 'Habitação / Imóveis' },
    { value: 'EMPLOYMENT',                  label: 'Emprego / Vagas' },
    { value: 'CREDIT',                      label: 'Crédito' },
    { value: 'FINANCIAL_PRODUCTS_SERVICES', label: 'Serviços Financeiros' },
    { value: 'ISSUES_ELECTIONS_POLITICS',   label: 'Política / Eleições' },
  ];
  const EVENT_OPTIONS = [
    { value: 'LEAD',                  label: 'Lead / Contato' },
    { value: 'PURCHASE',              label: 'Compra / Venda' },
    { value: 'COMPLETE_REGISTRATION', label: 'Cadastro completo' },
    { value: 'ADD_TO_CART',           label: 'Adicionar ao carrinho' },
    { value: 'INITIATED_CHECKOUT',    label: 'Iniciar checkout' },
    { value: 'SCHEDULE',              label: 'Agendamento' },
    { value: 'CONTACT',               label: 'Contato' },
  ];

  return (
    <div className="space-y-8">
      <Section title="Qual o objetivo principal desta campanha?">
        <div className="grid grid-cols-2 gap-4">
          {OBJECTIVES.map(obj => (
            <button key={obj.value} onClick={() => updateForm({ objective: obj.value })}
              className={cn('bg-white rounded-2xl border border-gray-100 shadow-sm p-5 text-left transition-colors flex items-center gap-4',
                form.objective === obj.value ? 'ring-2 ring-gold-premium bg-amber-50 border-gold-premium/40' : 'hover:bg-gray-50'
              )}>
              <span className="text-3xl shrink-0">{obj.icon}</span>
              <div>
                <p className="font-semibold text-gray-900">{obj.label}</p>
                {obj.value === autoFields.objective && <AutoChip label="segmento" />}
              </div>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Rastreamento e Conversão">
        <p className="text-sm text-gray-500 -mt-2 mb-2">
          Campos com <span className="text-indigo-600 font-semibold">⚡ automático</span> são preenchidos
          a partir do segmento e das configurações da conta. Você pode sobrescrever.
        </p>
        <div className="grid grid-cols-2 gap-6">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Categoria Especial</label>
              {isAutoSpecial && <AutoChip label="segmento" />}
            </div>
            <select value={effectiveSpecial}
              onChange={e => updateForm({ specialAdCategory: e.target.value === autoFields.specialAdCategory ? '' : e.target.value })}
              className={cn(inputCls, 'w-full')}>
              {SPECIAL_AD_OPTIONS
                // Sem curadoria no segmento (só 'NONE'), oferece o catálogo completo da Meta.
                // Com curadoria, restringe às categorias que o Master liberou para o segmento.
                .filter(o => {
                  const curated = autoFields.allowedSpecialAdCategories || ['NONE'];
                  const hasCuration = curated.some((v: string) => v !== 'NONE');
                  return !hasCuration || curated.includes(o.value) || o.value === effectiveSpecial;
                })
                .map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <p className="text-[11px] text-gray-400 mt-1">Obrigatório para imóveis, emprego, crédito.</p>
          </div>
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Evento de Conversão</label>
              {isAutoEvent && <AutoChip label="segmento" />}
            </div>
            <select value={effectiveEvent}
              onChange={e => updateForm({ customEventType: e.target.value === autoFields.customEventType ? '' : e.target.value })}
              className={cn(inputCls, 'w-full')}>
              {EVENT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <p className="text-[11px] text-gray-400 mt-1">Evento do Pixel a ser otimizado.</p>
          </div>
        </div>
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <ShieldCheckIcon className="h-4 w-4 text-indigo-500" />
            <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Meta Pixel ID</label>
            {isAutoPixel && <AutoChip label="configurações" />}
          </div>
          <input type="text" value={effectivePixel}
            onChange={e => updateForm({ pixelId: e.target.value || '' })}
            placeholder={isAutoPixel ? `${autoFields.pixelId} (da conta)` : 'Ex: 876543210987654'}
            className={cn(inputCls, 'w-full max-w-sm', !effectivePixel && 'border-amber-300 focus:ring-amber-400')} />
          {!effectivePixel && (
            <p className="text-[11px] text-gray-400 mt-1">
              Sem Pixel configurado — conversões não serão rastreadas.
            </p>
          )}
        </div>
      </Section>

      {/* FASE 14/18.2 — Ângulo de comunicação declarado (opcional, dirigido por segmento) */}
      <Section title="Ângulo da comunicação">
        <p className="text-sm text-gray-500 -mt-2 mb-2">
          Obrigatório — qual a <span className="font-semibold text-gray-700">intenção estratégica</span> deste
          criativo? É isso que permite comparar quais ângulos convertem melhor.
          {autoFields?.segmentName && (
            <span className="block mt-1 text-[11px] text-indigo-500 font-medium">
              Ângulos do segmento: {autoFields.segmentName}
            </span>
          )}
        </p>
        <select
          value={form.declaredAngle || ''}
          onChange={e => updateForm({ declaredAngle: e.target.value })}
          className={cn(inputCls, 'w-full max-w-sm', errors?.declaredAngle && showErrors && 'border-red-400')}
        >
          <option value="" disabled>Selecione um ângulo</option>
          {(autoFields?.allowedAngles?.length
            ? autoFields.allowedAngles.map((o: { slug: string; label: string }) => ({ value: o.slug, label: o.label }))
            : ANGLE_OPTIONS
          ).map((o: { value: string; label: string }) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        {errors?.declaredAngle && showErrors && (
          <p className="text-xs text-red-500 mt-1">{errors.declaredAngle}</p>
        )}
      </Section>

      {/* Tema do ciclo de vendas — obrigatório e visível SOMENTE com o módulo de CRM contratado
          (sem CRM não existe conteúdo de tema, então o campo nem aparece). Os leads captados
          por esta campanha herdam o tema escolhido aqui. */}
      {temaOptions?.crmContracted && (
        <Section title="Tema do ciclo de vendas">
          <p className="text-sm text-gray-500 -mt-2 mb-2">
            Obrigatório. Os leads captados por esta campanha entram no funil deste tema.
          </p>
          <select
            value={form.temaId || ''}
            onChange={e => updateForm({ temaId: e.target.value })}
            className={cn(inputCls, 'w-full max-w-sm', showErrors && errors.temaId && 'border-red-400 focus:ring-red-400')}
          >
            <option value="">Selecione um tema…</option>
            {temaOptions.temas.map((tm: { id: number; nome: string }) => (
              <option key={tm.id} value={String(tm.id)}>{tm.nome}</option>
            ))}
          </select>
          {showErrors && errors.temaId && (
            <p className="text-xs text-red-600 font-medium mt-2">{errors.temaId}</p>
          )}
          {temaOptions.temas.length === 0 && (
            <p className="text-xs text-amber-600 mt-2">
              Nenhum tema cadastrado. Cadastre os temas em Configurações de CRM → Temas do Ciclo de Vendas.
            </p>
          )}
        </Section>
      )}

      {/* Vínculo opcional a uma Iniciativa de Marketing — agrupa a campanha sob um objetivo/budget comuns */}
      {initiatives.length > 0 && (
        <Section title="Iniciativa de Marketing">
          <p className="text-sm text-gray-500 -mt-2 mb-2">
            Opcional — vincule esta campanha a uma <span className="font-semibold text-gray-700">iniciativa</span> para
            consolidar métricas, orçamento planejado e KPI sob um objetivo comum.
          </p>
          <select
            value={form.initiativeId || ''}
            onChange={e => updateForm({ initiativeId: e.target.value })}
            className={cn(inputCls, 'w-full max-w-sm')}
          >
            <option value="">Sem iniciativa</option>
            {initiatives.map((i: { id: string; name: string; status: string }) => (
              <option key={i.id} value={i.id}>
                {i.name}{i.status === 'PLANNED' ? ' (planejada)' : ''}
              </option>
            ))}
          </select>
        </Section>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   STEP 6 — REVISÃO
══════════════════════════════════════════════════════════ */

/** Prévia de um criativo da biblioteca: vídeo (com player) ou imagem, conforme o arquivo. */
function CreativeMedia({ item, className, controls = true }: { item: { path?: string; url?: string; name?: string }; className?: string; controls?: boolean }) {
  const src = item.url || item.path || '';
  if (item.name && /\.(mp4|mov)$/i.test(item.name)) {
    return <video src={src} controls={controls} muted={!controls} preload="metadata" playsInline className={className} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={item.name || ''} className={className} />;
}

function StepReview({ form, selectedImages, autoFields, initiatives = [], destinos = [] }: any) {
  const resolveAngleLabel = (slug: string) => resolveAngleLabelFor(slug, autoFields?.allowedAngles);
  const initiativeName = form.initiativeId
    ? (initiatives.find((i: { id: string; name: string }) => i.id === form.initiativeId)?.name ?? '(vinculada)')
    : 'Sem iniciativa';
  const isCarouselReview = form.creativeType === 'CAROUSEL' && selectedImages.length > 1;
  return (
    <div className="grid gap-8 lg:grid-cols-2 items-start">
      {/* Coluna direita: criativos na ordem em que serão enviados à rede */}
      <div className="lg:order-2 lg:sticky lg:top-6 min-w-0">
      {selectedImages.length > 0 && (
        <Section title={isCarouselReview ? `Carrossel — ${selectedImages.length} cartões` : `Criativo${selectedImages.length > 1 ? 's' : ''}`}>
          {isCarouselReview ? (
            <div className="grid grid-cols-2 gap-4">
              {selectedImages.map((img: { path?: string; url?: string; name?: string }, i: number) => (
                <div key={i} className="min-w-0 rounded-xl border border-gray-200 bg-white overflow-hidden">
                  <div className="relative">
                    <CreativeMedia item={img} className="w-full aspect-[4/5] object-cover" />
                    <span className="absolute top-2 left-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-black text-white">{i + 1}/{selectedImages.length}</span>
                  </div>
                  <div className="p-3 space-y-1">
                    <p className="text-xs font-bold text-gray-900 truncate">{form.cards?.[i]?.headline || form.headline || '(sem título)'}</p>
                    {form.cards?.[i]?.description && <p className="text-[11px] text-gray-500 line-clamp-2">{form.cards[i].description}</p>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              {selectedImages.map((img: { path?: string; url?: string; name?: string }, i: number) => (
                <div key={i} className="rounded-xl border border-gray-200 bg-white overflow-hidden">
                  <CreativeMedia item={img} className="w-full aspect-square object-cover" />
                  {img.name && <p className="px-3 py-2 text-[11px] text-gray-500 truncate">{img.name}</p>}
                </div>
              ))}
            </div>
          )}
        </Section>
      )}
      </div>

      {/* Coluna esquerda: resumo e confirmação */}
      <div className="space-y-8 min-w-0 lg:order-1">
      <Section title="Resumo da Campanha">
        <div className="divide-y divide-gray-100">
          <Row label="Criativos"   value={(() => {
            const videos = selectedImages.filter((s: { name?: string }) => /\.(mp4|mov)$/i.test(s.name || '')).length;
            const images = selectedImages.length - videos;
            const parts = [images > 0 && `${images} imagem(ns)`, videos > 0 && `${videos} vídeo(s)`].filter(Boolean);
            const kind = form.creativeType === 'CAROUSEL' ? 'Carrossel' : selectedImages.length === 0 ? 'Sem criativo' : 'Simples';
            return `${parts.join(' e ') || '0 criativos'} — ${kind}`;
          })()} />
          <Row label="Texto"       value={form.body || '(não informado)'} />
          <Row label="CTA"         value={
            form.ctaType === 'WHATSAPP_MESSAGE'
              ? 'WhatsApp'
              : (destinos.find((d: any) => `DEST:${d.id}` === form.ctaType)?.name || form.ctaType)
          } />
          {form.ctaType === 'WHATSAPP_MESSAGE' && <Row label="WhatsApp" value={autoFields.whatsappNumber || '(não configurado)'} />}
          <Row label="Público"     value={`${form.ageMin}–${form.ageMax} anos, ${form.genders.length === 0 ? 'Todos' : form.genders.includes(1) ? 'Masculino' : 'Feminino'}`} />
          <Row label="Localização" value={form.locationEntries.length === 0 ? 'Brasil inteiro' : form.locationEntries.map((l: LocationEntry) => `${l.name} (${l.radius}km)`).join('; ')} />
          <Row label="Interesses"  value={form.interests.length === 0 ? '(nenhum selecionado)' : form.interests.map((i: any) => i.name).join(', ')} />
          <Row label="Orçamento"   value={`${formatCurrency(form.dailyBudget)} / dia (${formatCurrency(form.dailyBudget * 30)} / mês)`} />
          <Row label="Período"     value={`${form.startTime} ${form.endTime ? `até ${form.endTime}` : '(sem data fim)'}`} />
          <Row label="Dias"        value={form.scheduleDays.map((d: number) => DAYS_OF_WEEK[d]?.label).join(', ')} />
          <Row label="Horários"    value={form.scheduleTimeSlots.map((s: any) => `${s.start}h — ${s.end}h`).join(', ')} />
          <Row label="Objetivo"    value={OBJECTIVES.find(o => o.value === form.objective)?.label || form.objective} />
          <Row label="Ângulo"      value={form.declaredAngle ? (resolveAngleLabel(form.declaredAngle) ?? form.declaredAngle) : 'IA infere'} />
          {form.initiativeId && <Row label="Iniciativa" value={initiativeName} />}
        </div>
      </Section>
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3">
        <svg className="w-5 h-5 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <p className="text-sm text-amber-800">
          <span className="font-bold">Salvar</span> deixa a campanha PAUSADA até você ativá-la.{' '}
          <span className="font-bold">Lançar campanha</span> começa a veicular e gastar verba imediatamente no {networkLabel(form.networkCode)}.
        </p>
      </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-start py-3">
      <span className="text-sm font-medium text-gray-400 w-32 shrink-0">{label}</span>
      <span className="text-sm text-gray-900 text-right flex-1">{value}</span>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   TELA DE CONFIRMAÇÃO PÓS-LANÇAMENTO
   ──────────────────────────────────────────────────────────
   Substitui o antigo "cria e navega embora na hora" — quando o ângulo foi deixado pra IA
   decidir, tenta mostrar o que ela de fato inferiu (a análise de Visão já roda em segundo
   plano desde o upload do criativo, bem antes deste ponto, então costuma já ter terminado ou
   estar perto disso). Nunca bloqueia o lançamento em si — a campanha já foi criada antes desta
   tela aparecer — e nunca finge um resultado que ainda não chegou: sem terminar dentro da
   janela de espera, diz isso com honestidade e aponta pra onde conferir depois.
══════════════════════════════════════════════════════════ */
const ANGLE_POLL_INTERVAL_MS = 2000;
const ANGLE_POLL_MAX_ATTEMPTS = 5; // ~10s de espera no total — best-effort, não um SLA

type AnglePollState =
  | { phase: 'skipped' }                                  // ângulo já era conhecido (declarado pelo usuário)
  | { phase: 'no-creative' }                               // nenhum criativo anexado — nada pra IA analisar
  | { phase: 'polling' }
  | { phase: 'resolved'; label: string; partial: boolean } // achou ângulo (de todos ou só parte dos criativos)
  | { phase: 'no-match' }                                  // análise terminou mas nenhum ângulo bateu na taxonomia
  | { phase: 'timeout' };                                  // ainda processando depois da janela de espera

function LaunchSuccessScreen({
  assetIds,
  declaredAngle,
  launchNow,
  allowedAngles,
  onContinue,
}: {
  assetIds: string[];
  declaredAngle: string;
  launchNow: boolean;
  allowedAngles?: { slug: string; label: string }[];
  onContinue: () => void;
}) {
  const [poll, setPoll] = useState<AnglePollState>(() => {
    if (declaredAngle) return { phase: 'skipped' };
    if (assetIds.length === 0) return { phase: 'no-creative' };
    return { phase: 'polling' };
  });

  useEffect(() => {
    if (poll.phase !== 'polling') return;
    let cancelled = false;
    let attempt = 0;

    async function tick() {
      attempt += 1;
      try {
        const assets = await getCreativeAnalysisByIds(assetIds);
        if (cancelled) return;

        const finished = assets.filter(a => a.analysis_status === 'done' || a.analysis_status === 'failed');
        const allFinished = finished.length >= assetIds.length;

        // Conta ocorrências de cada ângulo não-nulo já resolvido — mesmo com análise ainda
        // em andamento pra alguns criativos, um resultado parcial já é mais útil que silêncio.
        const counts = new Map<string, number>();
        for (const a of assets) {
          if (a.angle) counts.set(a.angle, (counts.get(a.angle) || 0) + 1);
        }
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];

        if (top) {
          if (cancelled) return;
          setPoll({
            phase: 'resolved',
            label: resolveAngleLabelFor(top[0], allowedAngles) || top[0],
            partial: !allFinished,
          });
          return;
        }

        if (allFinished) {
          if (!cancelled) setPoll({ phase: 'no-match' });
          return;
        }

        if (attempt >= ANGLE_POLL_MAX_ATTEMPTS) {
          if (!cancelled) setPoll({ phase: 'timeout' });
          return;
        }

        setTimeout(tick, ANGLE_POLL_INTERVAL_MS);
      } catch {
        // Falha de rede ao consultar o status — não é motivo pra travar a tela nem fingir
        // resultado; mesma mensagem honesta do timeout.
        if (!cancelled) setPoll({ phase: 'timeout' });
      }
    }

    tick();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll.phase]);

  const declaredLabel = declaredAngle ? resolveAngleLabelFor(declaredAngle, allowedAngles) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-dark/60 backdrop-blur-sm p-6">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-8 pt-8 pb-6 text-center">
          <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-4">
            <CheckCircleIcon className="h-8 w-8 text-emerald-600" />
          </div>
          <h3 className="text-xl font-black text-gray-900">Campanha criada!</h3>
          <p className="text-sm text-gray-500 mt-1">
            {launchNow ? (
              <>Lançada com status <span className="font-bold text-gray-700">ATIVA</span> — a veiculação começa agora.</>
            ) : (
              <>Salva com status <span className="font-bold text-gray-700">PAUSADA</span> — ative pelo painel ou no gerenciador de anúncios quando estiver pronto.</>
            )}
          </p>
        </div>

        <div className="mx-8 mb-8 rounded-xl border border-gray-100 bg-gray-50 p-5">
          {declaredLabel ? (
            <div className="flex items-start gap-3">
              <ShieldCheckIcon className="h-5 w-5 text-indigo-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ângulo da comunicação</p>
                <p className="text-sm font-bold text-gray-900 mt-0.5">Você escolheu: {declaredLabel}</p>
              </div>
            </div>
          ) : poll.phase === 'no-creative' ? (
            <div className="flex items-start gap-3">
              <SparklesIcon className="h-5 w-5 text-gray-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ângulo da comunicação</p>
                <p className="text-sm text-gray-600 mt-0.5">
                  Sem criativo anexado — não há imagem pra IA analisar. Você pode declarar o ângulo manualmente depois, editando a campanha.
                </p>
              </div>
            </div>
          ) : poll.phase === 'polling' ? (
            <div className="flex items-start gap-3">
              <span className="h-5 w-5 rounded-full border-2 border-indigo-200 border-t-indigo-500 animate-spin shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ângulo da comunicação</p>
                <p className="text-sm text-gray-600 mt-0.5">A IA está analisando o criativo pra inferir o ângulo…</p>
              </div>
            </div>
          ) : poll.phase === 'resolved' ? (
            <div className="flex items-start gap-3">
              <SparklesIcon className="h-5 w-5 text-gold-premium shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ângulo da comunicação</p>
                <p className="text-sm font-bold text-gray-900 mt-0.5">🤖 Ângulo inferido: {poll.label}</p>
                {poll.partial && (
                  <p className="text-xs text-gray-400 mt-1">Baseado nos criativos já analisados — os demais ainda estão em processamento.</p>
                )}
              </div>
            </div>
          ) : poll.phase === 'no-match' ? (
            <div className="flex items-start gap-3">
              <SparklesIcon className="h-5 w-5 text-gray-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ângulo da comunicação</p>
                <p className="text-sm text-gray-600 mt-0.5">
                  A IA analisou o criativo, mas não identificou um ângulo claro dentro da taxonomia do segmento. Você pode declarar um manualmente editando a campanha.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3">
              <ClockIcon className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ângulo da comunicação</p>
                <p className="text-sm text-gray-600 mt-0.5">
                  A IA ainda está analisando — confira o resultado em alguns minutos em{' '}
                  <a href="/admin/campanhas/portfolio/cross-insights" className="font-bold text-indigo-600 hover:underline">
                    Portfólio → Performance por Ângulo
                  </a>.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="px-8 pb-8">
          <button
            onClick={onContinue}
            className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-black uppercase tracking-widest text-navy-dark bg-gold-premium hover:bg-gold transition-colors"
          >
            Continuar
            <ArrowRightIcon className="h-4 w-4" />
          </button>
        </div>
      </motion.div>
    </div>
  );
}
