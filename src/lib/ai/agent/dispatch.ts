import type { SupabaseClient } from '@supabase/supabase-js'
import { AiError, type AiConfig } from '../types'
import { aiRequestTimeoutMs } from '../defaults'
import { retrieveKnowledge } from '../knowledge'
import { logAiUsage } from '../usage'
import { engineSendText } from '@/lib/flows/meta-send'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { AGENT_BAD_REQUEST } from './anthropic'
import {
  buildAgentMessages,
  describeCustomerMessage,
  hasImages,
  latestCustomerText,
  withoutImages,
} from './context'
import {
  AGENT_DEFAULTS,
  AGENT_MAX_REPLIES_PER_DAY,
} from './defaults'
import {
  clearUnansweredFlag,
  createAgentExecutor,
  flagUnanswered,
  type AgentExecContext,
} from './execute'
import { isTeamAlertPhone } from './team-alert'
import { isDemoContact } from '@/lib/contacts/demo-chat'
import { SERVICE_WINDOW_MS } from '@/lib/automations/sequence-rules'
import { createAgentImageLoader } from './media'
import { buildAgentSystem, runAgentTurn, type AgentTurnResult } from './run'
import {
  agentToolsFor,
  buildAgentState,
  isAgentToolName,
  type AgentAction,
} from './tools'

// ============================================================
// Sales-agent reply to a freshly-arrived inbound message.
//
// Reached from `dispatchInboundToAiReply` once the gates the two modes
// share have passed (AI on, no deterministic auto-responder, the
// conversation exists). Same contract as the bot it stands in for: it
// owns its try/catch upstream and never throws to the webhook.
// ============================================================

export interface SalesAgentArgs {
  db: SupabaseClient
  config: AiConfig
  accountId: string
  conversationId: string
  contactId: string
  configOwnerUserId: string
  inboundMessageId?: string
  /** Shows "typing…" and marks the inbound read. Best-effort. */
  showTyping: () => Promise<void>
  /** Injected in tests so the debounce doesn't really wait. */
  sleep?: (ms: number) => Promise<void>
}

interface ConversationGate {
  assigned_agent_id: string | null
  ai_autoreply_disabled: boolean | null
  ai_paused_until: string | null
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Senders that are machines, not prospects: platform accounts and
 * one-time codes. Their messages still land in the inbox; the agent
 * just doesn't spend a reply — or start a bot-to-bot loop — on them.
 */
export function isAutomatedSender(
  name: string | null | undefined,
  text: string | null | undefined,
): boolean {
  const n = String(name ?? '').trim().toLowerCase()
  if (
    ['facebook', 'instagram', 'meta', 'whatsapp', 'messenger', 'google', 'microsoft'].includes(n)
  ) {
    return true
  }
  const tx = String(text ?? '')
  return (
    tx.length < 400 &&
    /\b\d{4,8}\b/.test(tx) &&
    /(c[oó]digo de (verificaci[oó]n|confirmaci[oó]n|seguridad|acceso|inicio)|verification code|confirmation code|security code|login code|es tu c[oó]digo|is your (\w+ )?code|no compartas este c[oó]digo|do not share this code)/i.test(
      tx,
    )
  )
}

/** True while a teammate's recent message keeps the agent quiet. */
export function isHumanPauseActive(
  pausedUntil: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!pausedUntil) return false
  const until = Date.parse(pausedUntil)
  return Number.isFinite(until) && until > now
}

/**
 * WhatsApp's 24-hour service window, timed from when the customer wrote
 * (Meta's timestamp, kept as the message's `created_at`) — not from when
 * we got round to processing it. A webhook delayed by an outage can
 * arrive with the window already shut.
 */
export function isServiceWindowOpen(
  customerWroteAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  const at = Date.parse(customerWroteAt ?? '')
  return Number.isFinite(at) && now - at < SERVICE_WINDOW_MS
}

/** The provider turned the request itself down (not auth, not load). */
function isBadRequest(err: unknown): boolean {
  return err instanceof AiError && err.code === AGENT_BAD_REQUEST
}

