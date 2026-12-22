/**
 * Agendador de Cron para Feed de Conteúdos
 * 
 * Este script deve rodar continuamente e:
 * 1. Criar jobs de sincronização periodicamente (a cada hora)
 * 2. Chamar o endpoint de processamento para processar jobs pendentes
 * 
 * Execute: node scripts/feed-cron-scheduler.js
 * Ou configure como serviço/systemd
 */

require('dotenv').config({ path: '.env.local' });
const cron = require('node-cron');

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
const CRON_SECRET = process.env.CRON_SECRET;
if (!CRON_SECRET) {
  console.error('[FATAL] CRON_SECRET não definido. O agendador não inicia sem segredo.');
  process.exit(1);
}

/**
 * Grupo de jobs que este processo executa. Separa as duas responsabilidades para que uma falha
 * numa não derrube a outra:
 *   - news:     coleta de notícias do feed (landpaging). Depende de fontes externas e do tradutor.
 *   - business: mensageria, CRM, campanhas e distribuição de leads. Crítico: não pode parar.
 *   - all:      todos os jobs num processo só (padrão; uso de desenvolvimento).
 */
const CRON_GROUP = (process.env.CRON_GROUP || 'all').toLowerCase();
if (!['all', 'news', 'business'].includes(CRON_GROUP)) {
  console.error(`[FATAL] CRON_GROUP inválido: "${CRON_GROUP}". Use all, news ou business.`);
  process.exit(1);
}

/** Registra o job só se o grupo deste processo o incluir. */
function scheduleJob(group, expression, task, options) {
  if (CRON_GROUP !== 'all' && CRON_GROUP !== group) return null;
  return cron.schedule(expression, task, options);
}

/**
 * Cria novos jobs na fila
 */
async function createJobs() {
  try {
    console.log('🔄 [Cron] Criando jobs de sincronização...');
    const { exec } = require('child_process');

    // IMPORTANTE:
    // `exec` é assíncrono via callback. Sem retornar uma Promise, o scheduler
    // "acha" que terminou e já tenta processar jobs antes deles existirem.
    // Isso causa sensação de "feed defasado" (especialmente em máquina nova).
    return await new Promise((resolve, reject) => {
      exec('node scripts/create-feed-jobs.js', (error, stdout, stderr) => {
        if (stdout) console.log(stdout);
        if (stderr) console.warn(stderr);
        if (error) {
          console.error('❌ [Cron] Erro ao criar jobs:', error);
          reject(error);
          return;
        }
        resolve(true);
      });
    });
  } catch (error) {
    console.error('❌ [Cron] Erro ao criar jobs:', error);
    throw error;
  }
}

/**
 * Processa jobs pendentes
 */
async function processJobs() {
  try {
    console.log('⚙️ [Cron] Processando jobs pendentes...');
    
    const response = await fetch(`${API_BASE_URL}/api/cron/feed-sync`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${CRON_SECRET}`,
      },
    });
    
    const data = await response.json();
    
    if (response.ok && data.success) {
      console.log(`✅ [Cron] Job processado: ${data.jobId}, ${data.savedCount} itens salvos`);
    } else if (response.ok && data.message === 'Nenhum job pendente.') {
      console.log('ℹ️ [Cron] Nenhum job pendente no momento');
    } else {
      console.error('❌ [Cron] Erro ao processar job:', data);
    }
  } catch (error) {
    console.error('❌ [Cron] Erro ao processar jobs:', error);
  }
}

/**
 * Processa múltiplos jobs até não haver mais pendentes
 * Usa processamento direto (sem depender da API HTTP)
 */
async function processAllPendingJobs() {
  // Tentar usar processador direto primeiro (não depende do servidor Next.js)
  try {
    const { processAllPendingJobs: processDirect } = require('./feed-cron-processor.js');
    return await processDirect();
  } catch (error) {
    console.warn('⚠️ [Cron] Processador direto não disponível, tentando API HTTP...');
    
    // Fallback para API HTTP (se servidor Next.js estiver rodando)
    let processedCount = 0;
    let maxIterations = 50;
    
    while (maxIterations > 0) {
      try {
        const response = await fetch(`${API_BASE_URL}/api/cron/feed-sync`, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${CRON_SECRET}`,
          },
        });
        
        const data = await response.json();
        
        if (response.ok && data.success) {
          processedCount++;
          console.log(`✅ [Cron] Job #${data.jobId} processado (${data.savedCount} itens)`);
          await new Promise(resolve => setTimeout(resolve, 1000));
        } else if (response.ok && data.message === 'Nenhum job pendente.') {
          break;
        } else {
          console.error('❌ [Cron] Erro:', data);
          break;
        }
      } catch (fetchError) {
        console.error('❌ [Cron] Erro ao conectar à API:', fetchError.message);
        console.log('💡 Dica: Inicie o servidor Next.js com: npm run dev');
        break;
      }
      
      maxIterations--;
    }
    
    if (processedCount > 0) {
      console.log(`\n✅ [Cron] Processamento concluído: ${processedCount} jobs processados\n`);
    }
    
    return processedCount;
  }
}

