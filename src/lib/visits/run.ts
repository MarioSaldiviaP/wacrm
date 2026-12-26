import type { SupabaseClient } from '@supabase/supabase-js'
import { AGENT_DEFAULTS } from '@/lib/ai/agent/defaults'
import { notifyTeam, optOut } from '@/lib/ai/agent/execute'
import { hasOptedOut } from '@/lib/contacts/demo-chat'
import { alertParam } from '@/lib/ai/agent/team-alert'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { engineSendTemplate, engineSendText } from '@/lib/automations/meta-send'
import { SEQUENCE_RULE_LIMITS, SERVICE_WINDOW_MS } from '@/lib/automations/sequence-rules'
import { isValidTimeZone } from '@/lib/automations/time-of-day'
import { getT } from '@/lib/i18n/translate'
import { loadVoiceConfig, visitLine, type VoiceLine } from '@/lib/voice/config'
import { startOutboundCall, VoiceApiError } from '@/lib/voice/elevenlabs'
import { readVisitCall, type HeardVisit, type VisitCallVariables } from '@/lib/voice/visit-agent'
import { persistBotMessage } from '@/lib/whatsapp/engine-send'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { SendMessageError } from '@/lib/whatsapp/send-message'
import { MARK, nextStep, type VisitStep } from './plan'
import { closeVisit, VISIT_ROW, type VisitRow, type VisitSaid } from './store'
import { VISIT_TEMPLATE, visitParams, visitText, visitWhen, type VisitMessage } from './templates'

// ============================================================
// Takes the steps of a visit when their time comes (plan.ts says when).
//
// Each step is tried once. One that can't be done is written on the
// visit with its reason and handed to the team: a customer never gets
// the same message twice, and nothing is lost in silence.
// ============================================================

const t = getT('Visits')
const LOCALE = process.env.NEXT_PUBLIC_APP_LOCALE ?? 'en'
const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Older than this it is somebody else's story: turning visits on doesn't dig it up. */
export const LOOK_BACK_MS = 14 * DAY
/** A call to a salesperson stays short. The rest waits for the next one. */
const VISITS_PER_CALL = 5

/** Why a step was not done. */
type Problem = 'no_phone' | 'opted_out' | 'not_connected' | 'no_template' | 'not_sent' | 'calls_off' | 'wrote' | 'not_called'

/** What the steps need to know about the account. */
export interface Office {
  id: string
  name: string
  zone: string
  on: boolean
  /** In a demo a message stays in its chat and no phone rings. */
  demo: boolean
  handoffAgentId: string | null
  alertPhone: string | null
  /** Null while it can't phone: then a person of the team asks. */
  line: VoiceLine | null
}

export async function officeOf(db: SupabaseClient, accountId: string): Promise<Office> {
  const [account, ai, voice] = await Promise.all([
    db.from('accounts').select('name, visits_on, demo_world').eq('id', accountId).maybeSingle(),
    db.from('ai_configs').select('agent_timezone, handoff_agent_id, agent_alert_phone').eq('account_id', accountId).maybeSingle(),
    loadVoiceConfig(db, accountId),
  ])
  if (account.error || !account.data) throw new Error(`accounts: ${account.error?.message ?? 'not found'}`)
  if (ai.error) throw new Error(`ai_configs: ${ai.error.message}`)
  return {
    id: accountId,
    name: account.data.name,
    zone: isValidTimeZone(ai.data?.agent_timezone) ? ai.data.agent_timezone : AGENT_DEFAULTS.timezone,
    on: account.data.visits_on === true,
    demo: !!account.data.demo_world,
    handoffAgentId: ai.data?.handoff_agent_id ?? null,
    alertPhone: ai.data?.agent_alert_phone ?? null,
    line: visitLine(voice),
  }
}

interface Person {
  id: string
  name: string | null
  phone: string | null
}
type People = Map<string, Person>

async function peopleOf(db: SupabaseClient, visits: VisitRow[]): Promise<People> {
  const { data, error } = await db.from('contacts').select('id, name, phone').in('id', visits.map((v) => v.contact_id))
  if (error) throw new Error(`contacts: ${error.message}`)
  return new Map(((data ?? []) as Person[]).map((p) => [p.id, p]))
}