async function loadGate(
  db: SupabaseClient,
  conversationId: string,
): Promise<ConversationGate | null> {
  const { data, error } = await db
    .from('conversations')
    .select('assigned_agent_id, ai_autoreply_disabled, ai_paused_until')
    .eq('id', conversationId)
    .maybeSingle()
  if (error || !data) return null
  return data as ConversationGate
}

interface LatestMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  message_id: string | null
  content_type: string | null
  content_text: string | null
  created_at: string
}

/** The newest message on the thread, whoever sent it. */
async function latestMessage(
  db: SupabaseClient,
  conversationId: string,
): Promise<LatestMessage | null> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, message_id, content_type, content_text, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return null
  return data[0] as LatestMessage
}

async function repliesInLastDay(
  db: SupabaseClient,
  conversationId: string,
): Promise<number> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count, error } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'bot')
    .eq('ai_generated', true)
    .gte('created_at', since)
  if (error) return 0
  return count ?? 0
}

async function loadActions(
  db: SupabaseClient,
  conversationId: string,
): Promise<AgentAction[]> {
  const { data, error } = await db
    .from('ai_agent_actions')
    .select('tool, detail')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(200)
  if (error || !data) return []
  return (data as { tool: string; detail: string | null }[])
    .filter((r) => isAgentToolName(r.tool))
    .map((r) => ({ tool: r.tool as AgentAction['tool'], detail: r.detail ?? '' }))
}

