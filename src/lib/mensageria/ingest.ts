/**
 * Ponto único de ingestão de mensagens do módulo Mensageria.
 * Qualquer canal (WhatsApp, formulário/CTA, manual, bot) normaliza sua
 * mensagem para o formato abaixo e chama ingestMessage() — daqui pra frente
 * o pipeline é o mesmo: dedupe de contato, thread aberta, idempotência.
 *
 * Ver docs/PLANO_MENSAGERIA.md seção 5.
 */
import pool from '@/lib/database/connection'
import { publishMensageriaEvent } from '@/lib/mensageria/realtime'
import { recordIngestLatency } from '@/lib/mensageria/metrics'
import { autoAssignConversation } from '@/lib/mensageria/autoAssign'
import { attachSlaPolicy, checkFirstResponseBreach } from '@/lib/mensageria/sla'
import { enqueueJob } from '@/lib/mensageria/jobs'
import { touchPendencyByContact } from '@/lib/crm/pendencia/pendencyState'
import { recomputeConversationBola } from '@/lib/mensageria/pendency'

const SCHEMA = 'mensageria'

export type MessageDirection = 'inbound' | 'outbound'
export type SenderType = 'contact' | 'agent' | 'bot' | 'system'
export type ContentType = 'text' | 'image' | 'file' | 'audio' | 'template' | 'note' | 'card'

export interface IngestContactInput {
  name?: string | null
  phone?: string | null   // já normalizado (dígitos) — normalização é responsabilidade do adapter
  email?: string | null
  avatarUrl?: string | null
  attributes?: Record<string, any>
}

export interface IngestMessageInput {
  tenantId: string
  clientId?: string | null
  inboxId: string
  contact: IngestContactInput
  direction: MessageDirection
  senderType: SenderType
  senderId?: string | null           // users.id quando senderType='agent'
  content?: string | null
  contentType?: ContentType
  attachments?: any[]
  externalId?: string | null         // id da mensagem no provider — garante idempotência
  occurredAt?: Date | null           // horário real da mensagem no provider (ex.: messageTimestamp do WhatsApp). Ausente = agora.
  isPrivate?: boolean
  botContext?: string | null         // hint textual pro bot NESTE turno (ex.: contexto de página do widget público) — nunca vira mensagem visível, só é lido pelo LLM
  /** Chamador interativo (widget, teste do admin) que devolve a conversa logo depois: aguarda o bot
   *  responder. Webhook e demais caminhos assíncronos deixam o default (false) e não bloqueiam. */
  awaitBot?: boolean
}

export interface IngestResult {
  contactId: string
  conversationId: string
  messageId: string | null           // null quando a mensagem já existia (idempotência por externalId)
  isNewContact: boolean
  isNewConversation: boolean
}

/**
 * Encontra ou cria um contato, deduplicando por telefone OU email dentro do tenant.
 * Enriquecimento é aditivo: nunca apaga um dado já existente com um valor vazio.
 */
async function findOrCreateContact(
  tenantId: string,
  clientId: string | null,
  input: IngestContactInput,
): Promise<{ id: string; isNew: boolean }> {
  const { name, phone, email, avatarUrl, attributes } = input
  const attrsJson = JSON.stringify(attributes ?? {})
  // Identificador @lid do WhatsApp: chave de dedupe quando não há número (contato sem telefone).
  const lid: string | null = (attributes?.lid as string | undefined) || null

  if (!phone && !email && !lid) {
    throw new Error('ingestMessage: contato precisa de phone, email ou lid para dedupe')
  }

  const { rows: existing } = await pool.query(
    `SELECT id FROM ${SCHEMA}.contacts
      WHERE tenant_id = $1
        AND ((phone = $2 AND phone IS NOT NULL)
          OR (email = $3 AND email IS NOT NULL)
          OR ($4::text IS NOT NULL AND attributes->>'lid' = $4))
      LIMIT 1`,
    [tenantId, phone ?? null, email ?? null, lid],
  )

  if (existing[0]) {
    // Nome e foto são sempre os mais recentes do WhatsApp (o que a pessoa cadastrou).
    await pool.query(
      `UPDATE ${SCHEMA}.contacts
          SET name = COALESCE($1, name),
              phone = COALESCE(phone, $2),
              email = COALESCE(email, $3),
              avatar_url = COALESCE($4, avatar_url),
              attributes = attributes || $5::jsonb,
              updated_at = now()
        WHERE id = $6`,
      [name ?? null, phone ?? null, email ?? null, avatarUrl ?? null, attrsJson, existing[0].id],
    )
    return { id: existing[0].id, isNew: false }
  }

  const { rows } = await pool.query(
    `INSERT INTO ${SCHEMA}.contacts (tenant_id, client_id, name, phone, email, avatar_url, attributes)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
     RETURNING id`,
    [tenantId, clientId ?? null, name ?? null, phone ?? null, email ?? null, avatarUrl ?? null, attrsJson],
  )
  return { id: rows[0].id, isNew: true }
}

