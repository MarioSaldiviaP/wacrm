import type { SupabaseClient } from '@supabase/supabase-js'
import { fileCall, type CallLeft } from '@/lib/ai/agent/execute'
import { normalizeSalesProfile } from '@/lib/ai/agent/profile'
import { findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts'
import { isDemoContact } from '@/lib/contacts/demo-chat'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { SendMessageError } from '@/lib/whatsapp/send-message'
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils'
import { applyVisitCall, chatOf } from '@/lib/visits/run'
import type { VoiceConfigRow } from './config'
import type { DemoRecord } from './demo'

// ============================================================
// What a finished call leaves in the CRM: the contact, the call with
// its summary and transcript, the tag that starts the follow-up, and
// how far the person got in the pipeline.
// ============================================================

/**
 * The yes/no the voice agent has to collect (ElevenLabs → agent →
 * Analysis → Data collection, type boolean). The follow-up WhatsApp
 * goes out only on an explicit yes: someone who asked not to be
 * contacted can still be on a call ElevenLabs marks as "successful".
 */
export const ACCEPTS_WHATSAPP_FIELD = 'acepta_whatsapp'

export interface TranscriptTurn {
  role: 'agent' | 'user'
  text: string
  at: number
}

type Json = Record<string, unknown>

const obj = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {}
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null

export function parseTranscript(value: unknown): TranscriptTurn[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    const turn = obj(raw)
    const text = str(turn.message)
    // Turns without words are tool calls; nothing to read in them.
    if (!text) return []
    return [
      {
        role: turn.role === 'user' ? ('user' as const) : ('agent' as const),
        text,
        at: num(turn.time_in_call_secs) ?? 0,
      },
    ]
  })
}

function parseAccepts(analysis: Json): boolean | null {
  const value = obj(obj(analysis.data_collection_results)[ACCEPTS_WHATSAPP_FIELD]).value
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return null
}

/** Yes, no, or unknown. A voicemail picks up, but nobody answered. */
function parseAnswered(metadata: Json, transcript: TranscriptTurn[]): boolean | null {
  if (obj(obj(metadata.features_usage).voicemail_detection).used === true) return false
  if (transcript.some((turn) => turn.role === 'user')) return true
  return obj(metadata.phone_call).call_result === 'answered' ? true : null
}

const INTEREST_WORDS: Record<string, NonNullable<DemoRecord['interest']>> = {
  alto: 'high', medio: 'medium', bajo: 'low', ninguno: 'none',
}

/**
 * What the agent collected about the demonstration, from the optional
 * data-collection fields `interes` (alto, medio, bajo, ninguno),
 * `dolor`, `dudas`, `acuerdo` and `proximo_paso`. Whatever it did not
 * collect stays out, for the team to write.
 */
function parseCollected(analysis: Json): Json {
  const value = (name: string) => str(obj(obj(analysis.data_collection_results)[name]).value)
  return {
    interest: INTEREST_WORDS[value('interes')?.toLowerCase() ?? ''] ?? null,
    pain: value('dolor'),
    questions: value('dudas'),
    agreement: value('acuerdo'),
    next_step: value('proximo_paso'),
  }
}

/** The phone of the person, with its `+`; null for a browser call. */
function phoneOf(data: Json): string | null {
  const phone =
    str(obj(obj(data.metadata).phone_call).external_number) ?? str(data.user_id)
  return phone && parseInternationalPhone(phone) ? phone : null
}

export type VoiceEventResult = 'saved' | 'duplicate' | 'ignored'

/**
 * Applies one webhook delivery. Safe to repeat: the call is one row per
 * conversation id, and its effects run once. Throws when the database
 * fails, so the delivery is answered with an error and can be retried.
 */
