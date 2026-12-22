# Plano de Escala do Mensageria — suportar milhares de mensagens sem colapsar a aplicação

> **Status:** E1 (medição) e E2 (bot fora da ingestão) implementadas em 2026-12-22, validadas
> localmente com dados de teste. Caminho do widget público validado de ponta a ponta com resposta
> real do bot (2026-12-22). Pendente de validação com tráfego real. E3 a E6 não iniciadas.
>
> **Decisões tomadas na E2:** drenagem imediata após cada enfileiramento + cron de 1 minuto de
> segurança (7.3). Jobs `done` são mantidos 30 dias, com limpeza na E4 (7.4). Chamadores
> interativos (widget público e teste do admin) aguardam a resposta do bot na mesma requisição
> (`awaitBot`), porque o widget não faz polling.
> **Base:** leitura do código real em 2026-12-22 (`src/lib/mensageria/ingest.ts`,
> `src/lib/mensageria/webhookInbox.ts`, `src/lib/mensageria/realtime.ts`,
> `src/app/api/public/evolution/webhook/route.ts`, `src/lib/database/connection.ts`).
> Complementa `docs/PLANO_MENSAGERIA.md` (funcional) e `docs/PLANEJAMENTO_ESCALABILIDADE_SEGURANCA.md` (infra geral).

---

## 1. Diagnóstico — o que já existe e o que ainda expõe a aplicação

### 1.1 O que já está bem resolvido

| Ponto | Situação atual | Por que importa |
|---|---|---|
| **Entrada do webhook da Evolution** | Só autentica e grava o payload bruto em `mensageria.webhook_inbox` (`enqueueEvolutionEvent`), depois responde 200. Processamento é feito depois, por drenador. | O provedor não fica esperando o processamento, e nada se perde se o processo cair. |
| **Drenador da fila** | `drainWebhookInbox` usa `FOR UPDATE SKIP LOCKED` em lote (padrão 20), com retry exponencial (`30s × 2^n`, teto 1h) e 8 tentativas antes de `failed`. | Execuções concorrentes não pegam o mesmo evento. Falhas são reprocessadas, não descartadas. |
| **Idempotência** | Dedupe por `external_id` em `ingestMessage` (mesmo tenant). | Reentregas do provedor não duplicam mensagem. |
| **Tempo real** | Redis Pub/Sub → SSE, por tenant (`mensageria:{tenantId}`). Fail-safe: sem Redis, vira no-op. | A UI atualiza sem polling, e a aplicação continua funcionando sem Redis. |
| **Pool de conexões** | `max` configurável por `DB_POOL_MAX` (padrão 10 em dev). | Evita esgotar `max_connections` do PostgreSQL. |

### 1.2 Os gargalos reais que permanecem

**G1 — `ingestMessage` executa de 8 a 12 queries sequenciais por mensagem, no mesmo request do drenador.**
Pela leitura de `ingest.ts`, uma mensagem nova faz, em ordem: dedupe, `findOrCreateContact`, `findOrCreateConversation`, `autoAssign` e `attachSlaPolicy` (só na conversa nova), `INSERT messages`, `INSERT lead_timeline`, `UPDATE conversations`, `recomputeConversationBola`, `checkFirstResponseBreach` (só outbound de agente/bot), `touchPendencyByContact`, e por fim o bot (`maybeRunBot`) para inbound de contato. Cada uma segura uma conexão do pool. Com 10 conexões, um lote de 20 eventos já disputa o pool com as requisições da UI.

**G2 — O bot roda dentro da ingestão.**
`maybeRunBot` chama o LLM (latência de 1 a 10 s, às vezes mais) e pode executar várias ferramentas. Enquanto isso, a conexão do pool está ocupada e o lote inteiro espera. Com muitas conversas ativas, o bot sozinho satura o drenador.

**G3 — Não há fila para envio de saída.**
Respostas do bot e do atendente chamam o provedor (Evolution/Cloud API) de forma síncrona. Se o provedor estiver lento ou fora, a requisição do atendente espera, e uma falha não tem reprocessamento.

**G4 — `messages` sem particionamento.**
A tabela cresce indefinidamente. Consultas paginadas por `conversation_id` continuam rápidas com índice, mas backups, `VACUUM` e índices ficam caros conforme o volume sobe. O próprio `PLANO_MENSAGERIA.md` (linha 475) deixou isso como "fase futura".

**G5 — SSE sem contagem de conexões.**
Cada aba abre uma conexão SSE com uma conexão Redis dedicada (`base.duplicate()`). Milhares de atendentes abertos geram milhares de conexões Redis. Não há limite nem métrica.

