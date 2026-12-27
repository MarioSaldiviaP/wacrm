import type { SupabaseClient } from '@supabase/supabase-js'

import type { ContactReferralSource } from '@/lib/contacts/referral-source'
import { customerIds, isAsideStage, type Move, type Phase } from '@/lib/pipeline-path'
import { isLapsed, momentOf, type Care, type CareItem } from './care'
import { VISIT_COLUMNS, VISIT_STAGE } from '@/lib/visits/plan'

// A person's file: who they are, how far they got and what happened with
// them. Built from what the account already stores.

export interface Stage {
  id: string
  name: string
  position: number
  pipeline_id: string
  phase?: Phase | null
}
export interface FileDeal {
  id: string
  title: string
  value: number | string | null
  currency: string | null
  status: string | null
  stage_id: string
  pipeline_id: string
  created_at: string
  updated_at: string | null
  closed_at: string | null
  notes?: string | null
  stage?: { phase: Phase | null } | null
}
export interface FileChat {
  id: string
  status: string
  created_at: string
  last_message_text: string | null
  last_message_at: string | null
  last_inbound_at: string | null
  last_reply_at: string | null
}
export interface FileCall {
  id: string
  started_at: string
  answered: boolean | null
  summary: string | null
  pain: string | null
  agreement: string | null
  next_step: string | null
  interest: 'none' | 'low' | 'medium' | 'high' | null
}
export interface ClientFile {
  id: string
  name: string | null
  phone: string | null
  company: string | null
  created_at: string
  /** What said where they came from, and when. */
  referral_source?: ContactReferralSource | null
  referral_received_at?: string | null
  conversations: FileChat[]
  deals: FileDeal[]
  voice_calls: FileCall[]
  /** How they buy. A person with this is a customer, pipeline or not. */
  customer_care: Care | null
  care_items: CareItem[]
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0)
const newest = <T>(list: T[], at: (item: T) => string | null | undefined) =>
  [...list].sort((a, b) => time(at(b)) - time(at(a)))

/** The stages that lead to a sale in one pipeline, in order. */
export const pathOf = (stages: Stage[], pipelineId: string) =>
  stages
    .filter((s) => s.pipeline_id === pipelineId && !isAsideStage(s))
    .sort((a, b) => a.position - b.position)

/** When they got to a stage. Whoever visited did it the day of the visit, however long it took to hear how it went. */
export const arrivedAt = (stage: Pick<Stage, 'name'>, move: Pick<Move, 'at'>, items: CareItem[]) =>
  (VISIT_STAGE.made.test(stage.name) &&
    newest(items.filter((i) => i.kind === 'visit' && !!i.starts_at && Date.parse(i.starts_at) <= Date.parse(move.at)), (i) => i.starts_at)[0]?.starts_at) ||
  move.at

/** Won, or sitting where its pipeline says people have bought: a customer already. */
export function isCustomerDeal(deal: Pick<FileDeal, 'status' | 'stage_id' | 'pipeline_id'>, stages: Stage[]) {
  if (deal.status === 'won') return true
  if (deal.status === 'lost') return false
  return customerIds(pathOf(stages, deal.pipeline_id)).has(deal.stage_id)
}

export const latestChat = (f: ClientFile) => newest(f.conversations, (c) => c.last_message_at)[0]
export const latestCall = (f: ClientFile) => newest(f.voice_calls, (c) => c.started_at)[0]
/** The deal that says where the person is: the newest one not lost. */
export const mainDeal = (f: ClientFile) =>
  newest(f.deals.filter((d) => d.status !== 'lost'), (d) => d.updated_at ?? d.created_at)[0]

/** Last time anybody spoke, by chat or by phone. */
export const lastContact = (f: ClientFile) =>
  Math.max(time(latestChat(f)?.last_message_at), time(latestCall(f)?.started_at))

export const QUIET_DAYS = 30
export type ClientState = 'waiting' | 'lapsed' | 'quiet' | 'ok'

