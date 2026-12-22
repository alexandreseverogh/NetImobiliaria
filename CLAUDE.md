# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.
## ⚠️ Regra Obrigatória — Migrações entram no lote de deploy da VPS

**Toda mudança de banco (migração SQL, seed, ALTER, coluna, tabela, permissão, feature) é
registrada no lote de deploy `prisma/deploy-batch-vps-pendente.sql` no mesmo dia em que é
criada.** A VPS só recebe o que estiver nesse lote: nada é aplicado automaticamente.

- Adicionar o novo arquivo, na ordem de dependência, dentro do `BEGIN; ... COMMIT;` do lote.
- Garantir idempotência (`IF NOT EXISTS`, `ON CONFLICT`, checagens) e rodar o lote 2x no banco
  local com `ON_ERROR_STOP=1` antes de dar a tarefa por concluída.
- Atualizar o aviso "DEPLOY VPS — banco pendente" no topo de `docs/CHECKPOINT.md`.
- Nunca depender de "lembrar depois": se a mudança não está no lote, ela não existe para a VPS.

---


## ⚠️ Regra Obrigatória — Checkpoint Progressivo

Sessões podem ser interrompidas abruptamente por limite de tokens.
Para garantir retomada exata em qualquer modelo, conta ou máquina:

**ANTES de iniciar cada tarefa:**
1. Atualizar `docs/CHECKPOINT.md` — seção "Tarefa em andamento" com o que vai fazer
2. `git add docs/CHECKPOINT.md && git commit -m "checkpoint: iniciando [tarefa]" && git push`

**APÓS concluir cada tarefa:**
1. Atualizar `docs/CHECKPOINT.md` — mover para "Última tarefa concluída", atualizar "Próximos passos"
2. `git add docs/CHECKPOINT.md && git commit -m "checkpoint: concluído [tarefa]" && git push`

O hook `Stop` (`.claude/settings.json`) executa `scripts/git-checkpoint.ps1` automaticamente
ao fim de cada sessão — mas depende de Claude ter atualizado o arquivo durante a sessão.

---

## ⚠️ Regra Obrigatória — Manutenção da Documentação Viva (Docsify)

Ao criar novas funcionalidades, alterar rotas de API, adicionar modelos no Prisma ou alterar fluxos do sistema, **atualize obrigatoriamente**:
1. A documentação técnica (`docs/01_...` a `docs/10_...` ou `docs/15_...` a `docs/17_...`).
2. O manual operacional do usuário (`docs/20_...` a `docs/26_...`).
3. Registre um novo arquivo em `docs/adr/` se for uma decisão de arquitetura relevante.

---

## ⚠️ Regra Obrigatória — Múltiplas Frentes em Paralelo (Worktrees)

**Encerrada em 2026-07-19 a colaboração com o agente Antigravity** — que trabalhava em paralelo
neste repositório. Todo o trabalho dele em `feature/ag-cockpit-camadas` foi puxado (commitado +
WIP não commitado) para um worktree isolado, auditado, corrigido (vários bugs reais encontrados)
e incorporado à implementação do plano Google Ads/TikTok. O diretório principal foi limpo de
qualquer resquício não commitado dele. Detalhe completo em `docs/CHECKPOINT.md` e no histórico
de `docs/AI_SYNC.md` (mantido só como registro histórico — não é mais lido no início da sessão).

Isso **não elimina a necessidade de cuidado com múltiplas frentes** — o projeto continua com
várias frentes de trabalho em paralelo, cada uma em seu próprio `git worktree`, e é fácil uma
sessão nova perder o contexto de qual branch/worktree é o certo pra continuar uma tarefa.

**No início de TODA sessão**, antes de qualquer edição de código:
1. Rodar `git branch --show-current` e `git status --short` no diretório atual — nunca assumir
   que a branch/estado é o mesmo do início da sessão anterior.
2. Rodar `git worktree list` para ver todas as frentes ativas (a tabela abaixo é um snapshot —
   pode estar desatualizada; o comando é a fonte de verdade).
3. Confirmar que está no worktree/branch certo pra tarefa pedida antes de editar código.

**Worktrees ativos (snapshot 2026-07-19):**

| Diretório | Branch | Frente |
|-----------|--------|--------|
| `net-imobiliaria` (este) | `feature/ag-cockpit-camadas` | Diretório principal — histórico geral do projeto |
| `netimob-google` | `feature/google-ads-implementation` | Google Ads + TikTok — plano em `docs/PLANO_GOOGLE_TIKTOK.md` |
| `netimob-cherrypick` | `feature/mensageria-rag` | Mensageria M4.3 (RAG/Base de Conhecimento) — plano em `docs/PLANO_MENSAGERIA.md` |
| `netimob-imgfix` | `fix/next-image-minio-localhost` | Fix pontual — fotos de imóveis via MinIO |

**Nunca** trocar de branch (`git checkout`/`git switch`) nem rodar operações destrutivas
(`reset --hard`, `clean`, force-push) num diretório que tenha alterações não commitadas de
outra frente em andamento — preferir um `git worktree` separado pra qualquer trabalho que
precise de uma branch diferente da que já está checked-out no diretório atual.
>>>>>>> feature/ag-cockpit-camadas

---

## Documentação de referência

@docs/CHECKPOINT.md — Estado atual do projeto: última tarefa, em andamento, próximos passos.
@docs/ACCESS_CONTROL.md — Lógica completa de controle de acesso, provisionamento de features e sidebar dinâmica.
@docs/claude-memory/MEMORY.md — Índice da memória de contexto (perfil do dev, preferências de trabalho, decisões e regras de negócio acumuladas). Snapshot versionado da auto-memory do Claude — portável entre máquinas via git. Os arquivos detalhados ficam em `docs/claude-memory/`; leia sob demanda quando precisar do histórico/raciocínio por trás de uma decisão.

