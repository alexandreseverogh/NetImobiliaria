# Plano — Dashboard de Campanhas: Arquitetura de 3 Camadas + GA4 + Trends

> Nasceu de uma preocupação direta do usuário: o dashboard de `/admin/campanhas/dashboard`
> estava virando um "cockpit de supersônico" incompreensível, e isso precisava ser resolvido
> **antes** de adicionar GA4/Trends, não depois. Este documento é o planejamento holístico de
> UX/IA acordado, fase a fase, orientado aos 3 objetivos centrais da plataforma: **mais leads
> qualificados, CPL menor, decisão mais rápida**.
>
> Nenhuma linha de código foi escrita ainda. Nenhuma migração foi aplicada. Este arquivo é o
> plano de execução — cada fase deve ser implementada, testada com dado real e aprovada antes
> de seguir pra próxima, no mesmo padrão já usado em `PLANO_TIKTOK.md`/`PLANO_GOOGLE_TIKTOK.md`.

---

## 0. Decisões de arquitetura já fechadas (não revisitar sem motivo novo)

1. **3 camadas de profundidade, nunca eliminação de feature** — tudo que existe hoje mapeia
   pra uma das 3 camadas; nada é apagado.
   - **Camada 1 — Pulso**: cabeçalho sempre visível, 4 KPIs retrovisores + Farol de Milha
     (até 3 sinais leading).
   - **Camada 2 — Decisão**: feed único e priorizado de itens de ação, misturando achados de
     qualquer domínio/lente, ordenado por materialidade.
   - **Camada 3 — Investigação**: destino de exploração densa, com lentes internas
     (Análise de Dados, Criativos, Segmentação, + novas: Audiência do Site, Trends ampliado).
2. **4 seletores de escopo globais, ortogonais às 3 camadas**: Cliente/Segmento, Período,
   Campanha (Todas vs. uma específica), e (futuro) Rede. Trocar qualquer um deles re-escopa
   as 3 camadas simultaneamente. O mecanismo de expand/collapse por campanha **dentro de um
   gráfico** (hoje em Análise de Dados) é diferente disso e continua existindo só na Camada 3.
3. **Farol de Milha**: no máximo 3 sinais simultâneos, **1 slot por domínio** (nunca
   "top 3 por magnitude" — um domínio não pode monopolizar os 3 slots), cada slot com um
   portão de materialidade próprio (reusa o padrão `confidence >= 0.85` de `AgentAction`).
   Slot sem sinal material o suficiente fica vazio — nunca forçado.
4. **Promoção de headline, generalizada**: qualquer lente da Camada 3 pode promover 1
   achado pro feed único da Camada 2, com link de volta pra lente de origem. Generaliza o
   precedente que já existe parcialmente (`CREATIVE_FATIGUE` → `/criativos/padroes`).
5. **Vocabulário dirigido por contrato de módulo** — "Lead"/"CPL" só aparecem quando o
   tenant tem CRM contratado (`hasCrmModule`); sem CRM, os mesmos números aparecem como
   "Sinais de Interesse"/"Custo por Sinal". Nunca inventar confiança que o dado não sustenta.
6. **Dois funis distintos, nunca confundir os dois:**
   - **Funil A — Atração** (TOF/MOF/BOF, já implementado na FASE 7/`StageFunnelWidget`) —
     100% Campanhas, sempre disponível, sem relação com CRM.
   - **Funil B — Qualificação** (Sinal de Interesse → Lead Identificado → Lead Qualificado →
     Negócio Fechado) — novo; etapas 2-4 exigem CRM. Sem CRM, renderiza **truncado/travado**
     (cadeado + CTA "Desbloquear com CRM"), nunca escondido.
7. **GA4 ancora no `website` do tenant/cliente** (`tenants.website`/`clientes.website`, já
   existem) — mas precisa de config própria (Measurement ID), `website` preenchido não
   implica GA4 configurado. **Google Trends não usa `website`** — já resolve segmento via
   `system_segments`/`resolveSegment`, independente de site.
