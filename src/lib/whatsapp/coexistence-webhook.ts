/**
 * Webhook handlers for numbers shared with the WhatsApp Business app
 * ("coexistence", onboarded through Embedded Signup's QR flow — see
 * embedded-signup.ts).
 *
 * Such a number sends through two doors: this CRM (Cloud API) and the
 * phone. Meta reports the phone's side on three extra webhook fields,
 * each with its own `value` shape:
 *
 *   - smb_message_echoes   — a message the business just sent from the
 *                            WhatsApp Business app. Stored as an agent
 *                            message so the thread stays complete.
 *   - history              — the phone's past chats (up to 180 days),
 *                            delivered in chunks after the one-time
 *                            `smb_app_data` history request.
 *   - smb_app_state_sync   — the phone's address book: contacts added,
 *                            edited or removed.
 *
 * None of these is "the customer wrote to us", so nothing here bumps
 * unread counts, starts flows, fires automations, invokes the AI
 * assistant or dispatches public webhooks. They only fill in records.
 *
 * ─── Setup requirement (out-of-band) ──────────────────────────────
 * Like the template fields, these are not subscribed by default: in
 * Meta App Dashboard → WhatsApp → Configuration → Webhooks, toggle
 * `smb_message_echoes`, `history` and `smb_app_state_sync`.
 *
 * The route handler owns contact / conversation resolution (it is the
 * single place that knows the dedup rules), so those are injected
 * rather than re-implemented here.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone } from './phone-utils'
import type { WaIdentity } from './wa-identity'

const COEXISTENCE_WEBHOOK_FIELDS = new Set([
  'smb_message_echoes',
  'history',
  'smb_app_state_sync',
])

export function isCoexistenceWebhookField(field: string): boolean {
  return COEXISTENCE_WEBHOOK_FIELDS.has(field)
}

// ============================================================
// Payload shapes
// ============================================================

interface CoexistenceMessage {
  from?: string
  /** Present on echoes (and on business-sent history rows). */
  to?: string
  id?: string
  timestamp?: string
  type?: string
  text?: { body?: string }
  image?: { caption?: string }
  video?: { caption?: string }
  document?: { caption?: string; filename?: string }
  history_context?: { status?: string }
}

interface CoexistenceValue {
  metadata?: { display_phone_number?: string; phone_number_id?: string }
  message_echoes?: CoexistenceMessage[]
  history?: Array<{
    metadata?: { phase?: number; chunk_order?: number; progress?: number }
    threads?: Array<{ id?: string; messages?: CoexistenceMessage[] }>
    errors?: Array<{ code?: number; title?: string; message?: string }>
  }>
  state_sync?: Array<{
    type?: string
    action?: string
    contact?: { full_name?: string; first_name?: string; phone_number?: string }
  }>
}

export interface CoexistenceConfig {
  id: string
  account_id: string
  user_id: string
}

export interface CoexistenceDeps {
  admin: SupabaseClient
  /** Resolve (and authorise) the account that owns a phone_number_id. */
  resolveConfig: (phoneNumberId: string | undefined) => Promise<CoexistenceConfig | null>
  findOrCreateContact: (
    accountId: string,
    ownerUserId: string,
    identity: WaIdentity
  ) => Promise<{ contact: { id: string } } | null>
  findOrCreateConversation: (
    accountId: string,
    ownerUserId: string,
    contactId: string
  ) => Promise<{
    conversation: { id: string; last_message_at?: string | null }
    created: boolean
  } | null>
}

// ============================================================
// Pure helpers (unit-tested)
// ============================================================

/** Message types the echo / history feeds carry no readable body for. */
const MEDIA_TYPES = new Set(['image', 'video', 'document', 'audio', 'sticker', 'media_placeholder'])

/**
 * Text to store for a phone-side message.
 *
 * Media bodies are not mirrored on this path (history only sends a
 * placeholder, and echoes would need a second authenticated fetch per
 * file), so a media message is stored as a labelled text row — the
 * caption when there is one — rather than as a broken attachment.
 * Returns null for control messages (`revoke`, `edit`) and anything
 * with nothing to show.
 */