---

## Commands

```bash
# Desenvolvimento local (porta 3000)
npm run dev

# Build de produção
npm run build

# Lint
npm run lint

# Gerar nova senha com bcrypt
npm run generate-password

# Resetar ambiente (apaga node_modules + reinstala)
npm run clean
```

O servidor dev roda na porta `3000`. O container Docker de produção mapeia `3002 → 3000`.

---

## Infraestrutura Docker

```
netimobiliaria-db          postgres:17-alpine    localhost:15432
netimobiliaria-redis       redis:7-alpine        localhost:6380
netimobiliaria-minio       minio/minio           localhost:9000-9001
netimobiliaria-app         (prod)                localhost:3002
netimobiliaria-feed        (feed worker)
netimobiliaria-lead-worker (lead worker)
```

Acesso direto ao banco:
```bash
docker exec -i netimobiliaria-db psql -U postgres -d net_imobiliaria

# Executar arquivo SQL
docker exec -i netimobiliaria-db psql -U postgres -d net_imobiliaria < arquivo.sql
```

---

## Variáveis de Ambiente (`.env.local`)

```env
# PostgreSQL principal
DB_HOST=127.0.0.1
DB_PORT=15432
DB_NAME=net_imobiliaria
DB_USER=postgres
DB_PASSWORD=<senha>

# PostgreSQL para o módulo de campanhas (mesmo banco, schema diferente)
MARKETING_DATABASE_URL=postgresql://postgres:<senha>@127.0.0.1:15432/net_imobiliaria

# Autenticação
JWT_SECRET=<chave-hex>
JWT_EXPIRES_IN=24h

# LLM — só fallback de ÚLTIMO RECURSO (bootstrap/disaster recovery), nunca a via primária.
# ANTHROPIC_API_KEY: não é lido em nenhum caminho de chat hoje (cascata é 100% Settings/DB —
#   ver CLAUDE.md "LLM Multi-Provider"). GEMINI_API_KEY: só usado por embedText() (embeddings
#   do RAG) se nem o tenant nem a config global do Master (/admin/master/ia-plataforma →
#   "Embeddings (RAG)") tiverem chave configurada, e pela geração de Skills do Master.
ANTHROPIC_API_KEY=<chave>
GEMINI_API_KEY=<chave>

# Cron (header x-cron-secret nos endpoints /api/cron/*)
CRON_SECRET=<segredo>

# Notificações (Evolution API para WhatsApp, opcional)
EVOLUTION_API_URL=
EVOLUTION_API_KEY=
EVOLUTION_INSTANCE=trafegopago
SLACK_WEBHOOK_URL=

# Meta Marketing API (fallback global)
META_ACCESS_TOKEN=
META_AD_ACCOUNT_ID=

# Agente autônomo
AGENT_CONFIDENCE_THRESHOLD=0.85
AGENT_SYNC_SCHEDULE=0 */6 * * *
BRIEFING_MORNING_SCHEDULE=0 8 * * *
BRIEFING_CLOSING_SCHEDULE=0 18 * * *
# Piso de recência (dias) pra generateAiInsights() quando chamada sem período explícito
# (agentDecisor.ts, strategicBriefing.ts — rodam em background, sem UI por trás). Evita
# avaliar/narrar campanha morta há semanas como se fosse performance de agora.
AGENT_INSIGHT_RECENCY_DAYS=30
```

---

## Arquitetura Geral

### Next.js 14 App Router — Estrutura

```
src/
  app/
    admin/                   → Painel administrativo (CRM, imóveis, etc.)
      campanhas/             → Módulo de Tráfego Pago
        dashboard/page.tsx
        leads/page.tsx
        criativos/page.tsx
        configuracoes/page.tsx
    api/
      admin/campanhas/       → API REST do módulo de campanhas
      admin/auth/            → Login, 2FA, sessões
      agent/                 → Aprovação/rejeição de ações do agente
      cron/campanhas/        → Endpoints de agendamento (cron)
  lib/
    marketing/
      prisma.ts              → Prisma client do schema campanhasmarketingdigital
      services/              → Serviços de negócio do módulo de campanhas
    database/connection.ts   → Pool pg para o schema public
    auth/jwt-node.ts         → Verificação de token nas API routes
    marketing-api.ts         → Client-side fetch (axios) para todas as APIs de campanhas
    marketing-utils.ts       → Formatadores e constantes de UI
  components/
    marketing/               → Componentes React do módulo
      charts/                → MultiMetricChart, FunnelChart, PredictionChart
      CampaignWizard.tsx     → Wizard de criação de campanha (multi-step)
  middleware.ts              → Proteção de rotas /admin e /crm
```

### Two-Schema PostgreSQL

O banco `net_imobiliaria` tem dois schemas com responsabilidades distintas:

| Schema | Responsável por | Acesso |
|--------|----------------|--------|
| `public` | CRM, imóveis, usuários, tenants, auth, sidebar | Pool `pg` direto + Prisma padrão |
| `campanhasmarketingdigital` | Campanhas, insights, leads, briefings, agente, LLM | Prisma com PrismaPg adapter + Pool `pg` direto |

### ⚠️ CRÍTICO — Nunca executar `prisma db push`

O `prisma.config.ts` não tem schema qualifier. Executar `db push` tenta sincronizar tudo e **derrubaria tabelas de produção** (imoveis, users, leads_kanban, etc.). Toda DDL é feita com SQL direto:
```bash
docker exec -i netimobiliaria-db psql -U postgres -d net_imobiliaria < prisma/seed-xxx.sql
```