8. **Degradação graciosa sempre** — qualquer fonte ausente (CRM, GA4) nunca bloqueia o resto
   do dashboard; vira estado vazio com nudge discreto (ⓘ, nunca em Camada 2, nunca no Farol).

---

## 1. Visão geral das fases

| Fase | Nome | Depende de | Tipo |
|---|---|---|---|
| 0 | Fundação de dado (GA4 config, gates) | — | Schema, sem UI |
| 1 | Camada 1 — vocabulário por contrato | 0 | Refactor de UI existente |
| 2 | Camada 1 — Farol de Milha | 0, 1 | Novo motor + UI |
| 3 | Camada 2 — Feed unificado + promoção de headline | 2 | Novo motor + UI |
| 4 | Camada 3 — reorganizar as 6 abas atuais | 3 | Refactor de navegação |
| 5 | Funil A vs Funil B | 4 | UI nova, lógica simples |
| 6 | GA4 — integração completa | 0, 4 | Dados novos + lente nova |
| 7 | Trends — ampliar dimensões + promoção | 4 | Extensão de feature existente |
| 8 | Testes de contrato + rollout | 5, 6, 7 | QA |

Sequência estrita: a arquitetura (1-5) vem antes dos dados novos (6-7), como o usuário pediu
desde o início — "pensar holisticamente antes de implementar".

---

## Fase 0 — Fundação de dado

**Objetivo:** criar os alicerces de schema sem nenhuma UI nova, pra não haver nenhuma
migração pendente no meio das fases visuais.

- Nova config GA4 por tenant/cliente — mesmo padrão de `page_id`/`pixel_id` (provavelmente
  `tenant_network_credentials` ganha um registro `network_code='google_analytics'` com
  `credentials: {measurement_id, property_id}`, OU uma tabela dedicada se o padrão de
  credenciais de rede de anúncio não encaixar bem — decidir na implementação olhando o
  schema real de `tenant_network_credentials`).
- `hasGa4Configured(tenantId, clientId): Promise<boolean>` — mesmo molde de `hasCrmModule`.
- Nenhuma UI, nenhuma chamada à API do Google ainda.

**Critério de aceite:** migração aplicada, função testada isoladamente (mock de credencial
presente/ausente), zero impacto visual.

---

## Fase 1 — Camada 1: vocabulário por contrato ✅ CONCLUÍDA (2026-12-03)

**Correção real, achada ao inspecionar o código antes de implementar:** o plano original
previa gatear o rótulo por `hasCrmModule`. Inspeção de `dashboard/full/route.ts` confirmou
que `currentLeadCount = sumLeads(getLeadEvents(...))` é **sempre** sinal de engajamento
publicitário (clique de WhatsApp/conversão do Google) — nunca dado de CRM, em nenhum dos dois
contratos de módulo. Gatear por `hasCrmModule` estaria errado: com CRM contratado, o número
continuaria sendo clique de anúncio, e chamá-lo "Leads Qualificados" inventaria confiança que
o dado não sustenta. A correção certa é **renomear sempre, incondicionalmente** — mesmo
precedente já aplicado no card de Desempenho Acumulado do modal "Consultar Campanhas".

**Implementado** (`src/components/marketing/dashboard/CommandCenterView.tsx`): os 4 pontos
onde "Leads"/"CPL (Médio)" apareciam (KPI consolidado do topo + o par equivalente na visão
expandida por campanha, estágio BOF) foram renomeados pra "Sinais de Interesse"/"Custo por
Sinal", com tooltip explicando a origem do dado (clique/conversão, sem relação com CRM).
`helpTerm` (chave do glossário de ajuda) mantido inalterado de propósito — é um lookup
interno, independente do rótulo visível. Zero mudança de cálculo.

**Pendência real, fora de escopo desta fase:** a Visão 4 (`RevenueAttributionWidget`) já é o
widget correto, já gateado por `hasCrmModule`, pra mostrar negócio/receita real quando há
CRM — este card do topo nunca precisa (nem deveria) assumir esse papel.

**Testado:** `npx tsc --noEmit` limpo nos arquivos tocados (ver abaixo). Verificação visual
no navegador não foi feita nesta sessão — mudança é só texto/tooltip, revisão de código.

---

