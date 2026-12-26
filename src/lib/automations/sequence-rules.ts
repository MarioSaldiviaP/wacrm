import type { SupabaseClient } from '@supabase/supabase-js'
import { findDemoTagIds } from '@/lib/contacts/demo-chat'
import { isValidTimeZone, isWithinTimeWindow, minutesInTimeZone } from './time-of-day'

// ------------------------------------------------------------
// Sequence rules.
//
// A follow-up sequence is an automation with waits in it: "three hours
// later, write again". On its own that is a liability — the wait fires
// whether or not the customer answered in the meantime, at any hour of
// the night, into a thread a teammate has taken over.
//
// These rules live on the automation (`trigger_config.rules`) and are
// checked every time one of its waits comes due, just before the run
// goes on. They can end the run ("the contact replied") or hold it
// ("it is 3 a.m."), never change what the steps do.
//
// `judgeSequence` is pure: the facts are read once by
// `loadSequenceFacts` and handed in, so every rule can be tested
// without a database.
// ------------------------------------------------------------

export interface SequenceRules {
  /** End the run when the contact wrote after it started. */
  stop_on_reply?: boolean
  /** End the run when a person owns the thread: it is assigned, the bot
   *  is switched off on it, a teammate's pause is running, or a
   *  teammate wrote after the run started. */
  stop_on_human?: boolean
  /** Go on only when the last message on the thread is ours and ends
   *  in a question — something was actually left unanswered. */
  open_question_only?: boolean
  /** Go on only while WhatsApp's 24-hour service window is open, so a
   *  free-form message can still be delivered. */
  service_window_only?: boolean
  /** End the run when the contact carries any of these tags. */
  skip_tag_ids?: string[]
  /** End the run when the contact has an open deal in any of these stages. */
  skip_stage_ids?: string[]
  /** "HH:mm-HH:mm". Outside it the run is held until the window opens. */
  hours?: string
  /** IANA zone for `hours`. Required when `hours` is set. */
  timezone?: string
}

export type StopReason =
  | 'demo_chat'
  | 'replied'
  | 'human'
  | 'tag'
  | 'stage'
  | 'no_open_question'
  | 'window_closed'
  /** The deal left the stage that started the run (see `runOver`). */
  | 'moved_on'
  | 'opted_out'

export type RulesVerdict =
  | { kind: 'go' }
  | { kind: 'stop'; reason: StopReason }
  | { kind: 'postpone'; until: Date }

export const SEQUENCE_RULE_LIMITS = {
  /** Tags / stages a rule may list. */
  maxIds: 20,
  /** Leave this much of the 24 hours unused: a message sent in the last
   *  minutes can reach Meta after the window shut. */
  windowMarginMs: 10 * 60 * 1000,
} as const

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000

const HOURS_RE = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/

/** "09:00-20:30", both ends on the clock and not the same minute. */
export function isValidHours(value: unknown): value is string {
  if (typeof value !== 'string' || !HOURS_RE.test(value)) return false
  const [from, to] = value.split('-')
  return from !== to
}

function idList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const v of value) {
    if (typeof v !== 'string') continue
    const id = v.trim()
    if (id && !out.includes(id)) out.push(id)
    if (out.length >= SEQUENCE_RULE_LIMITS.maxIds) break
  }
  return out
}

/**
 * The rules an automation carries, cleaned up — or null when it has
 * none, which is every automation written before this existed. Bad
 * values are dropped rather than trusted: `trigger_config` is free-form
 * JSON that the API stores as sent.
 */
export function readSequenceRules(triggerConfig: unknown): SequenceRules | null {
  if (!triggerConfig || typeof triggerConfig !== 'object') return null
  const raw = (triggerConfig as Record<string, unknown>).rules
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>

  const rules: SequenceRules = {}
  if (r.stop_on_reply === true) rules.stop_on_reply = true
  if (r.stop_on_human === true) rules.stop_on_human = true
  if (r.open_question_only === true) rules.open_question_only = true
  if (r.service_window_only === true) rules.service_window_only = true
  const tags = idList(r.skip_tag_ids)
  if (tags.length > 0) rules.skip_tag_ids = tags
  const stages = idList(r.skip_stage_ids)
  if (stages.length > 0) rules.skip_stage_ids = stages
  // Hours without a usable zone would be read in UTC and hold messages
  // at the wrong time of day, so the pair is taken together or not at all.
  if (isValidHours(r.hours) && isValidTimeZone(r.timezone)) {
    rules.hours = r.hours
    rules.timezone = r.timezone
  }
  return Object.keys(rules).length > 0 ? rules : null
}