const international = (phone: string | null | undefined) => {
  const digits = normalizePhone(phone ?? '')
  return digits.length >= 8 ? `+${digits}` : null
}
const hasName = (p: Person | undefined) => /\p{L}/u.test(p?.name ?? '')
const nameOf = (p: Person | undefined) => (hasName(p) ? p!.name!.trim() : (international(p?.phone) ?? t('someCustomer')))
const firstName = (name: string) => name.trim().split(/\s+/)[0]
const sellerOf = (visit: VisitRow) => visit.seller?.trim() || t('someSeller')

/** The chat they already have, if any. */
export async function chatOf(db: SupabaseClient, accountId: string, contactId: string): Promise<string | null> {
  const { data } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)
  return data?.[0]?.id ?? null
}

// ------------------------------------------------------------ the messages

async function approvedLanguage(db: SupabaseClient, accountId: string, name: string): Promise<string | null> {
  const { data, error } = await db.from('message_templates').select('language, status').eq('account_id', accountId).eq('name', name)
  if (error) throw new Error(`message_templates: ${error.message}`)
  return (data ?? []).find((row) => String(row.status ?? '').toUpperCase() === 'APPROVED')?.language ?? null
}

async function write(
  db: SupabaseClient, office: Office, visit: VisitRow, person: Person | undefined, message: VisitMessage, now: number,
): Promise<Problem | null> {
  const phone = international(person?.phone)
  if (!phone) return 'no_phone'
  if (await hasOptedOut(db, office.id, visit.contact_id)) return 'opted_out'
  const params = visitParams(
    message, { name: person?.name ?? null, startsAt: visit.starts_at!, seller: visit.seller }, office.zone, LOCALE,
  ).map(alertParam)
  if (office.demo) {
    const chatId = await chatOf(db, office.id, visit.contact_id)
    const text = visitText(message, params, LOCALE)
    if (chatId) {
      await persistBotMessage(db, {
        accountId: office.id, conversationId: chatId, lastMessageText: text,
        row: { content_type: 'text', content_text: text, message_id: `demo-${crypto.randomUUID()}`, status: 'sent' },
      })
    }
    return null
  }

  const { conversationId } = await resolveConversationByPhone(db, office.id, phone)
  const { data: chat, error } = await db.from('conversations').select('last_inbound_at').eq('id', conversationId).maybeSingle()
  if (error) throw new Error(`conversations: ${error.message}`)
  const to = {
    accountId: office.id, userId: await resolveAuditUserId(db, office.id), conversationId, contactId: visit.contact_id,
  }
  const closes = chat?.last_inbound_at ? Date.parse(chat.last_inbound_at) + SERVICE_WINDOW_MS - SEQUENCE_RULE_LIMITS.windowMarginMs : 0
  if (now < closes) {
    await engineSendText({ ...to, text: visitText(message, params, LOCALE) })
    return null
  }
  const language = await approvedLanguage(db, office.id, VISIT_TEMPLATE[message])
  if (!language) return 'no_template'
  await engineSendTemplate({ ...to, templateName: VISIT_TEMPLATE[message], language, params })
  return null
}

// ------------------------------------------------------------ the calls

type CallStep = 'seller' | 'customer'
const isCall = (step: VisitStep): step is CallStep => step === 'seller' || step === 'customer'

const phoneFor = (step: CallStep, visit: VisitRow, people: People) =>
  step === 'seller' ? visit.seller_phone : international(people.get(visit.contact_id)?.phone)

/** One call at a time, and one a day to the same person. Not being able to tell means no. */
async function lineIsFree(db: SupabaseClient, accountId: string, phone: string, now: number): Promise<boolean> {
  const { data, error } = await db
    .from('voice_calls')
    .select('phone, status, created_at')
    .eq('account_id', accountId)
    .gte('created_at', new Date(now - 20 * HOUR).toISOString())
  if (error) return false
  return (data ?? []).every(
    (c) => c.phone !== phone && !(c.status === 'started' && Date.parse(c.created_at) > now - HOUR / 6),
  )
}