/** What a person needs from us now. */
export function clientState(f: ClientFile, now: number): ClientState {
  const waits = f.conversations.some(
    (c) => c.status !== 'closed' && c.last_inbound_at && time(c.last_reply_at) < time(c.last_inbound_at),
  )
  if (waits) return 'waiting'
  if (isLapsed(f.customer_care, now)) return 'lapsed'
  // Somebody who keeps buying is fine even if nobody writes.
  if (f.customer_care?.last_order_at) return 'ok'
  return now - lastContact(f) > QUIET_DAYS * 86_400_000 ? 'quiet' : 'ok'
}

/** The line of a deal's notes where the assistant keeps what comes next (`AgentEngine.nextAction`, in any of the app's languages). */
const NEXT = /^🤖 (?:Próxima acción|Next step|Próxima ação|다음 단계): (.+)$/m
/** Once there is a price, whatever the assistant agreed is an old promise. */
const HERS: (Phase | null | undefined)[] = ['talking', 'qualified', 'booked']

/**
 * What comes next with a person, in one line: what they asked and nobody
 * answered, what they are owed, what the assistant agreed with them by chat
 * or by phone, or the last thing said.
 */
export function nextMove(f: ClientFile, now: number): { kind: 'waiting' | 'owed' | 'agreed' | 'said'; text: string; /** Since when they wait, or when it is due. */ at?: string | null } | null {
  const said = latestChat(f)?.last_message_text
  if (said && clientState(f, now) === 'waiting') return { kind: 'waiting', text: said, at: latestChat(f)!.last_inbound_at }
  const owed = f.care_items.filter((i) => i.status !== 'done').sort((a, b) => momentOf(a).localeCompare(momentOf(b)))[0]
  if (owed) return { kind: 'owed', text: owed.title, at: owed.starts_at ?? owed.due_at }
  const deal = mainDeal(f)
  const agreed = (HERS.includes(deal?.stage?.phase) && deal?.notes?.match(NEXT)?.[1]) || latestCall(f)?.next_step
  if (agreed) return { kind: 'agreed', text: agreed }
  return said ? { kind: 'said', text: said } : null
}

/** What a customer is worth: a usual month when it is known, what was sold otherwise. */
export const customerValue = (f: ClientFile, stages: Stage[]) =>
  f.customer_care?.monthly_value != null ? Number(f.customer_care.monthly_value) :
  f.deals.filter((d) => isCustomerDeal(d, stages)).reduce((sum, d) => sum + Number(d.value || 0), 0)

export interface Moment {
  id: string
  kind: 'first' | 'call' | 'missed' | 'customer' | 'message' | 'bought' | 'solved'
  at: string
  text?: string | null
  href?: string
  /** The stage it is about, when it has a name of its own. */
  stage?: string
}

/** What happened with a person, newest first. */
export function story(f: ClientFile, stages: Stage[]): Moment[] {
  const chat = latestChat(f)
  const moments: Moment[] = [
    ...f.voice_calls.map((c): Moment => ({
      id: c.id,
      kind: c.answered === false ? 'missed' : 'call',
      at: c.started_at,
      text: c.agreement ?? c.summary,
      href: `/calls?id=${c.id}`,
    })),
    ...f.deals
      .filter((d) => isCustomerDeal(d, stages))
      .map((d): Moment => ({ id: d.id, kind: 'customer', at: d.closed_at ?? d.updated_at ?? d.created_at, text: d.title, href: `/pipelines?deal=${d.id}`, stage: customerIds(pathOf(stages, d.pipeline_id)).has(d.stage_id) ? stages.find((s) => s.id === d.stage_id)?.name : undefined })),
  ]
  if (f.customer_care?.last_order_at) moments.push({ id: 'bought', kind: 'bought', at: `${f.customer_care.last_order_at}T00:00:00` })
  for (const i of f.care_items) {
    if (i.done_at) moments.push({ id: i.id, kind: 'solved', at: i.done_at, text: i.title, href: `/service?open=${f.id}` })
  }
  // Somebody can be loaded after they arrived: the earliest thing known of them wins.
  const first = newest([f.created_at, ...f.conversations.map((c) => c.created_at), ...f.voice_calls.map((c) => c.started_at)], (at) => at).at(-1)!
  // Somebody loaded from a sheet was buying before we met them here.
  if (!f.customer_care?.last_order_at || time(`${f.customer_care.last_order_at}T00:00:00`) >= time(first)) {
    moments.push({ id: 'first', kind: 'first', at: first, href: chat && `/inbox?c=${chat.id}` })
  }
  if (chat?.last_message_at) {
    moments.push({ id: `m-${chat.id}`, kind: 'message', at: chat.last_message_at, text: chat.last_message_text, href: `/inbox?c=${chat.id}` })
  }
  return newest(moments, (m) => m.at)
}