/**
 * Encontra a conversa ABERTA mais recente do contato nesta inbox, ou cria uma nova.
 * Uma conversa resolvida não é reaberta automaticamente — nova mensagem
 * do contato nesse caso abre uma conversa nova (comportamento do Chatwoot).
 */
async function findOrCreateConversation(
  tenantId: string,
  clientId: string | null,
  inboxId: string,
  contactId: string,
): Promise<{ id: string; isNew: boolean }> {
  const { rows: existing } = await pool.query(
    `SELECT id FROM ${SCHEMA}.conversations
      WHERE tenant_id = $1 AND inbox_id = $2 AND contact_id = $3 AND status IN ('open','pending')
      ORDER BY last_message_at DESC NULLS LAST
      LIMIT 1`,
    [tenantId, inboxId, contactId],
  )
  if (existing[0]) return { id: existing[0].id, isNew: false }

  // ON CONFLICT no índice único parcial (ux_conversations_open_per_contact): se outra mensagem
  // do mesmo contato criou a conversa aberta no meio do caminho, reaproveita essa em vez de
  // criar uma duplicata. Sem essa cláusula a corrida gera conversas paralelas.
  const { rows } = await pool.query(
    `INSERT INTO ${SCHEMA}.conversations (tenant_id, client_id, inbox_id, contact_id, status)
     VALUES ($1,$2,$3,$4,'open')
     ON CONFLICT (tenant_id, inbox_id, contact_id) WHERE status IN ('open','pending')
     DO NOTHING
     RETURNING id`,
    [tenantId, clientId ?? null, inboxId, contactId],
  )
  if (rows[0]) return { id: rows[0].id, isNew: true }

  // Conflito: a conversa aberta já existe (criada por outra requisição concorrente).
  const { rows: winner } = await pool.query(
    `SELECT id FROM ${SCHEMA}.conversations
      WHERE tenant_id = $1 AND inbox_id = $2 AND contact_id = $3 AND status IN ('open','pending')
      LIMIT 1`,
    [tenantId, inboxId, contactId],
  )
  return { id: winner[0].id, isNew: false }
}

/**
 * Ingestão idempotente: se externalId já foi processado para este tenant, retorna
 * o resultado existente sem duplicar (mensagens reenviadas pelo provider, ex. Evolution).
 */
/** Mede a latência de cada ingestão (E1) sem alterar o resultado nem os erros. */
export async function ingestMessage(input: IngestMessageInput): Promise<IngestResult> {
  const started = Date.now()
  try {
    return await ingestMessageCore(input)
  } finally {
    recordIngestLatency(Date.now() - started)
  }
}