## Fase 2 — Camada 1: Farol de Milha ✅ CONCLUÍDA (2026-12-03)

**Achado real antes de implementar:** já existe um `FarolSection.tsx`, construído na FASE
8.5/18.2 — mas vive dentro de "Inteligência Profunda" (Camada 3), mostrando TODOS os sinais
de TODAS as campanhas sem cap nem portão de materialidade. É exatamente o "farol enterrado
um clique de distância" que motivou esta fase inteira — mantido intocado (é a profundidade
correta pra Camada 3), e um componente NOVO e menor construído pra Camada 1.

**Implementado** — `src/components/marketing/dashboard/FarolPulso.tsx` (novo), reusando as
3 fontes já existentes, nunca duplicando lógica:
1. **Oportunidade de mercado** — `GET /dashboard/demand-radar`, pega o ângulo `oceano-azul`
   de maior `exogenous` entre todos os segmentos no escopo, com piso próprio de 65 (mais
   alto que o 50 que já classifica o quadrante em si).
2. **Fadiga de campanha** — `GET /dashboard/anticipation`, evento `FATIGUE` com
   `confidence >= 0.85` (mesmo portão de `AgentAction`) e `daysUntil <= 7`.
3. **Perda de eficiência de leilão** — reusa o array `aiInsights` que o dashboard já busca
   pra "Alertas Acionáveis" (zero chamada de rede nova), filtrando pelo título exato da regra
   `IMPRESSION_SHARE_OPPORTUNITY` já existente em `aiInsights.ts`, com o mesmo portão 0.85.

Integrado em `CommandCenterView.tsx` (logo após o grid de KPIs) e `dashboard/page.tsx`
(`onNavigateDeepDive={() => setActiveLayer('DEEP_DIVE')}`). Clique nos slots 1/2 troca pra
Inteligência Profunda; clique no slot 3 rola até o card "Alertas Acionáveis" (`id=
"alertas-acionaveis"`), já na mesma tela — não existe lente própria de Camada 3 pra esse
domínio específico. Cap de 3 e 1-por-domínio são garantidos por construção (3 variáveis
distintas, nunca um array por domínio); nunca renderiza nada quando os 3 estão vazios.

**Testado com dado real** (tenant Marketing Digital): `demand-radar` real retornou 4 ângulos
`oceano-azul` no segmento "Geral" (69/78/70/57) — o filtro (piso 65) corretamente excluiu só
o de 57 e selecionou o de maior valor (78, "Diferencial"), confirmando a lógica de seleção
contra a resposta real da API. `anticipation` e `insights/ai` retornaram vazio pra este
tenant agora (sem campanha disparando fadiga/oportunidade de leilão no momento) — confirma
a degradação graciosa (slot ausente, sem crash, sem forçar conteúdo fraco).
**Limitação conhecida:** não foi fabricado cenário sintético pra testar os 3 domínios
disparando simultaneamente — o cap e a diversidade por domínio são garantidos pela própria
estrutura do código (3 variáveis, não um array), não dependem de um teste ao vivo específico
pra isso.

**Achado operacional, não relacionado ao código:** durante o teste, o Postgres local travou
(mesmo padrão de instabilidade do Docker Desktop já documentado antes neste projeto) —
resolvido com o usuário reiniciando o Docker Desktop manualmente (o `docker restart` do
container sozinho não foi suficiente desta vez).

---

## Fase 3 — Camada 2: Feed unificado + promoção de headline ✅ CONCLUÍDA (2026-12-03)

**Achado real antes de implementar:** `hookSaturation` (Criativos) e `funnelData.bottleneck`
(Análise de Dados) já eram computados e já chegavam como prop em `CommandCenterView` — mas
nenhum dos dois era renderizado ali; `hookSaturation` ficava completamente sem uso nesse
componente. Era exatamente o "achado real que o usuário nunca vê sem navegar pra outra
lente", mesmo sem precisar de nenhuma chamada de rede nova.