**G6 — Sem observabilidade de vazão.**
Não existe métrica de profundidade da fila (`webhook_inbox` com `status='pending'`), de latência de ingestão, nem de taxa de falha. Hoje o colapso só aparece quando o usuário reclama.

**G7 — Sem limite de envio por instância.**
Não há controle de taxa por número/instância. Um pico de respostas automáticas pode levar o número a ser bloqueado pelo provedor.

---

## 2. Princípios

1. **A entrada nunca espera o processamento.** Webhook grava e responde. Todo o resto é assíncrono.
2. **Nada se perde.** Qualquer etapa que falhe fica reprocessável, com estado visível.
3. **Processamento pesado sai do caminho crítico.** Bot e envio ao provedor não podem segurar a conexão de ingestão.
4. **Degradação, não queda.** Se uma parte (bot, SSE, provedor) falhar, a ingestão de mensagens continua.
5. **Medir antes de otimizar.** Cada fase tem uma métrica de aceite; nada entra sem medição.

---

## 3. Arquitetura-alvo

```
Provedor (Evolution / Cloud API)
        │  POST webhook (só autentica e enfileira)
        ▼
┌────────────────────────┐
│ mensageria.webhook_inbox│  ← fila durável (já existe)
└────────────┬───────────┘
             │ drenador (lote, SKIP LOCKED) — já existe
             ▼
┌────────────────────────┐        ┌──────────────────────────┐
│ ingestMessage (enxuto) │──────▶ │ mensageria.jobs  (NOVO)   │
│ dedupe + contato +     │        │ tipos: bot_reply,         │
│ conversa + messages    │        │ send_outbound, sla_check  │
└────────────┬───────────┘        └────────────┬─────────────┘
             │ publish (Redis)                 │ worker dedicado
             ▼                                 ▼
   SSE (UI, por tenant)            Bot (LLM) · envio ao provedor
                                   (com limite de taxa por instância)
```

Três mudanças estruturais, na ordem da seção 4:

- **Fila de jobs genérica** (`mensageria.jobs`) para tudo que é lento ou externo: resposta do bot, envio de saída, verificações de SLA.
- **Ingestão enxuta:** só o que precisa ser síncrono para a UI e para a idempotência. O resto vira job.
- **Workers separados do processo web**, com concorrência controlada e limite por instância.

---

## 4. Implementação por fases

Cada fase tem entrega, critério de aceite e risco. As fases são independentes; a ordem é a de maior retorno por menor risco.

### Fase E1 — Medição (pré-requisito)

**Entrega**
- Métricas expostas (log estruturado + endpoint interno): profundidade de `webhook_inbox` por status, idade do evento pendente mais antigo, latência de `ingestMessage` (p50/p95), eventos `failed` por hora.
- Painel simples no Master (`/admin/master`) com esses números.

**Aceite:** os números batem com `SELECT` manual no banco, e o painel atualiza a cada 30 s.

**Risco:** nenhum. Só leitura.

### Fase E2 — Tirar o bot do caminho da ingestão

**Problema que resolve:** G2.

**Entrega**
- Criar `mensageria.jobs` (`id`, `tenant_id`, `type`, `payload jsonb`, `status`, `attempts`, `run_after`, `locked_at`, `last_error`, `created_at`). Índice parcial em `(status, run_after)` para `pending`.
- `maybeRunBot` deixa de rodar inline. `ingestMessage` só enfileira `bot_reply` com o `conversationId`, `botContext` e `tenantId`.
- Worker de jobs (mesmo padrão de `drainWebhookInbox`: `SKIP LOCKED`, retry com backoff, `failed` depois de N tentativas).
- Novo endpoint interno `POST /api/cron/mensageria/jobs-drain`, agendado no `feed-cron-scheduler.js` a cada minuto — mesmo padrão do `webhook-drain`.

**Aceite:** com o LLM propositalmente lento (5 s de atraso simulado), a ingestão de 50 mensagens continua abaixo de 1 s no total, e o bot responde depois, na ordem de chegada por conversa.

**Risco:** resposta do bot chega com atraso de até um ciclo do cron (1 min). Mitigação: quando a fila está vazia, o cron roda a cada 10 s via `setInterval` no processo do worker, ou o próprio `ingestMessage` dispara o drenador de forma assíncrona (`setImmediate`). Decidir na implementação.

**Ordem garantida por conversa:** jobs da mesma `conversation_id` são serializados (um por vez, por `pg_advisory_xact_lock` ou por `locked_at` da conversa).

### Fase E3 — Envio de saída pela fila, com limite de taxa