### Dois Clientes Prisma

```
@/lib/database/users.ts     → Prisma padrão (schema: public, via DATABASE_URL)
@/lib/marketing/prisma.ts   → PrismaClient + PrismaPg adapter
                               (search_path = campanhasmarketingdigital)
                               Singleton global via globalForPrisma para evitar
                               múltiplas instâncias no hot-reload do Next.js dev
```

### ⚠️ Settings — Raw SQL Obrigatório

A tabela `campanhasmarketingdigital."Settings"` usa `pool.query()` diretamente (não Prisma) para evitar cache de modelo stale em hot-reload:

```typescript
// Correto
await pool.query(
  `SELECT ... FROM campanhasmarketingdigital."Settings" WHERE tenant_id = $1::uuid`,
  [tenantId]
);

// Errado — pode falhar com modelo stale se não reiniciar o servidor
await prisma.settings.findFirst({ where: { tenantId } });
```

---

## Convenções de UI — Obrigatórias

### Datas — formato dd/mm/aaaa

**NUNCA usar `<input type="date">`** em nenhuma página da aplicação.
O input nativo exibe o formato do sistema operacional (mm/dd nos EUA) e foge do padrão brasileiro.

**SEMPRE usar o componente `<DateInputPtBR>`:**
```tsx
import DateInputPtBR from '@/components/ui/DateInputPtBR';

// value = ISO string (YYYY-MM-DD) ou ''
// onChange = recebe ISO string quando completo
<DateInputPtBR
  value={startDate}
  onChange={iso => setStartDate(iso)}
  className={inputCls}
/>
```

O componente fica em `src/components/ui/DateInputPtBR.tsx` e:
- Exibe e aceita entrada no formato `dd/mm/aaaa` com máscara automática
- Comunica com o estado em formato ISO `YYYY-MM-DD` (compatível com todos os `<input type="date">` substituídos)
- Sincroniza quando o valor externo muda (ex.: botões de período)

---

## Módulo de Tráfego Pago

### Páginas

```
/admin/campanhas/               → redirect para /dashboard
/admin/campanhas/dashboard      → KPIs, gráficos, insights IA, briefing, predições
/admin/campanhas/leads          → lista leads + filtros + gráficos
/admin/campanhas/criativos      → galeria de imagens + CampaignWizard
/admin/campanhas/configuracoes  → Meta API, WhatsApp, LLM (provider/model/key)
```

### API Routes (`/api/admin/campanhas/`)

```
settings                  GET/PUT  → Meta (public.tenants) + paths (Settings)
settings/llm              GET/PUT  → provider/model/apiKey por tenant
settings/llm/models       GET      → catálogo da tabela LlmModel
settings/llm/test         POST     → testa conexão LLM
settings/whatsapp         GET/PUT
settings/whatsapp/test-briefing  POST

campaigns                 GET/POST
campaigns/[id]/status     PATCH    → ativa/pausa
campaigns/[id]            DELETE

insights                  GET      → métricas brutas
insights/sync             POST     → sincroniza com Meta API
insights/ai               GET      → insights rule-based (sem LLM)

leads                     GET
leads/stats               GET

dashboard/full            GET      → totais, insights, leads, campanhas, funil
dashboard/predictions     GET      → série temporal + previsões lineares
dashboard/cpl             GET      → CPL por dia (spend/leads agregados por data), reutilizável

briefings                 GET/POST
briefings/latest          GET
briefings/generate        POST     → gera com LLM ou fallback rule-based

clients                   GET      → clientes do tenant (schema public)
criativos                 GET
meta/targeting/interests  GET      → Graph API
meta/targeting/locations  GET      → Graph API
```

### Criação de Campanha — Body FLAT

O `POST /campaigns` espera **corpo plano** (não nested):
```json
{
  "name": "Campanha", "objective": "OUTCOME_LEADS", "clientId": null,
  "adSetName": "Grupo", "dailyBudget": 5000, "startTime": "ISO",
  "ageMin": 25, "ageMax": 55, "genders": [1,2], "locations": [],
  "scheduleDays": [1,2,3,4,5],
  "creativeType": "IMAGE", "images": ["caminho/foto.jpg"],
  "body": "Texto", "headline": "Título", "ctaType": "WHATSAPP_MESSAGE"
}
```

### Métricas Compartilhadas — checar aqui antes de reimplementar um cálculo

Serviços de cálculo reutilizáveis do módulo, em `src/lib/marketing/services/`:

| Serviço | O que calcula | Consumido por |
|---|---|---|
| `cplTimelineService.ts` | CPL por dia (spend/leads agregados por data, ciente de rede) | `GET /dashboard/cpl` |
| `revenueAttributionService.ts` | CPA/ROAS real (negócio fechado no CRM ↔ campanha) | Visão 4 do dashboard |
| `wastedSpendService.ts` | Desperdício de verba (campanhas gastando sem retorno) | página Desperdício |

Nenhum desses tem descoberta automática — depende de olhar essa tabela antes de escrever um
cálculo novo. Ver seção "Multi-Rede" abaixo pra entender por que "lead" não é o mesmo sinal em
toda rede, algo que `cplTimelineService` já resolve e qualquer novo consumidor deve reaproveitar.

### Multi-Rede — "Lead" não é o mesmo sinal em toda rede

Cada rede de anúncio suportada tem seu próprio adapter (`src/lib/marketing/networks/factory.ts`,
`buildNetworkService`): `meta` e `google` estão implementados; `linkedin`/`tiktok` são stub
(FASE 11). YouTube não é uma rede separada — roda sob o mesmo adapter/credenciais do `google`.