/**
 * True when a message leaves a question hanging: its last sentence mark
 * is a question mark. Trailing emoji, quotes, brackets and WhatsApp's
 * `*bold*` / `_italic_` markers are looked past.
 */
export function endsWithQuestion(text: string | null | undefined): boolean {
  if (!text) return false
  const trimmed = text.replace(/[^\p{L}\p{N}?!.…。？！]+$/u, '')
  return /[?？]$/.test(trimmed)
}

/**
 * The next moment the clock in `timeZone` is inside `hours` — `now`
 * itself when it already is. Minute precision. Across a daylight-saving
 * change the result can be an hour off; the rules are checked again
 * when the run comes due, which corrects an early wake-up.
 */
export function nextOpening(now: Date, hours: string, timeZone: string): Date {
  if (isWithinTimeWindow(hours, now, timeZone)) return now
  const [from] = hours.split('-')
  const [h, m] = from.split(':').map(Number)
  const opens = h * 60 + m
  const mins = minutesInTimeZone(now, timeZone)
  const delta = (opens - mins + 1440) % 1440 || 1440
  const startOfMinute = now.getTime() - (now.getTime() % 60_000)
  return new Date(startOfMinute + delta * 60_000)
}

/** What the rules are judged against. Times are epoch milliseconds. */
export interface SequenceFacts {
  /** When this run started; null if it can't be told. */
  startedAt: number | null
  /** The contact's newest message on the thread. */
  lastInboundAt: number | null
  /** The newest message a teammate (not a bot) wrote on the thread. */
  lastHumanAt: number | null
  /** The thread is assigned to someone. */
  assigned: boolean
  /** The bot is switched off on the thread (taken over, or opted out). */
  botOff: boolean
  /** A teammate's pause on the bot runs until then. */
  pausedUntil: number | null
  /** The newest message on the thread, whoever sent it. */
  lastMessage: { fromCustomer: boolean; text: string | null } | null
  /** An earlier wait of this run already found our question hanging.
   *  From then on the newest message is the sequence's own touch, which
   *  need not be a question, so the check is not repeated. */
  questionConfirmed: boolean
  /** Tags on the contact. */
  tagIds: string[]
  /** Stages of the contact's open deals. */
  openStageIds: string[]
  /** The contact is filed as a demo chat (a test, not a prospect). */
  demoChat?: boolean
}

export const NO_FACTS: SequenceFacts = {
  startedAt: null,
  lastInboundAt: null,
  lastHumanAt: null,
  assigned: false,
  botOff: false,
  pausedUntil: null,
  lastMessage: null,
  questionConfirmed: false,
  tagIds: [],
  openStageIds: [],
}

/**
 * Decide what a run that just finished waiting does next. Reasons to
 * stop are checked before the clock: there is no point holding a run
 * until morning that would be ended then anyway.
 */