const COLUMNS = `id, name, phone, company, created_at, referral_source, referral_received_at,
  conversations(id, status, created_at, last_message_text, last_message_at, last_inbound_at, last_reply_at),
  deals(id, title, value, currency, status, stage_id, pipeline_id, created_at, updated_at, closed_at, notes, stage:pipeline_stages(phase)),
  voice_calls(id, started_at, answered, summary, pain, agreement, next_step, interest),
  customer_care(seller, zone, last_order_at, order_every_days, monthly_value, no_buy_reason),
  care_items(id, kind, title, status, waits_on, source, due_at, created_at, done_at, ${VISIT_COLUMNS})`

/** How many files one screen loads. */
// ponytail: read whole so the figures are right; add them up in the database past this.
export const FILES_MAX = 1000
/** Ids travel in the address, so they go in parts. */
const PART = 100

export async function loadStages(db: SupabaseClient): Promise<Stage[]> {
  const { data, error } = await db.from('pipeline_stages').select('id, name, position, pipeline_id, phase')
  if (error) throw new Error(`stages: ${error.message}`)
  return data as Stage[]
}

/** The files asked for, in the order asked. */
export async function loadFiles(db: SupabaseClient, ids: string[]): Promise<ClientFile[]> {
  const wanted = ids.slice(0, FILES_MAX)
  if (wanted.length === 0) return []
  const parts = await Promise.all(
    Array.from({ length: Math.ceil(wanted.length / PART) }, async (_, i) => {
      const { data, error } = await db.from('contacts').select(COLUMNS).in('id', wanted.slice(i * PART, (i + 1) * PART))
      if (error) throw new Error(`files: ${error.message}`)
      return data as unknown as ClientFile[]
    }),
  )
  const byId = new Map(parts.flat().map((f) => [f.id, f]))
  return wanted.flatMap((id) => byId.get(id) ?? [])
}

/** Everybody who already bought, the most recent first. */
export async function loadCustomers(db: SupabaseClient) {
  const stages = await loadStages(db)
  const last = stages.filter((s) => isCustomerDeal({ status: 'open', stage_id: s.id, pipeline_id: s.pipeline_id }, stages))
  let query = db
    .from('deals')
    .select('contact_id')
    .not('contact_id', 'is', null)
    .neq('status', 'lost')
    .order('updated_at', { ascending: false })
    .limit(1000)
  query = last.length
    ? query.or(`status.eq.won,stage_id.in.(${last.map((s) => s.id).join(',')})`)
    : query.eq('status', 'won')
  const [{ data, error }, care] = await Promise.all([
    query,
    db.from('customer_care').select('contact_id').order('updated_at', { ascending: false }).limit(FILES_MAX),
  ])
  if (error || care.error) throw new Error(`customers: ${(error ?? care.error)!.message}`)
  const ids = [...new Set([...care.data!, ...data!].map((d) => d.contact_id as string))]
  return { stages, total: ids.length, files: await loadFiles(db, ids) }
}

/** Everybody with something owed to them, or solved this last month. */
export async function loadService(db: SupabaseClient) {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const { data, error } = await db
    .from('care_items')
    .select('contact_id')
    .or(`status.neq.done,done_at.gte.${since}`)
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(`service: ${error.message}`)
  const [stages, files] = await Promise.all([loadStages(db), loadFiles(db, [...new Set(data.map((d) => d.contact_id as string))])])
  return { stages, files }
}