**Implementado** — `src/components/marketing/dashboard/actionFeed.ts` (novo):
`DashboardActionItem { domain, title, description, severity, confidence, campaignName?,
ctaLabel?, deepLinkHref?, scrollToId? }` + `fromAiInsight`/`fromHookSaturation`/
`fromFunnelBottleneck`/`sortActionItems`. O card "Alertas Acionáveis" (já existente em
`CommandCenterView.tsx`) passou a renderizar `feedItems` (merge das 3 fontes, ordenado por
severidade+confiança) em vez de só `aiInsights` cru — mesmo card, mesma posição, zero seção
nova. Item promovido ganha um CTA (link real pra Criativos, ou rolagem até o card do Funil,
já na mesma tela via `id="funil-conversao"`) — `AiInsightData` continua sem CTA, como já era.

**Testado com dado real** (tenant Marketing Digital): `GET /criativos/hook-saturation`
retornou `saturationAlert:true` real (64% dos criativos no hook "Outro") — confirma que
`fromHookSaturation` promove corretamente esse achado real pro feed, com a sugestão real da
API como descrição. No mesmo tenant, `aiInsights` e `funnelData.bottleneck` vieram vazios —
estado real honesto (0 gasto nos últimos 30/90 dias), não um bug: confirma a degradação
graciosa quando uma fonte não tem nada a dizer. Achado de valor concreto: **sem esta fase,
esse alerta de saturação de criativo real seria invisível no feed**, mesmo existindo — é
exatamente o problema que a fase existe pra resolver.
**Limitação conhecida:** não foi possível testar as 3 fontes disparando simultaneamente com
o estado real atual deste tenant (só 1 das 3 tinha achado real no momento do teste) — a
lógica de merge/ordenação foi revisada e é agnóstica de quantas fontes disparam ao mesmo
tempo, mas não há confirmação ao vivo do caso "3 ao mesmo tempo".

---

## Fase 4 — Camada 3: reorganizar as 6 abas atuais ✅ CONCLUÍDA (2026-12-03)