// Configurar cron jobs
console.log('⏰ Configurando agendador de feeds...\n');

// 1. Criar e processar jobs uma única vez ao dia (às 03:00 da manhã)
scheduleJob('news', '0 3 * * *', async () => {
  console.log(`\n🕐 [${new Date().toISOString()}] Executando sincronização diária de feeds...`);
  try {
    const { processAllPendingJobs: processDirect, cleanupOldFeeds } = require('./feed-cron-processor.js');
    
    // Passo 1: Limpar feeds antigos (mais de 7 dias) para manter histórico enxuto
    await cleanupOldFeeds(7);
    
    // Passo 2: Criar e processar novos jobs
    await createJobs();
    await processDirect();
    
    console.log(`✅ [${new Date().toISOString()}] Sincronização e limpeza concluídas.`);
  } catch (error) {
    console.error(`❌ [${new Date().toISOString()}] Erro na sincronização diária:`, error);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// 2. EXECUTAR TRANSBORDO E LIMPEZA DE HISTÓRICO (A CADA 5 MINUTOS)
// Regra: Verifica SLAs de corretores, redistribui leads e limpa histórico antigo.
scheduleJob('business', '*/5 * * * *', async () => {
  console.log(`🔄 [${new Date().toISOString()}] Iniciando transbordo de leads e manutenção de histórico...`);
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/transbordo`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${CRON_SECRET}`,
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      console.error(`❌ [Cron Transbordo] Erro na resposta (${response.status}):`, errorData);
      return;
    }

    const data = await response.json();
    if (data.success) {
      const { processed, reassigned, to_plantonista } = data.summary;
      console.log(`✅ [Cron Transbordo] Processado: ${processed}, Redistribuído: ${reassigned}, Plantão: ${to_plantonista || 0}`);
    } else {
      console.error('❌ [Cron Transbordo] Erro ao executar:', data.message || data.error);
    }
  } catch (error) {
    console.error('❌ [Cron Transbordo] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// 3. AUDIT REPORT MENSAL — 1º dia do mês às 09:00
// Gera relatório de auditoria (30 dias) para todos os tenants e seus clientes.
scheduleJob('business', '0 9 1 * *', async () => {
  console.log(`\n📊 [${new Date().toISOString()}] Iniciando audit-monthly...`);
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/audit-monthly`, {
      method: 'POST',
      headers: {
        'x-cron-secret': CRON_SECRET,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      console.error(`❌ [audit-monthly] Erro na resposta (${response.status}):`, errorData);
      return;
    }

    const data = await response.json();
    console.log(
      `✅ [audit-monthly] tenants=${data.tenants} reports=${data.totalReports} ok=${data.succeeded} err=${data.failed} ${data.elapsedMs}ms`
    );
  } catch (error) {
    console.error('❌ [audit-monthly] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// BREAKDOWNS — todo dia às 07:45 (idade/gênero, região, horário). Separado do sync pesado
// para não somar chamadas à Meta no mesmo horário. Plano: docs/PLANO_SEGMENTACAO_E_WIZARD.md.
scheduleJob('business', '45 7 * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/breakdowns`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [breakdowns] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    console.log(`✅ [breakdowns] tenants=${data.tenants} linhas=${data.rowsSaved} ${data.elapsedMs}ms`);
  } catch (error) {
    console.error('❌ [breakdowns] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// 4. AUDIT REPORT SEMANAL — todo domingo às 18:00
// Gera relatório de auditoria (7 dias) para todos os tenants e seus clientes.
scheduleJob('business', '0 18 * * 0', async () => {
  console.log(`\n📊 [${new Date().toISOString()}] Iniciando audit-weekly...`);
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/audit-weekly`, {
      method: 'POST',
      headers: {
        'x-cron-secret': CRON_SECRET,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      console.error(`❌ [audit-weekly] Erro na resposta (${response.status}):`, errorData);
      return;
    }

    const data = await response.json();
    console.log(
      `✅ [audit-weekly] tenants=${data.tenants} reports=${data.totalReports} ok=${data.succeeded} err=${data.failed} ${data.elapsedMs}ms`
    );
  } catch (error) {
    console.error('❌ [audit-weekly] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// 5. REALOCAÇÃO DE VERBA — medição D+14 — diário às 07:00
// docs/PLANO_TIKTOK.md §8.4 — fecha o loop de aprendizado do motor de realocação (T4): mede
// propostas EXECUTED há ≥14 dias, grava verdict, alimenta o circuit breaker (H15).
scheduleJob('business', '0 7 * * *', async () => {
  console.log(`\n💰 [${new Date().toISOString()}] Iniciando realloc-measure...`);
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/realloc-measure`, {
      method: 'POST',
      headers: {
        'x-cron-secret': CRON_SECRET,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      console.error(`❌ [realloc-measure] Erro na resposta (${response.status}):`, errorData);
      return;
    }

    const data = await response.json();
    console.log(
      `✅ [realloc-measure] measured=${data.measured} byVerdict=${JSON.stringify(data.byVerdict)} ${data.elapsedMs}ms`
    );
  } catch (error) {
    console.error('❌ [realloc-measure] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// FASE 16.F — Publicação orgânica agendada: a cada 5 minutos
scheduleJob('business', '*/5 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/organic-publish`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [organic-publish] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.due > 0) {
      console.log(`✅ [organic-publish] due=${data.due} published=${data.published} failed=${data.failed} ${data.elapsedMs}ms`);
    }
  } catch (error) {
    console.error('❌ [organic-publish] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// MENSAGERIA — Varredura de SLA estourado (M3): a cada 5 minutos
// Marca conversas com 1ª resposta atrasada e dispara alerta WhatsApp/Slack do tenant.
scheduleJob('business', '*/5 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/mensageria/sla-check`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [mensageria-sla-check] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.alerted > 0) {
      console.log(`✅ [mensageria-sla-check] scanned=${data.scanned} alerted=${data.alerted}`);
    }
  } catch (error) {
    console.error('❌ [mensageria-sla-check] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// MENSAGERIA — Drenagem da fila de eventos da Evolution (webhook_inbox): a cada minuto.
// Processa o que o webhook gravou mas não conseguiu processar na hora (queda, falha, backoff).
// Nenhuma mensagem se perde: o evento só sai da fila quando processado.
scheduleJob('business', '* * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/mensageria/webhook-drain`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [mensageria-webhook-drain] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.claimed > 0) {
      console.log(`✅ [mensageria-webhook-drain] claimed=${data.claimed} done=${data.done} retry=${data.retry} failed=${data.failed}`);
    }
  } catch (error) {
    console.error('❌ [mensageria-webhook-drain] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// Mensageria — fila de jobs (E2 de docs/PLANO_MENSAGERIA_ESCALA.md): rede de segurança a cada minuto.
// E6 — alarmes da fila (webhook parado, jobs falhando, envio preso). A cada 5 min.
scheduleJob('business', '*/5 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/mensageria/alerts-check`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) console.error(`❌ [mensageria-alerts] Erro (${response.status})`);
  } catch (error) {
    console.error('❌ [mensageria-alerts] Erro de conexão:', error.message);
  }
}, { scheduled: true, timezone: 'America/Sao_Paulo' });

// E4/decisão 4 — retenção: remove eventos e jobs já processados com mais de 30 dias. Diário, 04:30.
scheduleJob('business', '30 4 * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/mensageria/housekeeping`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) console.error(`❌ [mensageria-housekeeping] Erro (${response.status})`);
  } catch (error) {
    console.error('❌ [mensageria-housekeeping] Erro de conexão:', error.message);
  }
}, { scheduled: true, timezone: 'America/Sao_Paulo' });

// A drenagem imediata roda logo após cada enfileiramento; este cron cobre o que sobrar.
scheduleJob('business', '* * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/mensageria/jobs-drain`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [mensageria-jobs-drain] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.claimed > 0) {
      console.log(`✅ [mensageria-jobs-drain] claimed=${data.claimed} done=${data.done} retry=${data.retry} failed=${data.failed}`);
    }
  } catch (error) {
    console.error('❌ [mensageria-jobs-drain] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// CRM — Agentes de Aceleração, varredura SCHEDULED_SCAN (F1 Velocidade de 1º Contato):
// a cada 5 minutos. docs/PLANO_AGENTES_ACELERACAO_CRM.md.
scheduleJob('business', '*/5 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/crm/agentes-scan`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [crm-agentes-scan] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.fired > 0) {
      console.log(`✅ [crm-agentes-scan] scanned=${data.scanned} fired=${data.fired}`);
    }
  } catch (error) {
    console.error('❌ [crm-agentes-scan] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// CRM — Agentes de Aceleração, recalibração de score (F5): job DIÁRIO, não lead-scoped
// como os outros 4 agentes — nunca passa pelo scan de 5 em 5 min. 04:00, janela de baixo
// tráfego. docs/PLANO_AGENTES_ACELERACAO_CRM.md §3.2.
scheduleJob('business', '0 4 * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/crm/score-recalibration`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [crm-score-recalibration] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    console.log(`✅ [crm-score-recalibration] segments=${data.segmentsProcessed} tenants=${data.tenantsProcessed} suggestions=${data.suggestionsCreated} reordered=${data.reorderedScopes}`);
  } catch (error) {
    console.error('❌ [crm-score-recalibration] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// CRM — Pendência de Atendimento (G0): reconciliação do estado "de quem é a bola".
// Rede de segurança, não caminho principal — a materialização acontece na escrita
// (touchPendency). Este job recomputa da fonte real e corrige divergências; `corrigidos`
// consistentemente > 0 significa que algum caminho de escrita não está chamando o helper.
// 03:30, entre o feed sync (03:00) e a recalibração de score (04:00).
// docs/PLANO_PENDENCIA_ATENDIMENTO.md §5.
scheduleJob('business', '30 3 * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/crm/pendencia-reconciliar`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [crm-pendencia-reconciliar] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    console.log(`✅ [crm-pendencia-reconciliar] corrigidos=${data.corrigidos} em ${data.elapsedMs}ms`);
  } catch (error) {
    console.error('❌ [crm-pendencia-reconciliar] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// FASE 19.3 — Blindagem contra mudança de API: canário leve de hora em hora, verifica se a
// credencial de cada tenant+rede ainda responde (validateCredentials, já existente em todo
// adapter) — bem mais frequente que o sync pesado (6h), garante que o disjuntor da 19.2 nunca
// fica preso pelo cooldown inteiro sem uma tentativa de recuperação. docs/CHECKPOINT.md.
scheduleJob('business', '0 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/network-healthcheck`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [network-healthcheck] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.failed > 0) {
      console.log(`⚠️ [network-healthcheck] checked=${data.checked} healthy=${data.healthy} failed=${data.failed} tripped=${data.tripped}`);
    }
  } catch (error) {
    console.error('❌ [network-healthcheck] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// Tier 3 "Loop do ICP" (2026-09-05) — mantém Custom Audience/Lookalike atualizadas sem
// intervenção humana: reenvia negócios fechados novos, cria audiência nova onde ainda falta,
// gera a Lookalike assim que a semente estiver pronta. Nunca toca em campanha real — a etapa
// que de fato altera segmentação de campanha (USE_LOOKALIKE_AUDIENCE) sempre passa por
// aprovação humana via PIN, disparada pelo ciclo do agente (agentMonitor.ts), não por aqui.
// Diário às 07:30 — negócio fechado não muda em alta frequência, não precisa de mais que isso.
scheduleJob('business', '30 7 * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/audiences-refresh`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [audiences-refresh] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    console.log(`✅ [audiences-refresh] status=${JSON.stringify(data.statusRefresh)} criadas=${JSON.stringify(data.customAudiencesCreated)} atualizadas=${JSON.stringify(data.customAudiencesRefreshed)} lookalikes=${JSON.stringify(data.lookalikesCreated)}`);
  } catch (error) {
    console.error('❌ [audiences-refresh] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// Sinais exógenos (Google Trends) por segmento — alimenta o Radar de Demanda (FASE 18.2).
// Diário às 06:00, conforme o próprio comentário da rota. Achado real em 2026-09-03: existia
// desde a FASE 18.2, documentada como "cron diário" no CHECKPOINT, mas nunca foi de fato
// agendada em lugar nenhum — só disparada manualmente durante depuração.
scheduleJob('business', '0 6 * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/campanhas/exogenous-signals`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [exogenous-signals] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    console.log(`✅ [exogenous-signals] upserted=${data.totalUpserted} ${data.elapsedMs}ms`);
  } catch (error) {
    console.error('❌ [exogenous-signals] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

// Expira PIN de aprovação vencido de ações do agente (AgentAction PENDING_APPROVAL). De hora
// em hora, deslocado 15min do canário de rede (:00) pra não bater os dois no mesmo instante.
// Achado real em 2026-09-03: rota já existia e já dizia no próprio comentário "chamado pelo
// cron (ex: a cada hora)", mas nunca tinha sido agendada.
scheduleJob('business', '15 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/agent-expire`, {
      method: 'GET',
      headers: { 'x-cron-secret': CRON_SECRET },
    });
    if (!response.ok) {
      console.error(`❌ [agent-expire] Erro (${response.status})`);
      return;
    }
    const data = await response.json();
    if (data.expired > 0) {
      console.log(`✅ [agent-expire] expired=${data.expired}`);
    }
  } catch (error) {
    console.error('❌ [agent-expire] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});

const SCHEDULE_SUMMARY = [
  { group: 'news',     text: 'Feed sync diário        → 03:00 (America/Sao_Paulo)' },
  { group: 'business', text: 'Transbordo de leads     → a cada 5 min' },
  { group: 'business', text: 'Audit report mensal     → 1º dia do mês às 09:00' },
  { group: 'business', text: 'Audit report semanal    → domingos às 18:00' },
  { group: 'business', text: 'Publicação orgânica     → a cada 5 min (agendadas)' },
  { group: 'business', text: 'Mensageria SLA check    → a cada 5 min' },
  { group: 'business', text: 'Saúde WhatsApp (Evolution) → a cada 5 min' },
  { group: 'business', text: 'CRM agentes (scan)      → a cada 5 min' },
  { group: 'business', text: 'CRM pendência (reconc.) → diário às 03:30' },
  { group: 'business', text: 'CRM recalibração score  → diário às 04:00' },
  { group: 'business', text: 'Canário de rede (19.3)  → de hora em hora' },
  { group: 'business', text: 'Sinais exógenos (Trends)→ diário às 06:00' },
  { group: 'business', text: 'Expira PIN de agente    → de hora em hora (15min)' },
];

console.log(`✅ Agendador configurado (CRON_GROUP=${CRON_GROUP}):`);
for (const item of SCHEDULE_SUMMARY) {
  if (CRON_GROUP === 'all' || CRON_GROUP === item.group) {
    console.log(`   • ${item.text}`);
  }
}
console.log('\n🚀 Agendador rodando... (Ctrl+C para parar)\n');

// Removido o boot sync imediato para respeitar a janela das 03:00h conforme solicitado pelo usuário.


// MENSAGERIA — Saúde das conexões de WhatsApp (Evolution): a cada 5 minutos
// Atualiza o estado de cada empresa e a disponibilidade de cada servidor (faixa de aviso e Master).
scheduleJob('business', '*/5 * * * *', async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/cron/mensageria/connection-health`, {
      method: 'POST',
      headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      console.error(`❌ [mensageria-connection-health] Erro (${response.status})`);
    }
  } catch (error) {
    console.error('❌ [mensageria-connection-health] Erro de conexão:', error.message);
  }
}, {
  scheduled: true,
  timezone: 'America/Sao_Paulo'
});