function callVariables(office: Office, visits: VisitRow[], people: People, step: CallStep): VisitCallVariables {
  const [visit] = visits
  const person = people.get(visit.contact_id)
  const customer = nameOf(person)
  const day = visitWhen(visit.starts_at!, office.zone, LOCALE, false)
  const business = office.name
  const visitas = visits
    .map((v) => `- ${nameOf(people.get(v.contact_id))}: ${v.title}, ${visitWhen(v.starts_at!, office.zone, LOCALE)}`)
    .join('\n')
  if (step === 'customer') {
    const named = hasName(person) ? 'yes' : 'no'
    return {
      saludo: t('call.customerHello', { named, name: firstName(customer), business, day }),
      quien: t('call.customerWho', { customer }),
      visitas,
      objetivo: t('call.customerGoal'),
    }
  }
  const seller = visit.seller?.trim() ?? ''
  return {
    saludo: t('call.sellerHello', { named: seller ? 'yes' : 'no', name: firstName(seller), business, count: visits.length, customer, day }),
    quien: t('call.sellerWho', { seller: seller || t('someSeller') }),
    visitas,
    objetivo: t('call.sellerGoal'),
  }
}

async function ring(
  db: SupabaseClient, office: Office, visits: VisitRow[], people: People, step: CallStep,
): Promise<Problem | null> {
  const [visit] = visits
  const phone = phoneFor(step, visit, people)
  if (!office.line) return 'calls_off'
  if (!phone) return 'no_phone'
  if (step === 'customer') {
    if (await hasOptedOut(db, office.id, visit.contact_id)) return 'opted_out'
    const { data: chats, error } = await db.from('conversations').select('last_inbound_at').eq('account_id', office.id).eq('contact_id', visit.contact_id)
    if (error) throw new Error(`conversations: ${error.message}`)
    // They are answering: whoever reads the chat knows more than a call would.
    if ((chats ?? []).some((c) => c.last_inbound_at && Date.parse(c.last_inbound_at) > Date.parse(visit.starts_at!))) return 'wrote'
  }

  // Written before dialing, so the answer always has where to land.
  const variables = callVariables(office, visits, people, step)
  const { data: row, error } = await db
    .from('voice_calls')
    .insert({
      account_id: office.id,
      contact_id: step === 'customer' ? visit.contact_id : null,
      callee: step === 'seller' ? sellerOf(visit) : null,
      conversation_id: `visit:${crypto.randomUUID()}`,
      phone,
      status: 'started',
      scenario: variables.visitas,
      objective: variables.objetivo,
    })
    .select('id')
    .single()
  if (error || !row) throw new Error(`voice_calls: ${error?.message ?? 'not saved'}`)
  const linked = await db.from('care_items').update({ call_id: row.id }).in('id', visits.map((v) => v.id))
  if (linked.error) throw new Error(`care_items: ${linked.error.message}`)

  const { apiKey, agentId, phoneNumberId } = office.line
  try {
    const conversationId = await startOutboundCall(apiKey, { agentId, phoneNumberId, toNumber: phone, variables })
    const saved = await db.from('voice_calls').update({ conversation_id: conversationId }).eq('id', row.id)
    if (saved.error) console.error('[visits] call id not saved:', saved.error.message)
    return null
  } catch (err) {
    console.error('[visits] call:', err instanceof Error ? err.message : err)
    // On a timeout or a 5xx the phone may be ringing: the call stays open.
    if (!(err instanceof VoiceApiError) || err.status >= 500) return null
    await db.from('voice_calls').update({ status: 'failed', failure_reason: 'unknown' }).eq('id', row.id)
    return 'not_called'
  }
}

// ------------------------------------------------------------ telling the team

async function tell(
  db: SupabaseClient, office: Office, visit: VisitRow, person: Person | undefined,
  type: 'ai_agent_handoff' | 'ai_agent_hot_lead', title: string, body: string,
) {
  await notifyTeam(
    {
      db, accountId: office.id, contactId: visit.contact_id, conversationId: await chatOf(db, office.id, visit.contact_id),
      handoffAgentId: office.handoffAgentId, alertPhone: office.alertPhone,
    },
    type, title, body, { name: person?.name ?? null, phone: person?.phone ?? null, company: null },
  )
}