export function judgeSequence(
  rules: SequenceRules,
  facts: SequenceFacts,
  now: Date = new Date(),
): RulesVerdict {
  const t = now.getTime()
  const since = facts.startedAt

  // A demo chat is the team trying the system, not a prospect: no
  // sequence follows it up, whatever the rules of this one say.
  if (facts.demoChat) return { kind: 'stop', reason: 'demo_chat' }

  if (
    rules.stop_on_reply &&
    since !== null &&
    facts.lastInboundAt !== null &&
    facts.lastInboundAt > since
  ) {
    return { kind: 'stop', reason: 'replied' }
  }

  if (rules.stop_on_human) {
    const paused = facts.pausedUntil !== null && facts.pausedUntil > t
    const wroteSince =
      since !== null && facts.lastHumanAt !== null && facts.lastHumanAt > since
    if (facts.assigned || facts.botOff || paused || wroteSince) {
      return { kind: 'stop', reason: 'human' }
    }
  }

  if (rules.skip_tag_ids?.some((id) => facts.tagIds.includes(id))) {
    return { kind: 'stop', reason: 'tag' }
  }
  if (rules.skip_stage_ids?.some((id) => facts.openStageIds.includes(id))) {
    return { kind: 'stop', reason: 'stage' }
  }

  if (rules.open_question_only && !facts.questionConfirmed) {
    const last = facts.lastMessage
    if (!last || last.fromCustomer || !endsWithQuestion(last.text)) {
      return { kind: 'stop', reason: 'no_open_question' }
    }
  }

  const windowEnds =
    facts.lastInboundAt === null
      ? null
      : facts.lastInboundAt + SERVICE_WINDOW_MS - SEQUENCE_RULE_LIMITS.windowMarginMs
  if (rules.service_window_only && (windowEnds === null || t >= windowEnds)) {
    return { kind: 'stop', reason: 'window_closed' }
  }

  if (rules.hours && rules.timezone) {
    const opens = nextOpening(now, rules.hours, rules.timezone)
    if (opens.getTime() > t) {
      // Waiting for the morning would take it past the 24 hours: end it
      // now instead of holding a run that can no longer be delivered.
      if (rules.service_window_only && windowEnds !== null && opens.getTime() >= windowEnds) {
        return { kind: 'stop', reason: 'window_closed' }
      }
      return { kind: 'postpone', until: opens }
    }
  }

  return { kind: 'go' }
}

function ms(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const n = Date.parse(value)
  return Number.isFinite(n) ? n : null
}

export interface LoadFactsArgs {
  accountId: string
  contactId: string | null
  /** The thread the run belongs to, when the trigger carried one. */
  conversationId?: string | null
  /** The run's log row; its creation time is when the run started. */
  logId: string | null
  /** Carried on the run since an earlier wait (see `questionConfirmed`). */
  questionConfirmed?: boolean
}

/**
 * Read everything the rules look at, scoped to the account. Throws on
 * a database error: the caller must not let a run go on unchecked.
 */