**Problema que resolve:** G3 e G7.

**Entrega**
- Job `send_outbound` (provedor, `instanceId`, `phone`, `content`, `message_id`). O atendente e o bot só gravam a mensagem como `pending` e enfileiram o envio.
- Limite de taxa por instância, com token bucket no Redis (`INCR` + `EXPIRE`), configurável por tenant. Padrão conservador, por exemplo 20 msg/min por número, ajustável pelo Master.
- Status `delivery_status` atualizado pelo job: `pending` → `sent` → `delivered`/`read` (pelos eventos do provedor) ou `failed`.
- Job que excede o limite é reagendado com `run_after` no futuro, sem bloquear os demais.

**Aceite:** 500 respostas enfileiradas numa instância saem na taxa configurada, sem erro de limite no provedor, e a UI mostra `pending` durante o envio.

**Risco:** atraso perceptível para o atendente. Mitigação: a UI mostra o estado real ("na fila de envio"), e o limite padrão é alto o bastante para o uso normal.

### Fase E4 — Particionamento de `messages`

**Problema que resolve:** G4.

**Entrega**
- Migração que cria `mensageria.messages_new` particionada por intervalo de `created_at` (mensal), com a mesma definição de colunas e índices.
- Backfill em lotes (`INSERT ... SELECT` por mês, fora do horário de pico), depois troca de nomes numa janela curta com a aplicação em modo de manutenção.
- Criação automática de partições futuras (cron mensal) e um job que alerta se faltar partição do mês seguinte.
- Índices em cada partição: `(tenant_id, conversation_id, created_at)` e `(tenant_id, external_id)`. A unicidade de `external_id` precisa incluir `created_at` ou ficar em uma tabela auxiliar de dedupe, porque PostgreSQL exige a coluna de partição na chave única.

**Aceite:** consulta da conversa aberta (`GET /conversations/[id]`) continua abaixo de 100 ms com 10 milhões de linhas; tempo de backup proporcional ao mês, não ao total.

**Risco:** alto (migração de tabela grande). Exige ensaio completo em cópia do banco antes da VPS, e a migração entra no lote de deploy conforme a regra do `CLAUDE.md`.

**Decisão adiável:** esta fase só faz sentido quando o volume justificar. Antes disso, a medição da E1 deve mostrar a tabela e as consultas ainda rápidas.

### Fase E5 — Escala do tempo real (SSE)

**Problema que resolve:** G5.

**Entrega**
- Uma única conexão Redis de subscribe por processo, com fan-out interno para as conexões SSE locais (em vez de uma conexão por aba).
- Limite de conexões SSE por tenant e por usuário, com resposta 429 quando excedido.
- Heartbeat periódico para derrubar conexões mortas.

**Aceite:** 500 abas abertas simultaneamente usam no máximo 1 conexão Redis de subscribe por processo, e a memória do processo fica estável.

**Risco:** baixo. Mudança interna, sem mudança de contrato com a UI.

### Fase E6 — Observabilidade e alarmes

**Problema que resolve:** G6.

**Entrega**
- Alarmes com limiar: fila de `webhook_inbox` com evento pendente há mais de 5 min; `jobs` em `failed` acima de N por hora; latência p95 de ingestão acima de 2 s; partição do mês seguinte ausente.
- Notificação pelo canal de alerta já existente (`notifyAlert`, Slack + WhatsApp do Master).

**Aceite:** derrubar o worker de jobs de propósito dispara o alerta em até 5 min.

---

## 5. Ordem recomendada e critérios de avanço

| Fase | Depende de | Retorno | Risco | Pode ir para produção sozinha? |
|---|---|---|---|---|
| E1 Medição | — | Alto (visibilidade) | Nenhum | Sim |
| E2 Bot fora da ingestão | E1 | Alto (remove o maior gargalo) | Baixo | Sim |
| E3 Envio pela fila + limite | E2 | Alto (protege o número) | Médio | Sim, com limite conservador |
| E4 Particionamento | E1 (volume medido) | Médio (longo prazo) | Alto | Só após ensaio |
| E5 SSE escalável | — | Médio | Baixo | Sim |
| E6 Alarmes | E1, E2 | Alto (detecção) | Nenhum | Sim |

**Ordem sugerida:** E1 → E2 → E6 → E3 → E5 → E4. A E6 vem cedo porque torna visível o efeito de E2 e E3.

**Critério para avançar de uma fase para a seguinte:** a fase anterior está em produção há pelo menos 7 dias sem alarme da E6 e com a métrica de aceite atendida.

---