export async function dispatchInboundToSalesAgent(
  args: SalesAgentArgs,
): Promise<void> {
  const { db, config, accountId, conversationId, contactId, inboundMessageId } =
    args
  const sleep = args.sleep ?? realSleep

  // Let the customer finish. People send three short messages where one
  // would do; answering the first one alone reads as not listening. Each
  // inbound waits, and only the newest of the burst goes on to answer.
  const debounceMs =
    (config.agentDebounceSeconds ?? AGENT_DEFAULTS.debounceSeconds) * 1000
  if (debounceMs > 0) await sleep(debounceMs)

  const newest = await latestMessage(db, conversationId)
  if (!newest) return
  // Someone on the team — or a flow — answered while we waited.
  if (newest.sender_type !== 'customer') return
  // A newer customer message arrived; its own dispatch handles the burst.
  if (inboundMessageId && newest.message_id !== inboundMessageId) return
  // Nothing to react to — a reaction, or a message type Meta couldn't
  // deliver. Without this the agent would answer the previous message
  // a second time.
  if (describeCustomerMessage(newest) === null) return

  // Read the gates after the wait, not before it: a teammate may have
  // taken the thread over in those seconds.
  const gate = await loadGate(db, conversationId)
  if (!gate) return
  if (gate.assigned_agent_id) return // a human owns this thread
  if (gate.ai_autoreply_disabled) return // opted out / turned off here
  if (isHumanPauseActive(gate.ai_paused_until)) return // a teammate just wrote

  const { data: contact } = await db
    .from('contacts')
    .select('name, phone')
    .eq('id', contactId)
    .maybeSingle()
  if (isAutomatedSender(contact?.name as string | null, newest.content_text)) {
    return
  }
  // The number the agent sends its alerts to belongs to someone on the
  // team. When they answer one of those alerts on WhatsApp, the reply
  // lands here as an inbound message — and the agent must not start
  // selling to its own colleague.
  if (isTeamAlertPhone(contact?.phone as string | null, config.agentAlertPhone)) {
    return
  }

  // A chat filed as a demo is the team trying the system: the agent
  // answers it like any other, but it stays out of the pipeline. If the
  // tags can't be read, treat it as a normal chat rather than drop work.
  let demoChat = false
  try {
    demoChat = await isDemoContact(db, accountId, contactId)
  } catch (err) {
    console.error('[ai agent] could not tell whether this is a demo chat:', err)
  }

  const ctx: AgentExecContext = {
    db,
    accountId,
    conversationId,
    contactId,
    ownerUserId: args.configOwnerUserId,
    handoffAgentId: config.handoffAgentId,
    alertPhone: config.agentAlertPhone ?? null,
    demoChat,
    pipelineId: config.agentPipelineId ?? null,
    profile: config.agentProfile ?? null,
  }

  // Meta refuses free text once the 24 hours are over ("Re-engagement
  // message"): the reply would be lost and nobody would know. Leave the
  // chat flagged for a person to open it with a template instead.
  if (!isServiceWindowOpen(newest.created_at)) {
    await flagUnanswered(ctx, 'window_closed').catch(() => {})
    return
  }

  if ((await repliesInLastDay(db, conversationId)) >= AGENT_MAX_REPLIES_PER_DAY) {
    console.warn(
      `[ai agent] conversation ${conversationId} reached the daily reply cap — standing down.`,
    )
    return
  }

  const acctLimit = checkRateLimit(
    `ai-autoreply:${accountId}`,
    RATE_LIMITS.aiAutoReplyAccount,
  )
  if (!acctLimit.success) {
    console.warn(
      `[ai agent] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
    )
    return
  }

  const messages = await buildAgentMessages(db, conversationId, {
    loadImage: createAgentImageLoader(db, accountId),
  })
  if (messages.length === 0) return
  if (messages[messages.length - 1].role !== 'user') return

  await args.showTyping()

  const knowledge = await retrieveKnowledge(
    db,
    accountId,
    config,
    latestCustomerText(messages),
  )
  // Read once, before the turn: the system prompt must not change
  // between tool rounds (see `runAgentTurn`).
  const profile = config.agentProfile ?? null
  const state = buildAgentState(await loadActions(db, conversationId), profile)
  const system = buildAgentSystem({
    userPrompt: config.systemPrompt,
    knowledge,
    state,
    timezone: config.agentTimezone || AGENT_DEFAULTS.timezone,
    profile,
  })
  const tools = agentToolsFor(profile)

  const execute = createAgentExecutor(ctx)
  let toolsRun = 0
  const turn = (transcript: typeof messages) =>
    runAgentTurn({
      apiKey: config.apiKey,
      model: config.model,
      system,
      messages: transcript,
      tools,
      timeoutMs: aiRequestTimeoutMs(),
      executeTool: (name, input) => {
        toolsRun++
        return execute(name, input)
      },
    })

  let result: AgentTurnResult
  try {
    try {
      result = await turn(messages)
    } catch (err) {
      // A photo the API won't take (corrupt, odd format) is rejected
      // with a 400 on the first call, before any tool has run. Answer
      // from the descriptions instead of leaving the customer waiting.
      // Once a tool has run the turn is not repeated: its writes and
      // its alert to the team have already happened.
      if (!isBadRequest(err) || !hasImages(messages) || toolsRun > 0) throw err
      console.warn(
        `[ai agent] conversation ${conversationId}: request with photos was rejected — retrying without them.`,
      )
      result = await turn(withoutImages(messages))
    }
  } catch (err) {
    // Provider down, key revoked, timeout. The customer is waiting and
    // nothing will answer them — tell the team, then let the caller log.
    await flagUnanswered(ctx).catch(() => {})
    throw err
  }

  void logAiUsage(db, {
    accountId,
    conversationId,
    mode: 'auto_reply',
    provider: config.provider,
    model: config.model,
    usage: result.usage,
  })

  if (result.problem) {
    console.error(
      `[ai agent] no reply for conversation ${conversationId}: ${result.problem}`,
    )
    await flagUnanswered(ctx).catch(() => {})
    return
  }
  if (!result.reply) return // the model chose silence

  // The turn took seconds. If the customer wrote again, that message's
  // own dispatch answers with the full picture; if a teammate stepped
  // in, their word stands. Either way this reply is stale.
  const after = await latestMessage(db, conversationId)
  if (!after || after.sender_type !== 'customer') return
  if (inboundMessageId && after.message_id !== inboundMessageId) return
  const gateAfter = await loadGate(db, conversationId)
  if (!gateAfter || gateAfter.assigned_agent_id) return
  if (isHumanPauseActive(gateAfter.ai_paused_until)) return
  // `ai_autoreply_disabled` is deliberately not re-checked: an opt-out
  // recorded in this very turn sets it, and the goodbye still goes out.

  await engineSendText({
    accountId,
    userId: args.configOwnerUserId,
    conversationId,
    contactId,
    text: result.reply,
    aiGenerated: true,
  })
  await clearUnansweredFlag(ctx).catch(() => {})
}