Meta usa `cta_engagement` — clique de WhatsApp (`CtaInteraction.event_type='WHATSAPP_CLICK'`)
**ou** submissão de formulário (`CtaSubmission.lead_uuid IS NOT NULL AND cta_type !=
'WHATSAPP_MESSAGE'` — o CTA de um anúncio nem sempre é WhatsApp, pode redirecionar pra
`/l/{slug}`); Google Ads já retorna conversão real da própria API (`Insight.conversions`), sem
depender de nenhum dos dois. O mapeamento fica em
`src/lib/marketing/services/networkLeadSource.ts` (`LEAD_SOURCE_BY_NETWORK`) — **ao implementar
o adapter real de uma rede nova (LinkedIn/TikTok, FASE 11), adicionar 1 linha lá com o método
correto de lead daquela rede**; nenhum consumidor (CPL, dashboard, futuros relatórios) precisa
mudar.

**Cuidado ao estender:** uma resposta real de WhatsApp também grava `CtaSubmission` (via
`inboundProcessor.ts`) além do `WHATSAPP_CLICK` — por isso o filtro de submissão exclui
`cta_type='WHATSAPP_MESSAGE'` explicitamente, senão o mesmo lead conta 2x.

### Rollout de Mudança de Versão de API (Meta/Google/TikTok) — FASE 19.4

Trocar a versão de uma API de rede de anúncio (`META_API_BASE` em
`src/lib/marketing/networks/meta/metaAdsAdapter.ts`, hoje fixo em `v21.0`; ou atualizar a
dependência `google-ads-api` no `package.json`) **nunca vai direto pra produção** — a
plataforma já tem staging real e isolado (`docker-compose.vps.yml`, `staging_app`/
`staging_db`/`staging_feed`, banco/domínio próprios), então não há motivo pra pular essa etapa.
Nenhuma tabela de "tenant canário"/rollout percentual — o volume atual da plataforma não
justifica esse tipo de infraestrutura; o ambiente staging já cumpre esse papel sozinho.

**Checklist obrigatório:**
1. Trocar a versão numa branch própria (nunca direto em `main`).
2. Deploy manual em `staging`: `.github/workflows/deploy.yml` (`workflow_dispatch`, ambiente
   `staging`) → chama `scripts/vps/deploy-github.sh <branch> staging`. O próprio script já
   bloqueia promover branch≠`main` pra `producao` (passo "Validação de segurança") — impossível
   pular staging por engano.
3. Confirmar `staging_app` saudável (`docker compose ps staging_app`, o script já espera até
   90s e falha se não subir) e sem erro nos logs do 1º sync real depois do deploy.
4. Confirmar 1 sincronização real de campanha de teste — via `GET /api/agent/tick` (heartbeat,
   `AgentHeartbeat.success`) ou aguardando o próximo ciclo automático do `agentMonitor.ts`
   (default 6h em staging também) e conferindo `Insight`/`AgentAction` gerados sem erro pra
   uma campanha de teste conhecida.
5. Só então: merge da branch pra `main` → deploy manual ambiente `producao`.

Ver "Arquitetura de Cron Jobs" (seção anterior) pra entender quais crons rodam automaticamente
em cada ambiente antes de confiar só no passo 4 — `staging_feed`/`staging_app` já sobem com os
mesmos 2 mecanismos de `producao`.

**Dependabot** (`.github/dependabot.yml`, FASE 19.6) abre PR semanal só pra `google-ads-api` —
a única dependência de rede versionada via SDK — nunca automerged. Todo PR dele passa pelo
mesmo checklist acima antes de merge, exatamente como uma troca manual de versão.

### Contratação de Rede por Tenant — cada rede é cobrada separadamente

Modelo de negócio: uma empresa pode não ter contratado uma rede de anúncio específica (ex.:
contratou só Meta, não TikTok). Isso é distinto de "conectado" (tem credencial configurada) —
uma empresa pode ter contratado mas não ter conectado ainda, ou (antes desta feature) estar
vendo redes que nunca pagou.

Reaproveita o sistema genérico de provisionamento já usado por todo o resto da plataforma
(`system_features` + `tenant_feature_overrides`, ver `docs/ACCESS_CONTROL.md`) em vez de colunas
soltas em `tenants` — decisão deliberada pra não duplicar o mecanismo. 3 features sem `url`
própria (não são página, são toggle de capacidade): `campanhas-rede-meta`,
`campanhas-rede-google`, `campanhas-rede-tiktok` — habilitadas por tenant em
`/admin/master/provisioning`, dentro do módulo "Gestão de Campanhas de Marketing Digital".
Master (`is_system_role`) bypassa o gate (vê tudo como contratado, mesmo padrão de
`get_sidebar_menu_for_user`).

`GET /api/admin/campanhas/configuracoes/redes` calcula `contracted` por rede via
`LEFT JOIN tenant_feature_overrides` (slug = `'campanhas-rede-' || code`) e é o único ponto de
verdade — tanto a tela de Configurações → Redes quanto o step "Rede de Anúncios" do
`CampaignWizard.tsx` e os 2 botões de rede em `/admin/campanhas/nova` (Meta/TikTok separados,
mais o botão dedicado do Google AI Max) leem esse mesmo campo. Prioridade de estado num card:
`!supported` ("Em breve") → `!contracted` ("Não contratado") → `!connected` ("Não conectado") →
"Conectado". Ver `prisma/migration-2026-07-28-network-provisioning.sql`.

---

## Multi-Tenant e Filtro de Clientes