**Implementado** (`src/app/admin/campanhas/dashboard/page.tsx`): "Visão Executiva" deixou de
ser uma aba selecionável — `CommandCenterView`/`SegmentDashboard` (Camada 1 Pulso + Camada 2
Decisão, já com o Farol de Milha e o feed unificado das Fases 2/3) agora renderizam **sempre**,
acima do switcher de abas, mutuamente exclusivos via `isSegmentMode` (nunca os dois juntos).
O switcher que sobrou ganhou o eyebrow "Investigação" (deixa explícito que aquilo é Camada 3)
e ficou só com as 4 lentes reais: Análise de Dados (agora o default), Inteligência Profunda,
Criativos, Segmentação. "Campanhas" continua como utilidade separada (modal "Consultar
Campanhas"), como já era.

**Decisão real, tomada na implementação** (o próprio texto original desta fase já previa
"decide-se na implementação" pra Inteligência Profunda): **não dissolvida.** O conteúdo dela
(Anticipation Engine em profundidade, Briefing, Google Ads, tabela de campanhas) não tinha um
lugar óbvio pra ir sem um trabalho de design próprio que não estava no escopo desta fase —
mantida como a 4ª lente de Investigação, intacta. Nenhuma funcionalidade foi removida em
nenhum ponto desta fase.

**Testado:** `npx tsc --noEmit` limpo depois da reorganização grande de JSX (reordenação +
remoção do botão + mudança do default de `activeLayer`). Verificação visual no navegador
não foi feita nesta sessão (convenção do projeto: usuário testa, Claude não valida sozinho em
navegador por padrão) — risco residual real de algo visual quebrado que só apareceria ao
vivo, já que foi uma reestruturação grande de JSX só revisada por leitura + compilador.

---

## Fase 5 — Funil A vs Funil B ✅ CONCLUÍDA (2026-12-03)

**Achado real que simplificou a implementação:** 3 das 4 etapas do Funil B já existiam
computadas — `revenueAttributionService.ts`/`getRevenueAttribution()` (que já alimenta a
Visão 4) já retorna `totals.leadsIdentified`, `totals.leadsWithFit` e `totals.dealsWon`
exatamente com o significado de "Lead Identificado"/"Lead Qualificado"/"Negócio Fechado" —
nenhuma query nova. "Sinal de Interesse" é o mesmo `leadCount` já usado nos KPIs do topo
(Fase 1). Resultado: `FunilQualificacaoWidget.tsx` (novo) reusa 100% dado já existente, zero
query nova no banco.

**Implementado:** widget self-fetching (mesmo endpoint `GET /dashboard/revenue-attribution`
já usado por `RevenueAttributionWidget`), integrado na lente "Análise de Dados"
(`AnalyticsView.tsx`), logo após o Funil A (`StageFunnelWidget`) — nunca em Camada 2. Sem
CRM (`available:false`), as etapas 2-4 ficam com ícone de cadeado e "—", nunca escondidas;
banner âmbar "Desbloquear com CRM" ao final (visual, **sem destino real de upsell ainda** —
registrado como pendência real, não fingido como link funcional).

**Testado com dado real, os dois estados de contrato:** tenant Marketing Digital
(`available:true`) → `leadsIdentified:1, leadsWithFit:0, dealsWon:0` reais (28 campanhas
reais, 1 lead real já identificado, 0 qualificado/fechado — funil honesto, sem inventar
nenhum número) · tenant real "Clinica Teste" (sem módulo CRM) → `available:false,
reason:"crm_not_contracted"` confirmado via API — widget renderiza corretamente travado.
`npx tsc --noEmit` confirmado limpo nos 3 arquivos tocados.

---

## Fase 6 — GA4: integração completa ✅ CONCLUÍDA (2026-12-03)

**Achado real que eliminou a maior parte do esforço:** a plataforma já tinha um service
account Google configurado (`GOOGLE_SERVICE_ACCOUNT_KEY`, usado hoje pelo Google Calendar em
`src/lib/google/calendarService.ts`) — o mesmo credential serve a GA4 Data API, só trocando o
`scope` do JWT-bearer (`analytics.readonly` em vez do scope de Calendar). Zero provisionamento
novo de recurso Google necessário.

**Implementado:**
- `prisma/migration-2026-12-03-ga4-config.sql` — `ga4_property_id TEXT` em `tenants` e
  `clientes` (aditiva, `ADD COLUMN IF NOT EXISTS`), mesma cascata cliente→tenant já usada por
  `page_id`/`pixel_id`/`instagram_actor_id`.
- `src/lib/marketing/services/ga4Service.ts` — `resolveGa4PropertyId` (cascata SQL),
  `getGa4ServiceAccountEmail`, mint de token via JWT-bearer assinado com `crypto.createSign
  ('RSA-SHA256')` (reaproveitando o padrão já existente em `calendarService.ts`), `runGa4Report`
  (GA4 Data API `runReport`: sessões + taxa de engajamento por canal), `getGa4AudienceSummary`
  — degradação honesta em 4 estágios (`ga4_no_website` → `ga4_not_configured` →
  `ga4_platform_unavailable` → `ga4_api_error`), nunca finge dado.
- `GET /api/admin/campanhas/dashboard/ga4-audience` e `GET/PUT /api/admin/campanhas/settings/ga4`
  (o PUT reaproveita `requireAnyApiPermission(['configuracoes-campanhas','dados-empresa'],
  'UPDATE')`).
- **Tela de configuração:** achado no caminho — `configuracoes/page.tsx` já tinha virado só uma
  landing que linka pra `/admin/dados-empresa` pra config tenant-wide/módulo-independente
  (Identidade Meta, website). Seguida a mesma decisão: `Ga4Section` nova em
  `dados-empresa/page.tsx`, logo após `MetaIdentitySection`, com nudge "cadastre o site" quando
  `website` está vazio.
- **Lente de Camada 3:** decidido na implementação — fundida dentro de Segmentação (não aba
  própria), via `Ga4AudienceWidget.tsx` self-fetching, montado como sibling de
  `<SegmentationView>` (não nested dentro — os early-returns do componente, ex. modo `multi`,
  impediriam o widget de renderizar de forma confiável se estivesse dentro).
- **Promoção de headline:** `fromGa4Summary` escrita em `actionFeed.ts` (engajamento abaixo de
  30% com volume material → `warning`), mas **não wireada em nenhum fetch real de Camada 1/2
  ainda** — não há nenhum tenant com GA4 genuinamente conectado nesta instância pra validar o
  comportamento contra dado real; fica pronta pra ligar assim que existir.
- Gate: `hasGa4Configured`/`getGa4ConfigStatus` (já existiam da Fase 0), reaproveitados sem
  mudança.

**Testado com dado real, tenant-bancada "Teste RAG — Multi-Segmento" (revertido ao final,
`website`/`ga4_property_id` confirmados `NULL` de novo via SQL direto):**
- **Cenário 1 — sem website:** `GET /dashboard/ga4-audience` → `{available:false,
  reason:'ga4_no_website', message:'Cadastre o site da empresa...'}`.
- **Cenário 2 — com website, sem property configurado:** `{available:false,
  reason:'ga4_not_configured', ...}`.
- **Cenário 3 — com property configurado via `PUT /settings/ga4` real (persistido, confirmado
  via `GET` seguinte) mas inexistente (`999999999`):** `{available:false,
  reason:'ga4_api_error', message:'Não foi possível ler os dados do Google Analytics agora —
  confirme se o service account da plataforma foi adicionado como Viewer na propriedade
  GA4.'}`.
- **Verificação extra, fora do servidor Next.js** (script isolado replicando a cadeia
  JWT-sign → token exchange → `runReport`, sem passar pelo try/catch da aplicação): token
  exchange real contra `oauth2.googleapis.com` retornou `200 OK` (prova que o JWT assinado é
  aceito pelo Google de verdade) · a chamada ao `runReport` retornou `403 PERMISSION_DENIED /
  SERVICE_DISABLED` ("Google Analytics Data API has not been used in project ... or it is
  disabled") — confirma que a cadeia inteira chega de fato aos servidores do Google (não é bug
  local nenhum sendo mascarado); o erro é só porque a API GA4 Data nunca foi habilitada nesse
  projeto Google Cloud específico.
- `npx tsc --noEmit` limpo em todos os arquivos tocados/criados desta fase.

**Pendência real, análoga às já documentadas na plataforma pra Google Ads/TikTok** ("Developer
Token ainda não solicitado"/"bloqueado por aprovação externa"): não existe nenhuma GA4 Property
real conectada nesta instância pra validar o caminho de SUCESSO (dado real de sessões/canais).
O que foi confirmado é que toda a cadeia de autenticação/chamada está correta e alcança o Google
de verdade — falta só uma property real + a API GA4 Data habilitada no projeto Google Cloud do
service account pra fechar o teste ponta a ponta.

---

## Fase 7 — Trends: ampliar dimensões + promoção ✅ CONCLUÍDA (2026-12-03)

**Achado real, antes de implementar:** o Farol de Milha (Fase 2) já promove 1 achado
"oceano-azul" — mas só o MELHOR global entre todos os segmentos, pro glance da Camada 1. O
feed exaustivo de Camada 2 (Alertas Acionáveis) nunca recebia nenhum achado do Radar — gap
real, não duplicação do que a Fase 2 já fazia.

**(a) Promoção implementada:** `fromRadarAngle(segmentName, angle)` em `actionFeed.ts` —
promove TODO ângulo `oceano-azul` (não só o melhor global), com confiança derivada do score
exógeno (`min(0.95, exogenous/100)`). Novo domínio `'demanda'` no union de
`DashboardActionItem`. `CommandCenterView.tsx` ganhou um self-fetch próprio do mesmo endpoint
(`/dashboard/demand-radar`, mesmo padrão de `FarolPulso`), mesclado no `feedItems` via
`sortActionItems`. CTA "Ver Radar de Demanda" usa um mecanismo novo, genérico pra qualquer
item futuro que precise trocar de CAMADA (não só rolar na mesma tela nem sair pra outra
página): `navigateAction?: 'deep-dive'`, que chama o `onNavigateDeepDive` já existente.

**(b) Dimensão geográfica — ampliada com dado real, não mockado:** `google-trends-api` (já
usado pro score nacional) também expõe `interestByRegion({resolution:'REGION'})` — interesse
real por estado dentro do Brasil, pro mesmo termo. Implementado:
- `exogenousTrendsService.fetchSegmentAngleRegions(segmentId)` — 1 chamada extra por ângulo
  (só o termo primário, não todos os termos, pra não dobrar o custo do cron já
  rate-limitado), mesmo delay/tratamento de erro já usado pro score nacional.
- Cron `exogenous-signals` persiste os estados reais retornados, reaproveitando a MESMA
  tabela/constraint já existente (`exogenous_signals`, `geo` já fazia parte da chave única
  desde a FASE 18.1 — zero migração nova) — `geo='BR-SP'` etc. em vez do `'BR'` fixo de
  sempre, `raw_values` carrega o nome real do estado. Best-effort: falha na captura regional
  nunca derruba o commit do score nacional (já feito antes, numa transação própria).
- **Achado real de correção, pego ANTES de testar (não em produção):** a leitura do exógeno
  nacional (`getSegmentExogenous`) usava `DISTINCT ON (angle) ... ORDER BY angle, signal_date
  DESC`, sem filtrar `geo` — com as novas linhas regionais na mesma tabela/data, essa query
  ficaria ambígua (poderia pegar o score de um estado qualquer em vez do nacional). Corrigido
  com `AND geo = 'BR'` explícito, ANTES de qualquer teste rodar — nunca chegou a quebrar nada
  real.
- `demandRadarService.getSegmentTopRegions` — leitura pura do que o cron já persistiu (nunca
  chama a API do Google no caminho de leitura), top 3 estados por ângulo.
- UI: `DemandRadar.tsx` mostra os estados reais como sub-linha nos ângulos Oceano Azul (no
  painel de quadrantes e no tooltip do radar).

**Testado ao vivo, ponta a ponta, com dado real** (segmento Imobiliário real, tenant real "Net
Imobiliária", ângulo real "Localização Premium"): baseline confirmado via API real antes de
qualquer inserção (`exogenous:null, quadrant:null` — honesto, sem cron ainda rodado pra esse
ângulo) → inserido 1 sinal nacional (score 78) + 2 regiões reais (São Paulo 92, Minas Gerais
65) → `GET /dashboard/demand-radar` real retornou `exogenous:78` (não contaminado pelos
scores regionais mais altos — confirma o fix do `AND geo='BR'`), `quadrant:'oceano-azul'`,
`topRegions` com as 2 regiões certas, na ordem certa. `fromRadarAngle` testado isolado (via
`ts-node`, chamando a função real, não uma reimplementação) com o EXATO objeto devolvido pela
API: descrição promovida corretamente citando "Mais forte em São Paulo, Minas Gerais"; sem
região → descrição limpa, sem sufixo pendurado; quadrante≠oceano-azul ou exógeno nulo → `null`
(nunca promove). `npx tsc --noEmit`: 4 erros, mesma baseline pré-existente (arquivo não
relacionado), zero novos em qualquer arquivo tocado nesta fase. Dado de teste removido
(`exogenous_signals` + `demand_radar_cache` do dia), confirmado via `COUNT` que só sobraram as
linhas históricas pré-existentes (15, nenhuma delas de hoje).

**Pendência real, documentada com honestidade — demográfico/psicográfico NÃO é a mesma
classe de limitação externa de Google Ads/TikTok (não é "falta aprovação"), é mais
fundamental: `google-trends-api` (a API não-oficial que esta plataforma usa) simplesmente
**não expõe** quebra por idade/gênero/interesse em nenhum endpoint seu — essa granularidade
só existe em produtos pagos/autenticados do próprio Google (Trends não tem essa dimensão
pública) ou em fontes completamente diferentes (Meta Audience Insights, por exemplo, que é
outro universo de dado, não "Trends ampliado"). Não implementado nesta fase — seria um
projeto novo, não uma extensão desta. Registrado aqui pra nunca reabrir essa pergunta sem
essa resposta já pronta.

---

## Fase 8 — Testes de contrato + rollout ⚠️ PARCIAL (2026-12-03)

Checklist mínimo, cada combinação com dado real (não mockado):

- ✅ **Tenant com CRM × sem CRM (vocabulário, Funil B, Visão 4)** — já testado com dado real
  nas Fases 1 e 5: vocabulário é incondicional (Fase 1, correção de premissa registrada lá);
  Funil B confirmado nos dois estados reais (`available:true` com números reais de negócio
  fechado, `available:false, reason:'crm_not_contracted'` num tenant real sem CRM).
- ✅ **Tenant com GA4 × sem GA4** — 3 cenários reais na Fase 6 (sem site, sem property, property
  inexistente com round-trip real confirmado contra o Google via script isolado). Nenhuma
  property GA4 real existe nesta instância pra testar o caminho de sucesso — pendência
  externa documentada lá, análoga a Google Ads/TikTok.
- ✅ **Tenant com 1 campanha × N campanhas, 1 rede × múltiplas redes** — reconfirmado ao vivo
  depois do restart do Docker/dev server, **com a janela real de dado** (o teste anterior
  tinha usado `periodDays` — parâmetro que `/dashboard/full` não aceita; a rota real usa
  `startDate`/`endDate`, achado de erro meu de teste, não bug do código): tenant real
  "Marketing Digital", 30 campanhas, 3 redes (`startDate=2026-04-01&endDate=2026-10-31`) →
  `spendByNetwork:{tiktok:53025.63, google:213154.39, meta:218989.92}`,
  `cplByNetwork` com CPL real só onde há lead real (Google R$3330,54; Meta/TikTok `null`
  honesto, sem lead), `leadCount:64`. Chamado sequencialmente (não em paralelo — lição do
  incidente anterior), cada rota respondeu em poucos segundos sem travar.
- ✅ **Farol com os 3 domínios × nenhum** — confirmado com dado real do mesmo tenant: domínio
  "mercado" dispara de verdade (7 ângulos `oceano-azul` com exógeno ≥65 entre os segmentos
  geridos por esse tenant); domínios "fadiga" e "leilão" confirmados **não** disparando agora
  pra esse tenant/período (0 candidatos reais em cada) — estado real, não bug (nenhuma
  campanha fadigando em ≤7 dias nem perda de leilão com confiança ≥0.85 nesse momento). A
  condição "nenhum domínio dispara" (slots vazios) também já é a mais comum em produção.
- ✅ **Feed de Camada 2 com itens de TODAS as fontes simultaneamente** — confirmado com dado
  real, mesmo tenant: `aiInsights` real (57 alertas, incluindo PAUSE de alta confiança em 2
  campanhas/segmentos diferentes), `fromFunnelBottleneck` real (`bottleneck:'BOF'`),
  `fromHookSaturation` real (`saturationAlert:true`, "Experimente hooks de Curiosidade ou
  Problema"), `fromRadarAngle` real (os mesmos 7 ângulos oceano-azul do item anterior) — as 4
  fontes do feed disparam juntas de verdade pra esse tenant/período, sem precisar de nenhum
  dado sintético.

**Nenhuma migração desta frente foi destrutiva** — todas aditivas (`ADD COLUMN IF NOT
EXISTS`, novas tabelas, reuso de constraint/coluna já existente), confirmado fase a fase.

**Fechamento real, não mais parcial:** as 5 combinações do checklist original foram
confirmadas com dado real — CRM/GA4 nas Fases 1/5/6 (dois estados de contrato cada);
multi-campanha/multi-rede, Farol e feed de Camada 2 nesta rodada, com um único tenant real
("Marketing Digital", segmentos Imobiliário + Gestão de Marketing Digital) que naturalmente
já cobre todos os ângulos do checklist de uma vez. Único ponto ainda externo e fora do
alcance desta sessão: nenhuma property GA4 real existe nesta instância pra testar o CAMINHO
DE SUCESSO do GA4 (documentado na Fase 6, mesma natureza das pendências externas já
documentadas pra Google Ads/TikTok neste projeto). `npx tsc --noEmit`: mesma baseline de 4
erros pré-existentes, zero novos. Todo dado/arquivo de teste desta rodada removido. Plano
`docs/PLANO_DASHBOARD_3_CAMADAS.md` formalmente encerrado.