async function ingestMessageCore(input: IngestMessageInput): Promise<IngestResult> {
  const { tenantId, clientId = null, inboxId, contact, direction, senderType, senderId, content,
          contentType = 'text', attachments = [], externalId = null, isPrivate = false, botContext = null } = input
  // Horário da mensagem: o do provider quando informado (reentregas do WhatsApp chegam horas
  // depois do envio original), senão o do próprio processamento.
  const occurredAt = input.occurredAt && !Number.isNaN(input.occurredAt.getTime()) ? input.occurredAt : null

  if (externalId) {
    const { rows: dup } = await pool.query(
      `SELECT id, conversation_id FROM ${SCHEMA}.messages WHERE tenant_id = $1 AND external_id = $2`,
      [tenantId, externalId],
    )
    if (dup[0]) {
      const { rows: conv } = await pool.query(
        `SELECT contact_id FROM ${SCHEMA}.conversations WHERE id = $1`,
        [dup[0].conversation_id],
      )
      return {
        contactId: conv[0]?.contact_id ?? '',
        conversationId: dup[0].conversation_id,
        messageId: null, // sinaliza "já existia" — chamador não deve tratar como nova mensagem
        isNewContact: false,
        isNewConversation: false,
      }
    }
  }

  const { id: contactId, isNew: isNewContact } = await findOrCreateContact(tenantId, clientId, contact)
  const { id: conversationId, isNew: isNewConversation } =
    await findOrCreateConversation(tenantId, clientId, inboxId, contactId)

  if (isNewConversation) {
    await autoAssignConversation(conversationId, inboxId).catch(() => {
      // não bloqueia a ingestão da mensagem — atribuição é best-effort
    })
    await attachSlaPolicy(conversationId, tenantId, inboxId).catch(() => {
      // SLA é best-effort — ausência de política ativa não é erro
    })
  }

  const { rows: msgRows } = await pool.query(
    `INSERT INTO ${SCHEMA}.messages
       (tenant_id, conversation_id, direction, sender_type, sender_id, content, content_type,
        attachments, external_id, is_private, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10, COALESCE($11::timestamptz, now()))
     RETURNING id`,
    [tenantId, conversationId, direction, senderType, senderId ?? null, content ?? null, contentType,
     JSON.stringify(attachments), externalId, isPrivate, occurredAt],
  )
  const messageId = msgRows[0].id

  // Linha do tempo do CRM: toda mensagem de um contato que já tem lead entra no histórico do lead
  // (recebida ou enviada, qualquer que seja o remetente). Idempotente por origem.
  await pool.query(
    `INSERT INTO public.lead_timeline (tenant_id, lead_uuid, tipo_origem, origem_id, occurred_at)
     SELECT $1, c.lead_uuid, 'mensageria_message', $2, COALESCE($4::timestamptz, now())
       FROM ${SCHEMA}.contacts c
      WHERE c.id = $3 AND c.lead_uuid IS NOT NULL
     ON CONFLICT (tipo_origem, origem_id) DO NOTHING`,
    [tenantId, messageId, contactId, occurredAt],
  )

  // last_message_at só avança: uma reentrega antiga nunca puxa a conversa para trás no tempo.
  // first_response_at só é marcado na 1ª mensagem outbound de agent/bot.
  await pool.query(
    `UPDATE ${SCHEMA}.conversations
        SET last_message_at = GREATEST(COALESCE(last_message_at, '-infinity'::timestamptz), COALESCE($4::timestamptz, now())),
            unread_count = CASE WHEN $2 = 'inbound' THEN unread_count + 1 ELSE unread_count END,
            first_response_at = CASE
              WHEN first_response_at IS NULL AND $2 = 'outbound' AND $3 IN ('agent','bot') THEN now()
              ELSE first_response_at
            END
      WHERE id = $1`,
    [conversationId, direction, senderType, occurredAt],
  )

  // "De quem é a bola" da conversa (mesma regra do CRM). Best-effort: não derruba a ingestão.
  await recomputeConversationBola(conversationId).catch((err) => {
    console.error('[mensageria/ingest] falha ao atualizar bola da conversa:', err)
  })

  if (direction === 'outbound' && (senderType === 'agent' || senderType === 'bot')) {
    await checkFirstResponseBreach(conversationId).catch(() => {})
  }

  // G0 — pendência de atendimento (docs/PLANO_PENDENCIA_ATENDIMENTO.md): toda mensagem muda
  // de quem é a bola. Diferente de checkFirstResponseBreach acima (que só olha a 1ª resposta
  // e depois fica cego pra sempre), este estado é contínuo — vale do 2º toque em diante.
  // Best-effort: a reconciliação noturna corrige qualquer falha isolada aqui.
  await touchPendencyByContact(contactId).catch((err) => {
    console.error('[mensageria/ingest] falha ao atualizar pendência de atendimento:', err)
  })

  publishMensageriaEvent(tenantId, {
    type: 'message.created',
    conversationId,
    message: { id: messageId, direction, senderType, content: content ?? null, contentType, attachments, createdAt: new Date().toISOString() },
  })

  // Bot (M4.1/M4.2): só reage a mensagem inbound de contato — a resposta dele reentra em
  // ingestMessage() como outbound/bot, então nunca recursa infinitamente. Best-effort: uma
  // falha do bot nunca deve derrubar a ingestão da mensagem original do contato.
  // E2 (docs/PLANO_MENSAGERIA_ESCALA.md): o bot (LLM, lento) sai da ingestão e vira job na fila.
  // Enfileirar é barato; a drenagem roda em segundo plano e serializa por conversa.
  if (direction === 'inbound' && senderType === 'contact') {
    await enqueueJob({ tenantId, conversationId, type: 'bot_reply', payload: { botContext }, awaitCompletion: input.awaitBot === true })
  }

  return { contactId, conversationId, messageId, isNewContact, isNewConversation }
}