## 6. Testes de carga (obrigatórios antes de E2 e E3 irem para produção)

1. **Rajada de entrada:** 2.000 eventos de webhook em 1 minuto contra o endpoint. Medir: tempo de resposta do webhook (deve ficar abaixo de 200 ms), profundidade da fila ao final, e tempo até a fila zerar.
2. **Bot lento:** LLM simulado com 5 s de latência, 200 conversas inbound simultâneas. Medir: ingestão não atrasa, e ordem por conversa é preservada.
3. **Envio com limite:** 500 respostas na mesma instância. Medir: taxa de envio igual ao limite configurado, e nenhum erro do provedor.
4. **Queda do worker:** matar o processo do worker no meio de um lote. Medir: nenhum evento perdido, reprocessamento correto ao reiniciar.
5. **Tempo real:** 500 abas SSE. Medir: conexões Redis e memória do processo.

Os testes rodam primeiro no ambiente local (Docker) com dados sintéticos, nunca contra a VPS de produção, e os dados de teste são removidos ao final, conforme a convenção do projeto.

---

## 7. Decisões em aberto (precisam de definição antes da implementação)

1. **Limite padrão de envio por instância:** qual valor inicial (sugestão: 20 msg/min) e se o Master ajusta por tenant.
2. **Quando particionar `messages`:** critério objetivo de volume (sugestão: acima de 5 milhões de linhas ou consulta de conversa acima de 100 ms).
3. **Disparo do drenador de jobs:** cron de 1 min mais disparo assíncrono no `ingestMessage`, ou apenas cron? A escolha depende da latência aceitável para a resposta do bot.
4. **Retenção de `webhook_inbox` e `jobs`:** quanto tempo manter eventos já processados, para auditoria e reprocessamento.

---

## 8. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Resposta do bot mais lenta para o contato | Ciclo curto do drenador; UI mostra "respondendo..." |
| Ordem das mensagens quebra com paralelismo | Serialização por conversa (lock por `conversation_id`) |
| Migração de `messages` derruba o atendimento | Backfill em lotes, janela de manutenção curta, ensaio prévio |
| Limite de envio atrasa atendimento urgente | Limite alto no padrão; prioridade para respostas de atendente sobre respostas de bot |
| Fila cresce sem ninguém perceber | Alarme da E6 com limiar de idade do evento pendente |
| Mudança interna quebra a UI | Contrato do SSE e da API inalterados nas fases E2 e E5 |

---

## 9. Relação com as regras do projeto

- Toda migração de banco entra em `prisma/deploy-batch-vps-pendente.sql` no mesmo dia, idempotente e validada duas vezes com `ON_ERROR_STOP=1`.
- Migrações rodam local primeiro; a VPS só recebe o lote.
- Novo cron entra só no mecanismo 1 (`scripts/feed-cron-scheduler.js`), nunca no crontab do host, conforme a seção "Arquitetura de Cron Jobs" do `CLAUDE.md`.
- Deploy é sempre manual, feito pelo usuário.
- Documentação técnica e manual do usuário são atualizadas junto com cada fase concluída.

---

## 10. Linha de base medida (local, 2026-12-22)

Teste: `scripts/load/ingest-load.ts`, na máquina de desenvolvimento, com o banco local em Docker.
Tenant sem o módulo Mensageria (o bot não roda, sem custo de LLM). Pool do PostgreSQL em 10 conexões.

| Mensagens | Concorrência | Vazão (msg/s) | p50 | p95 | p99 | Falhas | Jobs concluídos |
|---|---|---|---|---|---|---|---|
| 100 | 5 | 55 | 62 ms | 121 ms | 577 ms | 0 | — |
| 1.000 | 10 | 106 | 83 ms | 135 ms | 349 ms | 0 | 1.000 |
| 5.000 | 20 | 117 | 155 ms | 256 ms | 397 ms | 0 | 5.000 |

Leituras:

- A vazão sobe com a concorrência, mas estabiliza perto de 115 msg/s com o pool de 10 conexões. O gargalo é o próprio pool, não a fila.
- A latência cresce com a concorrência (p50 de 62 ms para 155 ms), que é o efeito esperado de disputar conexões.
- A fila de jobs acompanhou a ingestão: ao fim de cada carga, todos os jobs tinham sido concluídos em menos de 0,1 s.

**Limitações desta medição:** roda numa única máquina, sem a latência de rede real do webhook, sem o bot (que é o maior custo, não medido aqui), e com o Redis desligado. Não representa a VPS. Serve como ponto de comparação para as fases seguintes do plano (E2 e E3), não como capacidade final.