export function coexistenceMessageText(message: CoexistenceMessage): string | null {
  const type = message.type ?? ''
  if (type === 'text') {
    const body = message.text?.body?.trim()
    return body ? body : null
  }
  if (type === 'revoke' || type === 'edit' || type === 'reaction') return null
  if (MEDIA_TYPES.has(type)) {
    const label = type === 'media_placeholder' ? 'media' : type
    const caption =
      message.image?.caption ??
      message.video?.caption ??
      message.document?.caption ??
      message.document?.filename ??
      ''
    return caption.trim() ? `[${label}] ${caption.trim()}` : `[${label}]`
  }
  return type ? `[${type}]` : null
}

/** Meta seconds-since-epoch string → ISO, or null when unparseable. */
export function coexistenceTimestampToIso(timestamp: string | undefined): string | null {
  const seconds = Number.parseInt(timestamp ?? '', 10)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return new Date(seconds * 1000).toISOString()
}

/**
 * Who sent a history row. `from` is the customer's number on their
 * messages and the business number on ours; compare against the thread
 * id (the customer) so a formatting difference in the business number
 * can't flip the direction.
 */
export function historyMessageDirection(
  message: CoexistenceMessage,
  threadId: string
): 'customer' | 'agent' {
  const from = normalizePhone(message.from ?? '')
  return from && from === normalizePhone(threadId) ? 'customer' : 'agent'
}

/** History delivery state → the `messages.status` CHECK vocabulary. */
export function historyMessageStatus(
  direction: 'customer' | 'agent',
  rawStatus: string | undefined
): 'sent' | 'delivered' | 'read' | 'failed' {
  if (direction === 'customer') return 'delivered'
  switch ((rawStatus ?? '').toUpperCase()) {
    case 'READ':
    case 'PLAYED':
      return 'read'
    case 'DELIVERED':
      return 'delivered'
    case 'ERROR':
      return 'failed'
    default:
      return 'sent'
  }
}

function phoneIdentity(phone: string, name = ''): WaIdentity {
  return {
    phone: normalizePhone(phone),
    waUserId: null,
    waParentUserId: null,
    waUsername: null,
    name: name.trim(),
  }
}

// ============================================================
// Entry point
// ============================================================

export async function handleCoexistenceWebhookChange(
  change: { field: string; value: unknown },
  deps: CoexistenceDeps
): Promise<void> {
  const value = (change.value ?? {}) as CoexistenceValue
  const config = await deps.resolveConfig(value.metadata?.phone_number_id)
  if (!config) return

  if (change.field === 'smb_message_echoes') {
    for (const echo of value.message_echoes ?? []) {
      await storeEcho(echo, config, deps)
    }
    return
  }

  if (change.field === 'history') {
    for (const chunk of value.history ?? []) {
      if (chunk.errors?.length) {
        // 2593109 = the business declined to share its chat history
        // during onboarding. Not a failure: new messages still flow.
        console.info(
          '[webhook] history sync not available:',
          chunk.errors.map((e) => `${e.code ?? '?'} ${e.message ?? e.title ?? ''}`).join('; ')
        )
        continue
      }
      for (const thread of chunk.threads ?? []) {
        await storeHistoryThread(thread, config, deps)
      }
    }
    return
  }

  if (change.field === 'smb_app_state_sync') {
    for (const item of value.state_sync ?? []) {
      // Only additions / edits. A contact deleted from the phone's
      // address book stays in the CRM: its conversations and deals
      // live here and must not vanish because of a phone-side tidy-up.
      if (item.type !== 'contact' || item.action !== 'add') continue
      const phone = normalizePhone(item.contact?.phone_number ?? '')
      if (!phone) continue
      const name = item.contact?.full_name ?? item.contact?.first_name ?? ''
      await deps.findOrCreateContact(
        config.account_id,
        config.user_id,
        phoneIdentity(phone, name)
      )
    }
  }
}

// ============================================================
// Writers
// ============================================================

async function resolveThread(
  customerPhone: string,
  config: CoexistenceConfig,
  deps: CoexistenceDeps
) {
  const identity = phoneIdentity(customerPhone)
  if (!identity.phone) return null
  const contactOutcome = await deps.findOrCreateContact(
    config.account_id,
    config.user_id,
    identity
  )
  if (!contactOutcome) return null
  const convResult = await deps.findOrCreateConversation(
    config.account_id,
    config.user_id,
    contactOutcome.contact.id
  )
  if (!convResult) return null
  return { contactId: contactOutcome.contact.id, conversation: convResult.conversation }
}