Todos os dados têm `tenant_id`. O `tenantId` vem do JWT cookie `admin_auth_token` via `getTokenPayload(request)`.

### ClientId Filter (já implementado no backend)

O tenant gerencia campanhas **próprias** e de seus **clientes**. O parâmetro `clientId`:
- Ausente → retorna tudo (próprias + clientes)
- `own` → apenas campanhas sem clientId (próprias do tenant)
- `<uuid>` → apenas campanhas daquele cliente

Implementado nas APIs: `campaigns`, `insights`, `leads`, `leads/stats`, `dashboard/full`, `dashboard/predictions`, `insights/ai`, `briefings`. O tipo `ClientFilter = string | 'own' | undefined` está em `marketing-api.ts`.

### Seletor de Cliente nas UIs — ✅ concluído

Todas as páginas do módulo com dado por-cliente já usam `ClientSelector`/`useClientSelector`
(`src/components/marketing/ClientSelector.tsx`): `dashboard`, `leads`, `criativos`,
`criativos/padroes`, `iniciativas`, `desperdicio`, `portfolio`, `auditoria`, `publicacoes`,
`cta-analytics`. Páginas sem seletor são assim por design (config global/tenant, fila de
aprovação já agrupada por cliente, comparação cross-cliente por segmento, ou o picker
próprio do `CampaignWizard` pra escolher o destino de uma campanha nova).

---

## LLM Multi-Provider

### Factory (`src/lib/marketing/services/llmClient.ts`)

```typescript
interface LlmClient { provider: string; model: string; complete(prompt, maxTokens?): Promise<string> }
getLlmClient(tenantId?: string | null, clientId?: string | null): Promise<LlmClient>
getLlmClientForCampaigns(): Promise<LlmClient>
```

**`getLlmClient(tenantId, clientId)`** (CRM/Mensageria) — cascata de 4 camadas, 100% banco, sem
nenhum fallback de env var no caminho de chat: cliente (`Settings` com `tenant_id+client_id`) →
tenant (`Settings` com `client_id IS NULL`) → default do Master pro segmento resolvido → linha
global do Master (`tenant_id IS NULL AND segment_id IS NULL`). Se `provider='anthropic'` e
nenhuma camada tiver chave, cai no campo legado `public.tenants.anthropic_api_key` (coluna, não
env var) como último recurso. Sem chave em lugar nenhum: lança erro explícito — **nunca** lê
`ANTHROPIC_API_KEY`/`GEMINI_API_KEY` do `.env` neste caminho (correção de doc desatualizada:
uma versão anterior desta seção dizia "fallback: `ANTHROPIC_API_KEY` do env", o que não é mais
verdade no código).

**`getLlmClientForCampaigns()`** (todo recurso de IA de Campanhas — briefings, agente decisor,
classificação de ângulo, análise de criativos) — **sempre** a linha global
(`Settings WHERE tenant_id IS NULL`), de propósito, sem cascata nenhuma (decisão de 2026-05-28:
modelo único pra toda a plataforma). Configurado via `/admin/master/ia-plataforma` → aba
"Configuração IA". Sem chave válida ali: lança erro explícito, também sem fallback de env.

`anthropic` usa `@anthropic-ai/sdk` nativo; todo outro provider usa o `openai` SDK com
`baseURL` lido da tabela `LlmModel`.

### Catálogo `campanhasmarketingdigital."LlmModel"` — 100% banco, zero hardcode

A lista de providers/modelos que aparece nos dropdowns (`/admin/master/ia-plataforma` → aba
"Configuração IA", e a aba "Catálogo de Modelos" na mesma tela) é lida de
`GET /api/admin/campanhas/settings/llm/models`, que faz `SELECT * FROM LlmModel WHERE
is_active = true` — **nenhum array fixo no componente React**. A aba "Catálogo de Modelos"
já tem CRUD completo (criar/editar/ativar-desativar/excluir) pelo Master, sem precisar de SQL:

```sql
-- Alternativa via SQL direto (equivalente ao botão "Novo Modelo" da UI)
INSERT INTO campanhasmarketingdigital."LlmModel"
  (id, provider, provider_label, model_id, model_label, base_url,
   quality_score, is_free, context_window, is_recommended, sort_order)
VALUES (gen_random_uuid(), 'groq', 'Groq', 'llama-3.1-70b-versatile',
        'LLaMA 3.1 70B', 'https://api.groq.com/openai/v1', 4, false, 128000, false, 1);
```

Providers ativos (23 modelos): `anthropic`, `openai`, `gemini`, `groq`, `deepseek`, `openrouter`, `kimi`, `qwen`.

### Embeddings (RAG — Base de Conhecimento da Mensageria)

`embedText(text, tenantId?)` em `llmClient.ts` — modelo **fixo** em `gemini-embedding-001`
(768 dimensões), de propósito: a coluna `vector(768)` do schema de `knowledge_chunks` está
acoplada a essa dimensão — trocar de modelo exigiria migração de schema + reprocessar todo
embedding já gerado, não é uma escolha livre de dropdown como o modelo de chat. Só a **chave**
é configurável, numa cascata de 3 níveis (migrada do `.env` pra UI em 2026-10-15):
1. Chave própria do tenant (`Settings` com `provider='gemini'`, já existia).
2. Chave global do Master — `Settings.embeddingApiKey` (linha `tenant_id IS NULL`), configurada
   em `/admin/master/ia-plataforma` → painel "Embeddings (RAG)".
3. `GEMINI_API_KEY` do `.env` — **último recurso de segurança** (bootstrap/disaster recovery),
   nunca a via primária.

---

## Agente Autônomo