export async function applyVoiceEvent(
  db: SupabaseClient,
  config: VoiceConfigRow,
  payload: unknown,
): Promise<VoiceEventResult> {
  const event = obj(payload)
  const data = obj(event.data)
  const conversationId = str(data.conversation_id)
  if (!conversationId) return 'ignored'
  if (event.type === 'call_initiation_failure') {
    return applyFailure(db, config.account_id, conversationId, data)
  }
  // `post_call_audio` carries the recording itself; the card asks
  // ElevenLabs for it when someone presses play.
  if (event.type !== 'post_call_transcription') return 'ignored'

  const accountId = config.account_id
  const { data: known, error: knownError } = await db
    .from('voice_calls')
    .select('id, contact_id, callee, processed_at, interest, pain, questions, agreement, next_step')
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (knownError) throw new Error(`voice_calls: ${knownError.message}`)
  if (known?.processed_at) return 'duplicate'

  const metadata = obj(data.metadata)
  const analysis = obj(data.analysis)
  const direction =
    obj(metadata.phone_call).direction === 'inbound' ? 'inbound' : 'outbound'
  const phone = phoneOf(data)

  let contactId = (known?.contact_id as string | null | undefined) ?? null
  // A salesperson who was asked about their visits is not a customer.
  if (!contactId && phone && !known?.callee) {
    // Only an outgoing call is given the person's name. On an incoming
    // one these are the agent's sample values, i.e. somebody else.
    const vars =
      direction === 'outbound'
        ? obj(obj(data.conversation_initiation_client_data).dynamic_variables)
        : {}
    const owner = await resolveAuditUserId(db, accountId)
    const contact = await findOrCreateContact(db, accountId, owner, {
      phone,
      name: str(vars.nombre),
      company: str(vars.empresa),
    })
    contactId = contact.id
  }

  const transcript = parseTranscript(data.transcript)
  const accepts = parseAccepts(analysis)
  const startedAt = num(metadata.start_time_unix_secs)
  // Only blanks are filled in: what a teammate already wrote stays.
  const written = obj(known)
  const collected = Object.fromEntries(
    Object.entries(parseCollected(analysis)).filter(([key, v]) => v !== null && !written[key]),
  )
  const row = {
    ...collected,
    agent_version: str(data.version_id),
    answered: parseAnswered(metadata, transcript),
    cost_usd: num(metadata.cost_fiat),
    contact_id: contactId,
    agent_name: str(data.agent_name),
    direction,
    phone,
    status: 'done',
    failure_reason: null,
    duration_secs: num(metadata.call_duration_secs),
    summary: str(analysis.transcript_summary),
    transcript,
    has_audio: data.has_audio === true,
    accepts_whatsapp: accepts,
    ...(startedAt ? { started_at: new Date(startedAt * 1000).toISOString() } : {}),
  }
  await saveCall(db, accountId, conversationId, known?.id as string | undefined, row)
  // One about a visit moves that visit, and it is told there.
  const aboutVisit = !!known && (await applyVisitCall(db, accountId, { id: known.id, callee: known.callee ?? null }, analysis, row.answered === true))

  if (
    contactId &&
    config.completed_tag_id &&
    accepts === true &&
    transcript.some((turn) => turn.role === 'user')
  ) {
    // The follow-up is sent on the person's thread, and someone who only
    // talked on the phone has none yet.
    if (phone) {
      try {
        await resolveConversationByPhone(db, accountId, phone)
      } catch (err) {
        // Without WhatsApp connected the call is still worth keeping.
        if (!(err instanceof SendMessageError && err.code === 'whatsapp_not_configured')) throw err
      }
    }
    // Adds the tag at most once and fires `tag_added` only when it did.
    await addContactTagAndDispatch({
      db,
      accountId,
      contactId,
      tagId: config.completed_tag_id,
    })
  }

  // Last, so that a delivery that had to be repeated tells the team once.
  if (contactId && row.answered && !aboutVisit) await file(db, accountId, contactId, { ...row, ...written, ...collected })

  const { error } = await db
    .from('voice_calls')
    .update({ processed_at: new Date().toISOString() })
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
  if (error) throw new Error(`voice_calls: ${error.message}`)
  return 'saved'
}

/** Where the call leaves the person: the same pipeline and the same rules as the chat. */
async function file(db: SupabaseClient, accountId: string, contactId: string, call: CallLeft): Promise<void> {
  const [{ data: ai, error }, ownerUserId, conversationId, demoChat] = await Promise.all([
    db.from('ai_configs').select('agent_pipeline_id, agent_profile, handoff_agent_id, agent_alert_phone').eq('account_id', accountId).maybeSingle(),
    resolveAuditUserId(db, accountId),
    chatOf(db, accountId, contactId),
    isDemoContact(db, accountId, contactId),
  ])
  if (error) throw new Error(`ai_configs: ${error.message}`)
  await fileCall(
    {
      db, accountId, contactId, ownerUserId, conversationId, demoChat,
      pipelineId: ai?.agent_pipeline_id ?? null,
      profile: normalizeSalesProfile(ai?.agent_profile),
      handoffAgentId: ai?.handoff_agent_id ?? null,
      alertPhone: ai?.agent_alert_phone ?? null,
    },
    call,
  )
}

async function saveCall(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  knownId: string | undefined,
  row: Json,
): Promise<void> {
  if (!knownId) {
    const { error } = await db
      .from('voice_calls')
      .insert({ account_id: accountId, conversation_id: conversationId, ...row })
    if (!error) return
    // Another delivery (or the "Call" button) created it meanwhile.
    if (error.code !== '23505') throw new Error(`voice_calls: ${error.message}`)
  }
  const { error } = await db
    .from('voice_calls')
    .update(row)
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
  if (error) throw new Error(`voice_calls: ${error.message}`)
}

/**
 * Busy, no answer. Only for calls started from here: without a row there
 * is no contact to show it on.
 */
async function applyFailure(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  data: Json,
): Promise<VoiceEventResult> {
  const reason = str(data.failure_reason) ?? 'unknown'
  const noAnswer = reason === 'busy' || reason === 'no-answer'
  const { data: rows, error } = await db
    .from('voice_calls')
    .update({ status: 'failed', failure_reason: reason, answered: noAnswer ? false : null })
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
    .eq('status', 'started')
    .select('id, callee')
  if (error) throw new Error(`voice_calls: ${error.message}`)
  for (const call of rows ?? []) await applyVisitCall(db, accountId, { id: call.id, callee: call.callee ?? null }, null, false)
  return rows && rows.length > 0 ? 'saved' : 'ignored'
}