/** Writes down what came of it and lets the team know. */
async function settle(db: SupabaseClient, office: Office, visit: VisitRow, person: Person | undefined, said: VisitSaid) {
  if (!(await closeVisit(db, visit, said))) return
  const what = [t(`outcome.${said.outcome}`), said.reason, said.detail].filter(Boolean).join('. ')
  const source = said.by === 'seller' ? ` ${t('by.seller', { seller: sellerOf(visit) })}.` : ''
  const news = said.outcome === 'interested' ? 'interested' : said.outcome === 'no_answer' ? 'silent' : said.outcome === 'cancelled' ? 'cancelled' : 'result'
  await tell(
    db, office, visit, person, news === 'interested' ? 'ai_agent_hot_lead' : 'ai_agent_handoff', t(`alert.${news}`),
    `${nameOf(person)}, ${visitWhen(visit.starts_at!, office.zone, LOCALE, false)}: ${what}.${source}`,
  )
}

/** The same, said by the customer in the chat. */
export async function visitSaid(db: SupabaseClient, office: Office, visit: VisitRow, said: VisitSaid) {
  await settle(db, office, visit, (await peopleOf(db, [visit])).get(visit.contact_id), said)
}

/** They want another day or hour, and a person has to confirm it. */
export async function visitMoved(db: SupabaseClient, office: Office, visit: VisitRow, words: string) {
  const person = (await peopleOf(db, [visit])).get(visit.contact_id)
  const when = visit.starts_at ? visitWhen(visit.starts_at, office.zone, LOCALE) : ''
  await tell(
    db, office, visit, person, 'ai_agent_handoff', t('alert.change'),
    `${nameOf(person)}: ${[when, words].filter(Boolean).join('. ') || visit.title}`,
  )
}

// ------------------------------------------------------------ one step

/**
 * Takes a step, once: whoever writes its mark first does it. False when
 * somebody else did or the visit changed meanwhile. Only the call to a
 * salesperson covers more than one visit.
 */
export async function takeStep(
  db: SupabaseClient, office: Office, visits: VisitRow[], step: VisitStep, now: number = Date.now(),
): Promise<boolean> {
  const mine: VisitRow[] = []
  for (const visit of visits) {
    const { data, error } = await db
      .from('care_items')
      .update({ [MARK[step]]: new Date(now).toISOString(), problem: null })
      .eq('id', visit.id)
      .eq('status', 'doing')
      .eq('starts_at', visit.starts_at!)
      .is(MARK[step], null)
      .is('outcome', null)
      .select('id')
    if (error) throw new Error(`visit step: ${error.message}`)
    if (data?.length) mine.push(visit)
  }
  if (mine.length === 0) return false
  if (!office.on || (office.demo && isCall(step))) return true

  let why: Problem | null
  let people: People = new Map()
  try {
    people = await peopleOf(db, mine)
    why = isCall(step)
      ? await ring(db, office, mine, people, step)
      : await write(db, office, mine[0], people.get(mine[0].contact_id), step, now)
  } catch (err) {
    console.error(`[visits] ${step}:`, err instanceof Error ? err.message : err)
    const unconnected = err instanceof SendMessageError && err.code === 'whatsapp_not_configured'
    why = isCall(step) ? 'not_called' : unconnected ? 'not_connected' : 'not_sent'
  }
  if (!why) return true

  for (const visit of mine) {
    const { error } = await db.from('care_items').update({ problem: `${step}:${why}` }).eq('id', visit.id)
    if (error) console.error('[visits] problem not saved:', error.message)
    const person = people.get(visit.contact_id)
    const reason = t(step === 'seller' && why === 'no_phone' ? 'problem.no_seller_phone' : `problem.${why}`, {
      seller: sellerOf(visit),
      template: isCall(step) ? '' : VISIT_TEMPLATE[step],
    })
    await tell(
      db, office, visit, person, 'ai_agent_handoff', t(`alert.${step}`),
      `${nameOf(person)}, ${visitWhen(visit.starts_at!, office.zone, LOCALE)}. ${reason}`,
    )
  }
  return true
}

// ------------------------------------------------------------ the clock