```
agentMonitor.ts (cron a cada 6h — ver "Arquitetura de Cron Jobs" abaixo)
  → syncMetrics()              puxa métricas de todos os tenants ativos do Meta API
  → runDecisor(tenantId)       para cada tenant:
      → generateAiInsights()   regras determinísticas (sem LLM)
      → confidence >= 0.85?    filtra
      → enrichWithClaude()     melhora descrição com LLM
      → cria AgentAction
      → DEFENSIVE (PAUSE/DOWNSCALE/ADD_NEGATIVE_KEYWORD) → PENDING_EXECUTION → executa direto,
        sem aprovação (ação que reduz risco/gasto — protege primeiro, notifica depois no digest)
      → OFFENSIVE (SCALE/REFRESH_CREATIVE/ADJUST_AUDIENCE/REALLOCATE_BUDGET) → PENDING_APPROVAL
        → notifica WhatsApp com link + PIN de 6 dígitos (ação que aumenta gasto/risco — exige
        confirmação humana antes)
      → demais tipos (ALERT/OPTIMIZE) → NOTIFIED → só aparecem no digest, sem ação nem aprovação
  → runNegationAgent(tenantId) para cada tenant (A6 — negativação de termo de busca do Google)
  → runReallocationAgent(tenantId) para cada tenant (T4 — motor de realocação cross-rede,
    docs/PLANO_TIKTOK.md §8) → digestItems → notifyDigest, quando há proposta nova
```

`DEFENSIVE_TYPES`/`OFFENSIVE_TYPES` em `agentDecisor.ts` são as listas reais que decidem o
`status` inicial da `AgentAction` — confirmado ao vivo em 2026-07-27 (Trilha C, ver
`docs/TESTE_RIGOROSO_LEADEVENTS_2026-07-22.md`): PAUSE virou `EXECUTED` na hora, SCALE ficou
`PENDING_APPROVAL` com PIN.

Aprovação via links: `GET /api/agent/approve/[id]` e `GET /api/agent/reject/[id]` (sem JWT, autenticados pelo UUID da ação, retornam HTML).

Cron endpoints de Campanhas (header `x-cron-secret`) — ver "Arquitetura de Cron Jobs" abaixo
pra saber qual deles é chamado automaticamente e qual é fallback manual/externo:
- `POST /api/cron/campanhas/sync` → **fallback manual** (o mesmo ciclo já roda sozinho, ver
  acima); útil pra forçar um ciclo fora da janela de 6h ou testar sem esperar.
- `POST /api/cron/campanhas/briefing` → **fallback manual** (idem — briefing matinal/fechamento
  já roda sozinho dentro do mesmo ciclo do `agentMonitor.ts`).
- `POST /api/cron/campanhas/realloc-measure` → **agendado**, mede D+14 as realocações de verba
  `EXECUTED` (grava `actual_lead_gain`/`verdict` em `BudgetReallocation`), alimenta o circuit
  breaker — docs/PLANO_TIKTOK.md §8.4. Diário, 07:00.

---

## Arquitetura de Cron Jobs — 2 mecanismos, nunca um 3º

**Regra permanente, achada e corrigida em 2026-09-04 (nenhum deploy real de Campanhas/CRM/
Mensageria tinha sido feito até então — corrigido antes do 1º deploy, não depois de um
incidente):** existiam 3 mecanismos paralelos de agendamento, sem coordenação entre si — um
deles (crontab do sistema operacional do host, configurado por `scripts/vps/deploy-github.sh`)
já estava com 3 das 5 rotas mortas (renomeadas em sessões anteriores sem atualizar o script) e
duplicava trabalho que os outros 2 já cobriam. Removido. **A partir de agora, só existem 2
mecanismos legítimos — nunca adicionar um 3º sem revisar esta seção primeiro:**

1. **`scripts/feed-cron-scheduler.js`** — processo Node persistente (`node-cron`). Desde 2026-11-18
   roda em **dois containers** a partir da mesma imagem (`Dockerfile.feed`), separados pela
   variável `CRON_GROUP` para que uma falha de um não derrube o outro:
   - `prod_feed` / `staging_feed` → `CRON_GROUP=news`: só a coleta de notícias (feed-sync, 03h).
     Depende de fontes externas e do LibreTranslate. Falha aqui não afeta negócio.
   - `prod_cron` / `staging_cron` → `CRON_GROUP=business`: os 14 jobs de mensageria, CRM e
     campanhas (fila de webhook a cada minuto, SLA, transbordo, agentes, auditorias, etc.).
     **Crítico:** um deploy precisa subir este container também (`scripts/deploy.sh` e
     `scripts/vps/deploy-github.sh` já incluem).
   - `CRON_GROUP` ausente = `all` (todos os jobs num processo; uso de desenvolvimento).
   Chama rotas HTTP via
   `fetch` com header `x-cron-secret`, contra `prod_app`/`staging_app` (endereço interno do
   Docker network). 16 jobs hoje (+ mensageria-jobs-drain 1/min, mensageria-alerts 5/5min e mensageria-housekeeping diário 04h30, escala E3–E6): feed-sync (diário 03h), transbordo (5/5min), audit-monthly
   (1º dia do mês), audit-weekly (domingo), realloc-measure (diário 07h), organic-publish
   (5/5min), mensageria/sla-check (5/5min), crm/agentes-scan (5/5min), crm/score-recalibration
   (diário 04h), crm/pendencia-reconciliar (diário 03h30), network-healthcheck (hora em hora,
   FASE 19.3), audiences-refresh (diário 07h30, Tier 3 "Loop do ICP" — mantém Custom Audience/
   Lookalike da Meta atualizadas sem intervenção humana, nunca toca em campanha real),
   exogenous-signals (diário 06h), agent-expire (hora em hora, 15min deslocado).