async function storeEcho(
  echo: CoexistenceMessage,
  config: CoexistenceConfig,
  deps: CoexistenceDeps
): Promise<void> {
  if (!echo.id || !echo.to) return
  const text = coexistenceMessageText(echo)
  if (text === null) {
    // revoke / edit / reaction: the thread already holds the original;
    // rewriting or deleting CRM history from a phone action is not
    // something this path does.
    console.info('[webhook] phone-side control message ignored:', echo.type, echo.id)
    return
  }

  const thread = await resolveThread(echo.to, config, deps)
  if (!thread) return

  const sentAt = coexistenceTimestampToIso(echo.timestamp) ?? new Date().toISOString()

  // Same idempotency boundary as inbound messages: the unique index on
  // (conversation_id, message_id) turns a Meta retry into a no-op.
  const { data: inserted, error } = await deps.admin
    .from('messages')
    .upsert(
      {
        conversation_id: thread.conversation.id,
        sender_type: 'agent',
        content_type: 'text',
        content_text: text,
        message_id: echo.id,
        status: 'sent',
        created_at: sentAt,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )
    .select('id')

  if (error) {
    console.error('[webhook] failed to store phone-side message:', error.message)
    return
  }
  if (!inserted || inserted.length === 0) return

  const { error: convError } = await deps.admin
    .from('conversations')
    .update({
      last_message_text: text,
      last_message_at: sentAt,
      updated_at: new Date().toISOString(),
    })
    .eq('id', thread.conversation.id)
    .eq('account_id', config.account_id)
  if (convError) {
    console.error('[webhook] failed to update conversation after echo:', convError.message)
  }

  // A person answering from the phone is the same "human is here"
  // signal as a reply from the inbox: yield any bot flow in progress.
  const { error: pauseError } = await deps.admin
    .from('flow_runs')
    .update({
      status: 'paused_by_agent',
      ended_at: new Date().toISOString(),
      end_reason: 'agent_replied',
    })
    .eq('account_id', config.account_id)
    .eq('contact_id', thread.contactId)
    .eq('status', 'active')
  if (pauseError) {
    console.error('[flows] pause-on-phone-reply failed:', pauseError.message)
  }
}

async function storeHistoryThread(
  thread: { id?: string; messages?: CoexistenceMessage[] },
  config: CoexistenceConfig,
  deps: CoexistenceDeps
): Promise<void> {
  const threadId = thread.id ?? ''
  const messages = thread.messages ?? []
  if (!normalizePhone(threadId) || messages.length === 0) return

  const rows: Array<Record<string, unknown>> = []
  let newest: { at: string; text: string } | null = null

  for (const message of messages) {
    if (!message.id) continue
    const text = coexistenceMessageText(message)
    const createdAt = coexistenceTimestampToIso(message.timestamp)
    if (text === null || !createdAt) continue
    const direction = historyMessageDirection(message, threadId)
    rows.push({
      sender_type: direction,
      content_type: 'text',
      content_text: text,
      message_id: message.id,
      status: historyMessageStatus(direction, message.history_context?.status),
      created_at: createdAt,
    })
    if (!newest || createdAt > newest.at) newest = { at: createdAt, text }
  }
  if (rows.length === 0) return

  const resolved = await resolveThread(threadId, config, deps)
  if (!resolved) return

  const { error } = await deps.admin
    .from('messages')
    .upsert(
      rows.map((row) => ({ ...row, conversation_id: resolved.conversation.id })),
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )
  if (error) {
    console.error('[webhook] failed to store history thread:', error.message)
    return
  }

  // Only move the conversation's summary forward. History is the past:
  // it must not overwrite a newer live message, and never touches
  // unread counts.
  const currentLast = resolved.conversation.last_message_at ?? null
  if (newest && (!currentLast || newest.at > new Date(currentLast).toISOString())) {
    const { error: convError } = await deps.admin
      .from('conversations')
      .update({
        last_message_text: newest.text,
        last_message_at: newest.at,
        updated_at: new Date().toISOString(),
      })
      .eq('id', resolved.conversation.id)
      .eq('account_id', config.account_id)
    if (convError) {
      console.error('[webhook] failed to update conversation after history:', convError.message)
    }
  }
}