export async function loadSequenceFacts(
  db: SupabaseClient,
  args: LoadFactsArgs,
): Promise<SequenceFacts> {
  const facts: SequenceFacts = {
    ...NO_FACTS,
    questionConfirmed: args.questionConfirmed === true,
    tagIds: [],
    openStageIds: [],
  }

  if (args.logId) {
    const { data, error } = await db
      .from('automation_logs')
      .select('created_at')
      .eq('id', args.logId)
      .eq('account_id', args.accountId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    facts.startedAt = ms((data as { created_at?: string } | null)?.created_at)
  }

  if (!args.contactId) return facts

  // The trigger's own thread, or the contact's most recent one.
  let convQuery = db
    .from('conversations')
    .select('id, assigned_agent_id, ai_autoreply_disabled, ai_paused_until, last_inbound_at')
    .eq('account_id', args.accountId)
    .eq('contact_id', args.contactId)
  convQuery = args.conversationId
    ? convQuery.eq('id', args.conversationId)
    : convQuery.order('updated_at', { ascending: false }).limit(1)
  const { data: conv, error: convErr } = await convQuery.maybeSingle()
  if (convErr) throw new Error(convErr.message)

  if (conv) {
    const c = conv as {
      id: string
      assigned_agent_id: string | null
      ai_autoreply_disabled: boolean | null
      ai_paused_until: string | null
      last_inbound_at: string | null
    }
    facts.assigned = Boolean(c.assigned_agent_id)
    facts.botOff = c.ai_autoreply_disabled === true
    facts.pausedUntil = ms(c.ai_paused_until)
    facts.lastInboundAt = ms(c.last_inbound_at)

    const { data: last, error: lastErr } = await db
      .from('messages')
      .select('sender_type, content_text, created_at')
      .eq('conversation_id', c.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (lastErr) throw new Error(lastErr.message)
    if (last) {
      const m = last as { sender_type: string; content_text: string | null; created_at: string }
      facts.lastMessage = { fromCustomer: m.sender_type === 'customer', text: m.content_text }
      // `last_inbound_at` is kept by a trigger; a thread older than that
      // column has it empty, so the newest message backs it up.
      if (m.sender_type === 'customer') {
        const at = ms(m.created_at)
        if (at !== null && (facts.lastInboundAt === null || at > facts.lastInboundAt)) {
          facts.lastInboundAt = at
        }
      }
    }

    const { data: human, error: humanErr } = await db
      .from('messages')
      .select('created_at')
      .eq('conversation_id', c.id)
      .eq('sender_type', 'agent')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (humanErr) throw new Error(humanErr.message)
    facts.lastHumanAt = ms((human as { created_at?: string } | null)?.created_at)
  }

  // contact_tags has no account column; the contact was checked against
  // the account when the run was dispatched.
  const { data: tags, error: tagErr } = await db
    .from('contact_tags')
    .select('tag_id')
    .eq('contact_id', args.contactId)
  if (tagErr) throw new Error(tagErr.message)
  facts.tagIds = ((tags ?? []) as { tag_id: string }[]).map((r) => r.tag_id)
  if (facts.tagIds.length > 0) {
    // Throws when the tags can't be read, like every other fact here:
    // a sequence does not write to someone it knows nothing about.
    const demoTagIds = await findDemoTagIds(db, args.accountId)
    if (demoTagIds.some((id) => facts.tagIds.includes(id))) facts.demoChat = true
  }

  const { data: deals, error: dealErr } = await db
    .from('deals')
    .select('stage_id')
    .eq('account_id', args.accountId)
    .eq('contact_id', args.contactId)
    .eq('status', 'open')
  if (dealErr) throw new Error(dealErr.message)
  facts.openStageIds = ((deals ?? []) as { stage_id: string }[]).map((r) => r.stage_id)

  return facts
}

/** How many rules are switched on — for the builder's one-line summary. */
export function countSequenceRules(rules: SequenceRules | null): number {
  if (!rules) return 0
  let n = 0
  if (rules.stop_on_reply) n++
  if (rules.stop_on_human) n++
  if (rules.open_question_only) n++
  if (rules.service_window_only) n++
  if (rules.skip_tag_ids?.length) n++
  if (rules.skip_stage_ids?.length) n++
  if (rules.hours) n++
  return n
}

/**
 * `triggerConfig` with its rules replaced. Switched-off rules are left
 * out rather than stored as `false`, and an automation with none loses
 * the `rules` key altogether, so untouched automations keep the exact
 * config they had. Unlike `readSequenceRules` this keeps a half-typed
 * schedule as it is: the builder needs to show what the person typed,
 * and activation refuses it if it is still wrong (validate.ts).
 */
export function withSequenceRules(
  triggerConfig: Record<string, unknown>,
  rules: SequenceRules,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {}
  if (rules.stop_on_reply) clean.stop_on_reply = true
  if (rules.stop_on_human) clean.stop_on_human = true
  if (rules.open_question_only) clean.open_question_only = true
  if (rules.service_window_only) clean.service_window_only = true
  if (rules.skip_tag_ids?.length) clean.skip_tag_ids = idList(rules.skip_tag_ids)
  if (rules.skip_stage_ids?.length) clean.skip_stage_ids = idList(rules.skip_stage_ids)
  if (rules.hours) {
    clean.hours = rules.hours
    if (rules.timezone) clean.timezone = rules.timezone
  }
  const next = { ...triggerConfig }
  delete next.rules
  return Object.keys(clean).length > 0 ? { ...next, rules: clean } : next
}

/**
 * The rules as the builder edits them: like `readSequenceRules`, but a
 * schedule that isn't valid yet is kept so the fields can show it.
 */
export function draftSequenceRules(triggerConfig: unknown): SequenceRules {
  const strict = readSequenceRules(triggerConfig) ?? {}
  const raw =
    triggerConfig && typeof triggerConfig === 'object'
      ? ((triggerConfig as Record<string, unknown>).rules as Record<string, unknown> | undefined)
      : undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return strict
  const draft: SequenceRules = { ...strict }
  if (typeof raw.hours === 'string' && raw.hours) draft.hours = raw.hours
  if (typeof raw.timezone === 'string' && raw.timezone) draft.timezone = raw.timezone
  return draft
}