2. **`src/instrumentation.ts` → `agentMonitor.ts` (`startAgentMonitor`)** — roda DENTRO do
   próprio processo do Next.js (`prod_app`/`staging_app`), via `node-cron` em memória,
   disparado 1x quando o servidor sobe (hook oficial `register()` do Next.js). Legítimo aqui
   porque `prod_app`/`staging_app` são processos `next start` de longa duração em Docker —
   **não** serverless (o cenário que motivou o endpoint `/api/agent/tick`, FASE 15, nunca se
   aplicou de fato a este deploy). 3 jobs: sync completo (`AGENT_SYNC_SCHEDULE`, default 6h —
   `syncMetrics`+`runDecisor`+`runNegationAgent`+`runReallocationAgent`+`notifyDigest`),
   briefing matinal (`BRIEFING_MORNING_SCHEDULE`, default 08h), briefing fechamento
   (`BRIEFING_CLOSING_SCHEDULE`, default 18h).

**Ao adicionar um cron novo:** decidir entre os dois só pela pergunta "esse trabalho já vive
dentro de um serviço que o `agentMonitor.ts` já orquestra, ou é independente (feed, CRM,
mensageria, redes de anúncio)?" — trabalho relacionado ao ciclo de sync/decisor/negativação/
realocação/briefing entra no mecanismo 2 (evita 2ª chamada redundante às APIs de anúncio);
qualquer outra coisa (novo módulo, nova varredura, novo canário) entra no mecanismo 1, seguindo
o padrão já usado pelos 13 jobs de lá — nunca crontab do sistema operacional do host.

---

## Insights de IA (Rule-Based, sem LLM)

`aiInsights.ts` avalia as últimas 14 entradas de `Insight` por campanha:

| Tipo | Condição |
|------|----------|
| `PAUSE` | CTR < 1% por ≥ 3 dias, ou gasto > R$50 sem leads |
| `SCALE` | leads > 5 e CTR > 2% |
| `ALERT` | frequência > 3, ou CPC com tendência de alta ≥ 15% |
| `OPTIMIZE` | CPL > R$20 com pelo menos 1 lead |

CTR armazenado como **percentual** (ex: `1.8` = 1.8%), CPC e spend em **reais**. Tendência calculada comparando metade recente vs. metade antiga do histórico (últimos 14 dias).

Visualizados no Dashboard em **"Insights da IA"** (cards coloridos) e **"Briefing Estratégico AI"** (gerado por LLM com fallback rule-based).

---

## Autenticação

Cookie `admin_auth_token` com JWT (24h). O middleware verifica apenas o formato (3 partes); a expiração real é verificada por `verifyTokenNode()` em cada API route.

Gerar token manualmente para testes (Node.js):
```javascript
const jwt = require('jsonwebtoken');
const token = jwt.sign({
  userId: '<uuid>', username: 'admmd', tenantId: '<uuid-tenant>',
  role_name: 'ADMIN', role_level: 99, is_system_role: true,
  permissoes: {}, auditConfigs: []
}, process.env.JWT_SECRET, { expiresIn: '24h' });
```

Tenant de desenvolvimento: `efbf62cf-9e28-4b31-a4f6-82a037412353` (Marketing Digital, user `admmd`).

---

## Dados de Demonstração

```bash
# 5 campanhas com 44 dias de histórico + 785 leads (dispara todos os tipos de insight)
docker exec -i netimobiliaria-db psql -U postgres -d net_imobiliaria < prisma/seed-demo-campaigns.sql

# 23 modelos LLM em 8 providers
docker exec -i netimobiliaria-db psql -U postgres -d net_imobiliaria < prisma/seed-llm-models.sql
```

O seed é **idempotente** — pode ser re-executado sem duplicar dados.

---

## Sidebar (Menu Lateral)

O menu é dinâmico, lido de `public.sidebar_menu_items`. Módulo de Tráfego Pago (IDs 110–114, `order_index: 14`):

```sql
-- Para adicionar novos itens:
INSERT INTO public.sidebar_menu_items (name, icon_name, url, parent_id, order_index, is_active)
VALUES ('Nova Página', 'IconName', '/admin/campanhas/nova', 110, 5, true);
```

---

## Pendências e Próximos Passos

### 1. Redesign Premium — Ativar skill `impeccable` — ✅ concluído no escopo já pedido (2026-07-28)

`dashboard/page.tsx`, `configuracoes/page.tsx`, `CampaignWizard.tsx`, `criativos/page.tsx` e
`leads/page.tsx` — mais os componentes efetivamente compartilhados entre essas telas
(`ClientSelector.tsx`, `SegmentSelector.tsx`, `CampanhasModal.tsx`, `LocationPicker.tsx`,
`WinningAngleChip.tsx`, `KpiCard.tsx`, `StageFunnelWidget.tsx`, `TrackingHealthWidget.tsx`,
`CampaignMapWidget.tsx`) — tiveram o sistema de cor corrigido (indigo-600 genérico → acento
âmbar `#c5a028`/`#020c1b` do `PRODUCT.md`/`DESIGN.md` deste projeto, anel de foco fixo
`#2563eb`, ambos hoje via tokens nomeados `gold-premium`/`navy-dark`/`blue-600` do
`tailwind.config.js`) — passe estreito, uma checkpoint por tela/grupo com aprovação do usuário.
`DashboardHelpModal.tsx` foi avaliado e mantido intocado de propósito (identidade visual
própria e coerente do recurso de Ajuda, não indigo-por-omissão). Detalhe completo em
`docs/CHECKPOINT.md`.