async function runAccount(db: SupabaseClient, accountId: string, now: number): Promise<number> {
  // ponytail: the first 200 in hand; page through them if an account ever has more at once.
  const { data, error } = await db
    .from('care_items')
    .select(VISIT_ROW)
    .eq('account_id', accountId)
    .eq('kind', 'visit')
    .eq('status', 'doing')
    .is('outcome', null)
    .gte('starts_at', new Date(now - LOOK_BACK_MS).toISOString())
    .order('starts_at', { ascending: true })
    .limit(200)
  if (error) throw new Error(`visits: ${error.message}`)
  const visits = (data ?? []) as unknown as VisitRow[]
  if (visits.length === 0) return 0

  const office = await officeOf(db, accountId)
  const people = await peopleOf(db, visits)
  let taken = 0
  const rings = new Map<string, { step: CallStep; phone: string; visits: VisitRow[] }>()
  for (const visit of visits) {
    // The call was made and its answer never came back.
    if (visit.customer_called_at && !visit.problem && Date.parse(visit.customer_called_at) < now - DAY) {
      await settle(db, office, visit, people.get(visit.contact_id), { outcome: 'no_answer', by: null })
      taken++
      continue
    }
    const next = nextStep(visit, { zone: office.zone, now, calls: !!office.line })
    if (!next || next.at > now) continue
    const phone = office.line && isCall(next.step) ? phoneFor(next.step, visit, people) : null
    if (phone && isCall(next.step)) {
      const key = `${next.step}:${phone}`
      if (!rings.has(key)) rings.set(key, { step: next.step, phone, visits: [] })
      rings.get(key)!.visits.push(visit)
    } else if (await takeStep(db, office, [visit], next.step, now)) taken++
  }
  // A salesperson hears about all their visits in one call.
  for (const { step, phone, visits: group } of rings.values()) {
    if (!(await lineIsFree(db, accountId, phone, now))) continue
    if (await takeStep(db, office, group.slice(0, step === 'seller' ? VISITS_PER_CALL : 1), step, now)) taken++
  }
  return taken
}

/** Every step that is due, account by account. One that fails doesn't hold the others. */
export async function runVisits(db: SupabaseClient, now: number = Date.now()): Promise<number> {
  const { data, error } = await db.from('accounts').select('id').eq('visits_on', true).is('demo_world', null)
  if (error) throw new Error(`accounts: ${error.message}`)
  let taken = 0
  for (const { id } of data ?? []) {
    try {
      taken += await runAccount(db, id, now)
    } catch (err) {
      console.error(`[visits] account ${id}:`, err instanceof Error ? err.message : err)
    }
  }
  return taken
}

// ------------------------------------------------------------ after a call

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/** The visit a line talks about: by the customer's name, when it can only be one. */
function visitOf(line: HeardVisit, visits: VisitRow[], people: People): VisitRow | undefined {
  if (visits.length === 1) return visits[0]
  const said = fold(line.customer)
  const same = visits.filter((v) => {
    const name = fold(nameOf(people.get(v.contact_id)))
    return !!said && (name.includes(said) || said.includes(name))
  })
  return same.length === 1 ? same[0] : undefined
}

/**
 * What a finished call says about its visits. When a salesperson says
 * nothing the customer is next; when the customer doesn't, it ends there.
 * Returns whether the call was about a visit at all.
 */
export async function applyVisitCall(
  db: SupabaseClient, accountId: string, call: { id: string; callee: string | null }, analysis: unknown, answered: boolean,
): Promise<boolean> {
  const { data, error } = await db.from('care_items').select(VISIT_ROW).eq('account_id', accountId).eq('call_id', call.id)
  if (error) throw new Error(`visits: ${error.message}`)
  const visits = (data ?? []) as unknown as VisitRow[]
  if (visits.length === 0) return false
  const office = await officeOf(db, accountId)
  const people = await peopleOf(db, visits)
  const { heard, noContact } = answered ? readVisitCall(analysis) : { heard: [], noContact: false }
  const by = call.callee === null ? 'customer' : 'seller'

  const said = new Map(heard.map((line) => [visitOf(line, visits, people)?.id, line]))
  for (const visit of visits) {
    const line = said.get(visit.id)
    // Somebody may have written down how it went during the call.
    if (visit.outcome || (!line && by === 'seller')) continue
    await settle(db, office, visit, people.get(visit.contact_id), line ? { ...line, by } : { outcome: 'no_answer', by: null })
  }
  if (noContact && by === 'customer') {
    await optOut({
      db, accountId, conversationId: await chatOf(db, accountId, visits[0].contact_id), contactId: visits[0].contact_id,
      ownerUserId: await resolveAuditUserId(db, accountId),
    })
  }
  return true
}