**Ainda pendente, só se pedido:** as ~13 páginas do módulo que nunca entraram no escopo desta
frente (`aprovacoes`, `auditoria`, `desperdicio`, `destinos`, `iniciativas` — 3 arquivos —,
`mecanismos`, `portfolio` — 2 arquivos —, `publicacoes`, `configuracoes/redes`) — ainda com
indigo genérico, nunca avaliadas.

### 1b. Redesign Premium — módulo de CRM — 📋 planejado, aguardando avanço de funcionalidades

O Redesign Premium (sistema "Painel de Missão" — âmbar `#c5a028`/navy `#020c1b`, anel de foco
fixo `#2563eb`, tokens `gold-premium`/`navy-dark`/`blue-600`) **nunca foi aplicado ao módulo de
CRM** — só cobriu Campanhas de Marketing Digital até aqui. Levantamento real feito em
2026-08-03 (`docs/CHECKPOINT.md`), confirmando 14 telas/componentes, **0 já migrados**:

| Arquivo | Situação |
|---|---|
| `src/app/crm/page.tsx` | indigo genérico (1 ocorrência) |
| `src/app/crm/kanban/page.tsx` | indigo genérico — a mais suja, 11 ocorrências, misturado com blue/amber/rose/emerald sem lógica de marca |
| `src/app/crm/leads/page.tsx` | indigo genérico (2) |
| `src/app/crm/config/ia/page.tsx`, `config/kanban/page.tsx`, `config/marketing/page.tsx`, `config/segmentos/page.tsx`, `dashboards/ciclos/page.tsx` | sem indigo explícito, mas sem nenhum token do design system — paleta ad-hoc blue/emerald/purple/amber |
| `src/components/crm/AgendarVisitaModal.tsx`, `NovoLeadModal.tsx` | indigo genérico (1 cada) |
| `src/components/crm/AgendamentosLead.tsx`, `EnrichedLeadData.tsx`, `MarketingCampaignModal.tsx`, `CRMLayoutContent.tsx`, `crm/layout.tsx` | sem cor de marca definida |

**Diferente do `DashboardHelpModal.tsx`** (que tem justificativa registrada pra manter
identidade própria em Campanhas), não há sinal de paleta deliberada no CRM — é a mistura
padrão de mercado que a "Regra do Acento Único" do projeto já classifica como a evitar. Sem
identidade visual a preservar; é só um módulo que nunca entrou nessa frente.

**Decisão do usuário (2026-08-03):** documentar o plano agora, mas **não iniciar ainda** —
prioridade é avançar funcionalidades novas do CRM primeiro (ex.: Atividades por lead, ver
seção própria abaixo), redesign fica pra uma rodada futura, mesmo padrão de execução já
comprovado em Campanhas (passe estreito, uma checkpoint por tela/grupo, aprovação do usuário
antes de seguir pra próxima, `DashboardHelpModal`-like: avaliar caso a caso antes de assumir
que toda cor não-âmbar é bug).

- ~~**Abrir PR `feature/ag-cockpit-camadas` → `main`**~~ — ✅ feito em 2026-10-14
  ([PR #4](https://github.com/alexandreseverogh/NetImobiliaria/pull/4), commit de merge
  `4b5d3d0`). `main` já tem o fix do MinIO (`docker/minio/Dockerfile`) e as correções P1-P5
  de hardcode descritas no item abaixo.
- **Sync Meta real**: validar `POST /insights/sync` com token de produção e campanhas reais
- **Fluxo completo do CampaignWizard**: publicação no Meta após upload de criativos
- **FASE 19 (blindagem contra mudança de API Meta/Google/TikTok) — 19.1 a 19.6 concluídas e
  testadas** (alerta de falha, circuit breaker, canário/hora, arquitetura de cron consolidada,
  rollout faseado documentado, Dependabot pro `google-ads-api`, validação zod na fronteira —
  ver `docs/CHECKPOINT.md`, entradas de 2026-09-03/04). **19.0** (assinar changelogs oficiais)
  e **19.7** (detector via MCP oficial) ficam pendentes de propósito, verificar assim que a
  aplicação estiver em produção real: 19.7 exige OAuth contra as 3 contas de negócio reais
  (Meta/Google/TikTok — mesmo bloqueio já documentado pro TikTok T2) e, especificamente pro
  Google, autohospedar o servidor MCP deles (não é endpoint hospedado, diferente do Meta) —
  decisão de custo/benefício a reavaliar então, não só falta de acesso.

### 2. Integração do Jev (TypeSafe AI) — 📋 planejado, Fase 0 pendente

Plano completo em `docs/PLANO_INTEGRACAO_JEV.md` — integra os 3 pilares do Jev (Choice/Score/
Noul) nos 3 módulos que invocam LLM na plataforma: **Gestão de Mensageria**, **Campanhas de
Marketing Digital** e **Agentes de Aceleração do CRM**. Nenhuma chamada real à API do Jev foi
feita ainda — a **Fase 0** (confirmar contrato de API real com a TypeSafe AI, obter acesso) é
pré-requisito de qualquer fase seguinte.

Os 5 pré-requisitos reais de hardcode legado identificados durante o mapeamento (P1-P5) já
foram corrigidos e testados antes de qualquer wiring com o Jev — ver `docs/CHECKPOINT.md`
(entrada 2026-10-14) e commit `5b3d7fc` (já em `main`). Decisão de produto pendente, registrada
no próprio plano §8: se `emotional_tone` vira catálogo fechado por segmento ou fica livre.
