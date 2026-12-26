import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanReason, kindOf } from '@/lib/clients/care'
import { findOptOutTagIds } from '@/lib/contacts/demo-chat'
import { getT } from '@/lib/i18n/translate'
import { AGENT_NOTE, mergeDealNotes, scoreIn } from './notes'
import {
  actionDetail,
  HOT_SCORE,
  isMeeting,
  qualifyScore,
  saysWhen,
  stageForScore,
  str,
  toolResultsFor,
  type AgentAction,
  type AgentStageKey,
  type AgentToolInput,
  type AgentToolName,
} from './tools'
import type { AgentSalesProfile } from './profile'
import { adminsOf } from '@/lib/notifications/team'
import type { Phase } from '@/lib/pipeline-path'
import { sendTeamAlert } from './team-alert'

// ============================================================
// What each tool does to the CRM.
//
// The agent's tools are the same six the sales script was written
// around; here they land on CRM records instead of a side table:
//
//   guardar_lead         → the contact's name / company / email
//   calificar            → a deal in the sales pipeline, staged by score,
//                          and a team alert when it is a good one
//   solicitar_demo       → a team alert, and that deal booked once there
//                          is a day and an hour
//   pasar_a_humano       → a team alert; the agent keeps answering
//   marcar_sin_respuesta → a line in the Activity tab + alert
//   registrar_baja       → the bot off on the thread, a "do not
//                          contact" tag, and out of the pipeline
//
// A phone call leaves the same in the pipeline (`fileCall`), and so does
// writing for the first time (`fileNewcomer`).
//
// Every tool also appends to `ai_agent_actions`. All writes are
// best-effort: a failed write is logged and the model is told to carry
// on, because the customer waiting for an answer matters more than the
// bookkeeping.
// ============================================================

const t = getT('AgentEngine')

export type AgentToolExecutor = (
  name: AgentToolName,
  input: AgentToolInput,
) => Promise<string>

export interface AgentExecContext {
  /** Service-role client — the webhook has no signed-in user. */
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  /** Fills the NOT NULL `user_id` audit column on rows the agent creates. */
  ownerUserId: string
  /** Who gets the agent's alerts; null = the account's owner and admins. */
  handoffAgentId: string | null
  /** A phone that also gets each alert by WhatsApp (digits only);
   *  absent or null = alerts stay inside the app. */
  alertPhone?: string | null
  /** The contact is filed as a demo chat: the agent answers and alerts
   *  as usual but files nothing in the pipeline. */
  demoChat?: boolean
  /** Pipeline to file deals in; null = the default sales pipeline. */
  pipelineId: string | null
  /** The account's sales profile; absent or null = the built-in one. */
  profile?: AgentSalesProfile | null
  /** Their next step is a visit, and a person confirms those: until then
   *  the hour they asked for is only asked for. */
  teamConfirms?: boolean
}

/** To file somebody there may be no chat: whoever only talked on the phone has none. */
export type FilingContext = Omit<AgentExecContext, 'conversationId'> & { conversationId: string | null }

const ALERT_REPEAT_MS = 24 * 60 * 60 * 1000

/** Stages the agent may move a deal between, lowest first. */
const STAGE_ORDER: AgentStageKey[] = ['nuevo', 'tibio', 'demo']

/** What each of them means, in whatever pipeline and with whatever name. */
const PHASE_OF: Record<AgentStageKey, Phase> = { nuevo: 'talking', tibio: 'qualified', demo: 'booked' }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface ContactRow {
  name: string | null
  phone: string | null
  company: string | null
}

async function loadContact(ctx: FilingContext): Promise<ContactRow | null> {
  const { data } = await ctx.db
    .from('contacts')
    .select('name, phone, company')
    .eq('id', ctx.contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  return (data as ContactRow | null) ?? null
}

function contactLabel(c: ContactRow | null): string {
  return c?.name?.trim() || c?.phone?.trim() || t('unknownContact')
}

/** `text` plus the contact's number, unless the text already is it. */
export function withContactPhone(text: string, c: ContactRow | null): string {
  const digits = (c?.phone ?? '').replace(/\D/g, '')
  if (digits.length < 8 || !c?.name?.trim()) return text
  return `${text} · +${digits}`
}

async function logAction(
  ctx: AgentExecContext,
  tool: AgentToolName,
  input: AgentToolInput,
): Promise<void> {
  const { error } = await ctx.db.from('ai_agent_actions').insert({
    account_id: ctx.accountId,
    conversation_id: ctx.conversationId,
    contact_id: ctx.contactId,
    tool,
    detail: actionDetail(tool, input, ctx.profile) || null,
    payload: input,
  })
  if (error) console.error('[ai agent] action log insert failed:', error)
}

/** What an alert needs. Outside a chat there may be no conversation to open. */
export type AlertContext = Pick<
  AgentExecContext,
  'db' | 'accountId' | 'handoffAgentId' | 'alertPhone' | 'demoChat'
> & { conversationId: string | null; contactId: string | null }

/** Alert the handoff agent, or the owner and admins when none is set. */
export async function notifyTeam(
  ctx: AlertContext,
  type: 'ai_agent_handoff' | 'ai_agent_demo' | 'ai_agent_hot_lead' | 'stage_reached',
  title: string,
  body: string,
  contact?: ContactRow | null,
): Promise<void> {
  // Said in the alert itself, so a test is never taken for a prospect.
  if (ctx.demoChat) title = `${title} · ${t('demoChatMark')}`
  const recipients = ctx.handoffAgentId ? [ctx.handoffAgentId] : await adminsOf(ctx.db, ctx.accountId)
  if (recipients.length > 0) {
    const { error } = await ctx.db.from('notifications').insert(
      recipients.map((userId) => ({
        account_id: ctx.accountId,
        user_id: userId,
        type,
        conversation_id: ctx.conversationId,
        contact_id: ctx.contactId,
        title,
        body: body.slice(0, 500),
      })),
    )
    if (error) console.error('[ai agent] notification insert failed:', error)
  }
  // The same alert to a phone, for whoever is not looking at the app.
  // Off unless a number is set; throttled and never throwing inside.
  if (ctx.alertPhone) {
    await sendTeamAlert({
      db: ctx.db,
      accountId: ctx.accountId,
      conversationId: ctx.conversationId,
      alertPhone: ctx.alertPhone,
      kind: type,
      title,
      // Whoever reads this on a phone has no CRM in front of them: the
      // prospect's number goes along so they can call straight away.
      detail: withContactPhone(body, contact ?? null),
    })
  }
}

interface StageRow {
  id: string
  position: number
  phase: Phase | null
}

/** The pipeline the agent files deals in, created on first use. */
async function resolvePipeline(
  ctx: FilingContext,
): Promise<{ id: string; stages: StageRow[] } | null> {
  const loadStages = async (pipelineId: string): Promise<StageRow[]> => {
    const { data } = await ctx.db
      .from('pipeline_stages')
      .select('id, position, phase')
      .eq('pipeline_id', pipelineId)
      .order('position', { ascending: true })
    return (data ?? []) as StageRow[]
  }

  if (ctx.pipelineId) {
    const { data } = await ctx.db
      .from('pipelines')
      .select('id')
      .eq('id', ctx.pipelineId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (data) {
      const stages = await loadStages(data.id as string)
      if (stages.length > 0) return { id: data.id as string, stages }
    }
  }

  const name = t('pipelineName')
  const { data: existing } = await ctx.db
    .from('pipelines')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('name', name)
    .order('created_at', { ascending: true })
    .limit(1)
  const found = (existing ?? [])[0] as { id: string } | undefined
  if (found) {
    const stages = await loadStages(found.id)
    if (stages.length > 0) return { id: found.id, stages }
  }

  const { data: created, error } = await ctx.db
    .from('pipelines')
    .insert({ user_id: ctx.ownerUserId, account_id: ctx.accountId, name })
    .select('id')
    .single()
  if (error || !created) {
    console.error('[ai agent] pipeline create failed:', error)
    return null
  }
  const pipelineId = created.id as string
  // Funnel left to right, with the two parking stages where a sales
  // team expects them: quiet prospects worth another try right after
  // New, cold ones next to Discarded.
  // The top stage has two names: "Demo" for the built-in profile and
  // "Booked" for an account whose next step is something else (a visit,
  // an appointment). The quote is the team's to move.
  const seed: { name: string; color: string; phase: Phase }[] = [
    { name: t('stageNew'), color: '#64748b', phase: 'talking' },
    { name: t('stageReactivate'), color: '#8b5cf6', phase: 'paused' },
    { name: t('stageWarm'), color: '#f59e0b', phase: 'qualified' },
    { name: t(ctx.profile ? 'stageBooked' : 'stageDemo'), color: '#16a34a', phase: 'booked' },
    { name: t('stageQuoted'), color: '#14b8a6', phase: 'quoted' },
    { name: t('stageCustomer'), color: '#0ea5e9', phase: 'bought' },
    { name: t('stageCold'), color: '#94a3b8', phase: 'paused' },
    { name: t('stageDiscarded'), color: '#ef4444', phase: 'lost' },
  ]
  const { error: stageErr } = await ctx.db.from('pipeline_stages').insert(
    seed.map((s, position) => ({ pipeline_id: pipelineId, position, ...s })),
  )
  if (stageErr) {
    console.error('[ai agent] pipeline stages create failed:', stageErr)
    return null
  }
  return { id: pipelineId, stages: await loadStages(pipelineId) }
}

interface DealUpdate {
  stage: AgentStageKey
  /** They asked for the next step… */
  asked?: boolean
  /** …and there is a day and an hour for it. */
  booked?: boolean
  name?: string
  company?: string
  summary?: string
  /** What they said on the phone. */
  call?: string
  next?: string
  /** Why they don't buy, if they said it. */
  lostReason?: string | null
}

/**
 * The pipeline has them already, or they buy from us: to talk again says
 * nothing new. Not even of a sale that was lost: "thanks anyway" doesn't
 * open another one, saying what they need does.
 */
async function isKnown({ db, accountId, contactId }: FilingContext): Promise<boolean> {
  const [deals, care] = await Promise.all([
    db.from('deals').select('id').eq('account_id', accountId).eq('contact_id', contactId).limit(1),
    db.from('customer_care').select('contact_id').eq('account_id', accountId).eq('contact_id', contactId).limit(1),
  ])
  return !!deals.data?.length || !!care.data?.length
}

/**
 * Create or update the prospect's open deal. The stage only ever moves
 * forward, and never out of one that isn't the agent's (Quoted,
 * Customer, Discarded, anything the team added) — those were set by a
 * person. Two exceptions: whoever was only on a list starts here, and a
 * prospect parked for later ("Por reactivar", "Frío") who qualifies
 * again goes back into the funnel.
 * Returns whether this is news of them: they just came in, moved, or
 * never scored this well before.
 */
async function upsertDeal(
  ctx: FilingContext,
  update: DealUpdate,
): Promise<{ news: boolean }> {
  // A demo chat is a test of the system, kept out of the pipeline.
  if (ctx.demoChat) return { news: false }
  const pipeline = await resolvePipeline(ctx)
  if (!pipeline) return { news: false }

  // A pipeline setup built says which stages are the agent's; in it, any
  // other one is the team's, whatever it means.
  const ids = ctx.profile?.stageIds
  const mapped = ids && pipeline.stages.some((s) => Object.values(ids).includes(s.id)) ? ids : null
  const keyOf = (s: StageRow): AgentStageKey | null =>
    STAGE_ORDER.find((key) => (mapped ? mapped[key] === s.id : PHASE_OF[key] === s.phase)) ?? null
  const of = (key: AgentStageKey) => pipeline.stages.filter((s) => keyOf(s) === key)
  const rank = (s: StageRow | undefined) => (s ? STAGE_ORDER.findIndex((key) => key === keyOf(s)) : -1)
  // A good score is an opinion. A stage that says there is a day and an
  // hour, or a price, waits until there is one.
  const top = of('demo')[0]
  const proven = top?.phase === 'booked' ? update.booked : top && (!top.phase || top.phase === 'qualified')
  // Where two stages say they fit, whoever asked is in the last one: "Visit requested".
  const target: StageRow | undefined =
    (update.stage === 'demo' && proven && top) || (update.stage !== 'nuevo' && of('tibio').at(update.asked ? -1 : 0)) || of('nuevo')[0]

  const { data: deals } = await ctx.db
    .from('deals')
    .select('id, stage_id, title, notes')
    .eq('account_id', ctx.accountId)
    .eq('pipeline_id', pipeline.id)
    .eq('contact_id', ctx.contactId)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(1)
  const deal = (deals ?? [])[0] as
    | { id: string; stage_id: string; title: string; notes: string | null }
    | undefined

  const contact = await loadContact(ctx)
  const autoTitles = [contact?.name, contact?.phone, t('unknownContact')]
    .map((v) => v?.trim())
    .filter(Boolean)
  const company = update.company?.trim() || contact?.company?.trim() || ''

  if (!deal) {
    if (update.stage === 'nuevo' && (await isKnown(ctx))) return { news: false }
    const stage = target ?? pipeline.stages[0]
    const { data: account } = await ctx.db
      .from('accounts')
      .select('default_currency')
      .eq('id', ctx.accountId)
      .maybeSingle()
    const { error } = await ctx.db.from('deals').insert({
      user_id: ctx.ownerUserId,
      account_id: ctx.accountId,
      pipeline_id: pipeline.id,
      stage_id: stage.id,
      contact_id: ctx.contactId,
      conversation_id: ctx.conversationId,
      title: company || update.name?.trim() || contactLabel(contact),
      value: 0,
      currency: (account?.default_currency as string | undefined) ?? 'USD',
      notes: mergeDealNotes(null, update) || null,
      status: 'open',
      lost_reason: update.lostReason ?? null,
    })
    if (error) {
      console.error('[ai agent] deal insert failed:', error)
      return { news: false }
    }
    return { news: true }
  }

  const current = pipeline.stages.find((s) => s.id === deal.stage_id)
  const patch: Record<string, unknown> = {}
  const [from, to] = [rank(current), rank(target)]
  const movesForward =
    current?.phase === 'listed' ||
    (from >= 0 && (to > from || (to === from && target!.position > current!.position)))
  // Out of parking only on real interest — "new" says nothing yet.
  const revived = current?.phase === 'paused' && update.stage !== 'nuevo'
  const moves = !!target && (movesForward || revived)
  if (moves) patch.stage_id = target.id
  const notes = mergeDealNotes(deal.notes, update)
  if (notes !== (deal.notes ?? '')) patch.notes = notes
  // Only noted: closing the deal as lost is for a person to decide.
  if (update.lostReason) patch.lost_reason = update.lostReason
  // Replace a placeholder title (the contact's name or number) once the
  // company is known; never one a person typed.
  if (company && autoTitles.includes(deal.title.trim())) patch.title = company

  if (Object.keys(patch).length > 0) {
    const { error } = await ctx.db.from('deals').update(patch).eq('id', deal.id)
    if (error) {
      console.error('[ai agent] deal update failed:', error)
      return { news: false }
    }
  }
  return { news: moves || ((from === 0 || from === 1) && scoreIn(deal.notes) < HOT_SCORE) }
}

/** Writing is the first step of a sale: they are in the pipeline before anything is known of them. */
export async function fileNewcomer(ctx: AgentExecContext): Promise<void> {
  if (!ctx.demoChat && !(await isKnown(ctx))) await upsertDeal(ctx, { stage: 'nuevo' })
}

/** What a call left written down. */
export interface CallLeft {
  interest?: string | null
  pain?: string | null
  summary?: string | null
  agreement?: string | null
  next_step?: string | null
}

/** Where their sale is, for an account that never chose a pipeline for the agent. */
async function theirPipeline({ db, accountId, contactId }: FilingContext): Promise<string | null> {
  const { data } = await db
    .from('deals')
    .select('pipeline_id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(1)
  return (data as { pipeline_id: string }[] | null)?.[0]?.pipeline_id ?? null
}

/**
 * A call, by the same rules as the chat: whoever spoke is talking, whoever
 * said what they need fits, and a meeting with its day and hour is booked.
 * What they said is why, and what was agreed comes next.
 */
export async function fileCall(from: FilingContext, call: CallLeft): Promise<void> {
  const ctx = from.pipelineId ? from : { ...from, pipelineId: await theirPipeline(from) }
  const when = [call.agreement, call.next_step].find(isMeeting)
  const fits = call.interest ? call.interest === 'high' || call.interest === 'medium' : !!call.pain
  const said = (call.pain || call.summary || '').slice(0, 300)
  const { news } = await upsertDeal(ctx, {
    stage: when ? 'demo' : fits ? 'tibio' : 'nuevo',
    asked: !!when,
    booked: !!when,
    call: said,
    next: [...new Set([when, call.next_step || call.agreement])].filter(Boolean).join(' · ') || undefined,
  })
  if (!when && !(news && call.interest === 'high')) return
  const contact = await loadContact(ctx)
  const body = `${contactLabel(contact)}: ${when || said}`
  await notifyTeam(ctx, when ? 'ai_agent_demo' : 'ai_agent_hot_lead', when ? askedTitle(ctx) : t('hotLeadTitle'), body, contact)
}

const askedTitle = ({ profile }: Pick<AgentExecContext, 'profile'>) =>
  profile ? t('nextStepTitle', { step: profile.stepLabel }) : t('demoTitle')

async function saveLead(ctx: AgentExecContext, input: AgentToolInput) {
  const patch: Record<string, unknown> = {}
  const name = str(input, 'nombre')
  const company = str(input, 'empresa')
  const email = str(input, 'correo')
  if (name) patch.name = name
  if (company) patch.company = company
  if (email && EMAIL.test(email)) patch.email = email
  if (Object.keys(patch).length > 0) {
    const { error } = await ctx.db
      .from('contacts')
      .update(patch)
      .eq('id', ctx.contactId)
      .eq('account_id', ctx.accountId)
    if (error) console.error('[ai agent] contact update failed:', error)
  }

  // ERP and interest have no column of their own; keep them as a note on
  // the contact so they're one click away from the chat.
  const extra = [
    str(input, 'erp') && `${t('noteErp')}: ${str(input, 'erp')}`,
    str(input, 'interes') && `${t('noteInterest')}: ${str(input, 'interes')}`,
  ].filter(Boolean)
  if (extra.length > 0) {
    const { error } = await ctx.db.from('contact_notes').insert({
      contact_id: ctx.contactId,
      user_id: ctx.ownerUserId,
      account_id: ctx.accountId,
      note_text: `${AGENT_NOTE}${extra.join(' · ')}`,
    })
    if (error) console.error('[ai agent] contact note insert failed:', error)
  }
}

async function alreadyAlerted(ctx: AgentExecContext): Promise<boolean> {
  const since = new Date(Date.now() - ALERT_REPEAT_MS).toISOString()
  const { data } = await ctx.db
    .from('ai_agent_actions')
    .select('id')
    .eq('conversation_id', ctx.conversationId)
    .eq('tool', 'pasar_a_humano')
    .gte('created_at', since)
    .limit(1)
  return (data ?? []).length > 0
}

/**
 * A customer of the portfolio asked for something: it stays on the
 * service board until somebody solves it. One open item of each kind, so
 * insisting doesn't fill the board. Prospects have the pipeline instead.
 */
async function fileForService(ctx: AgentExecContext, reason: string) {
  if (ctx.demoChat) return
  const { data: customer } = await ctx.db
    .from('customer_care')
    .select('contact_id')
    .eq('contact_id', ctx.contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  if (!customer) return
  const kind = kindOf(reason)
  const { data: open } = await ctx.db
    .from('care_items')
    .select('id')
    .eq('contact_id', ctx.contactId)
    .eq('kind', kind)
    .in('status', ['todo', 'doing'])
    .limit(1)
  if (open?.length) return
  const { error } = await ctx.db
    .from('care_items')
    .insert({ account_id: ctx.accountId, contact_id: ctx.contactId, kind, title: reason.slice(0, 200), source: 'agent' })
  if (error) console.error('[ai agent] service item insert failed:', error)
}

export async function optOut(
  ctx: Pick<AgentExecContext, 'db' | 'accountId' | 'contactId' | 'ownerUserId'> & { conversationId: string | null },
) {
  if (ctx.conversationId) {
    const { error } = await ctx.db
      .from('conversations')
      .update({
        ai_autoreply_disabled: true,
        ai_handoff_summary: t('optOutNote'),
      })
      .eq('id', ctx.conversationId)
      .eq('account_id', ctx.accountId)
    if (error) console.error('[ai agent] opt-out update failed:', error)
  }

  let tagId: string | undefined = (await findOptOutTagIds(ctx.db, ctx.accountId).catch(() => []))[0]
  if (!tagId) {
    const { data: created, error: tagErr } = await ctx.db
      .from('tags')
      .insert({
        user_id: ctx.ownerUserId,
        account_id: ctx.accountId,
        name: t('optOutTag'),
        color: '#ef4444',
      })
      .select('id')
      .single()
    if (tagErr) console.error('[ai agent] opt-out tag create failed:', tagErr)
    tagId = created?.id as string | undefined
  }
  if (tagId) {
    const { error: linkErr } = await ctx.db
      .from('contact_tags')
      .upsert(
        { contact_id: ctx.contactId, tag_id: tagId },
        { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
      )
    if (linkErr) console.error('[ai agent] opt-out tag link failed:', linkErr)
  }

  // Out of the pipeline too, and that is why. Whoever already bought is still a customer.
  const { data } = await ctx.db
    .from('deals')
    .select('id, stage:pipeline_stages(phase)')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', ctx.contactId)
    .eq('status', 'open')
  const open = (data ?? []) as unknown as { id: string; stage: { phase: Phase | null } | null }[]
  const out = open.filter((d) => d.stage?.phase !== 'bought' && d.stage?.phase !== 'returning').map((d) => d.id)
  if (out.length === 0) return
  const { error } = await ctx.db.from('deals').update({ status: 'lost', lost_reason: t('optOutReason') }).in('id', out)
  if (error) console.error('[ai agent] opt-out deal update failed:', error)
}

/**
 * The agent could not answer (the provider failed, refused, or the
 * reply came back cut off) and the customer is waiting. Leave a note on
 * the thread and alert the team once — not on every message while the
 * cause, say an expired key, persists.
 *
 * `window_closed`: the message reached us after WhatsApp's 24-hour
 * service window shut (a webhook delayed by an outage). Free text would
 * be refused by Meta, so a person has to open with a template.
 */
export async function flagUnanswered(
  ctx: AgentExecContext,
  reason: 'failed' | 'window_closed' = 'failed',
): Promise<void> {
  const closed = reason === 'window_closed'
  const note = t(closed ? 'windowClosedNote' : 'noReplyNote')
  const { data } = await ctx.db
    .from('conversations')
    .select('ai_handoff_summary')
    .eq('id', ctx.conversationId)
    .maybeSingle()
  if (data?.ai_handoff_summary === note) return
  const { error } = await ctx.db
    .from('conversations')
    .update({ ai_handoff_summary: note })
    .eq('id', ctx.conversationId)
    .eq('account_id', ctx.accountId)
  if (error) console.error('[ai agent] no-reply note failed:', error)
  const contact = await loadContact(ctx)
  await notifyTeam(
    ctx,
    'ai_agent_handoff',
    t(closed ? 'windowClosedTitle' : 'noReplyTitle'),
    contactLabel(contact),
    contact,
  )
}

/** The agent answered again — drop a stale "could not answer" note. */
export async function clearUnansweredFlag(ctx: AgentExecContext): Promise<void> {
  const { error } = await ctx.db
    .from('conversations')
    .update({ ai_handoff_summary: null })
    .eq('id', ctx.conversationId)
    .eq('account_id', ctx.accountId)
    .in('ai_handoff_summary', [t('noReplyNote'), t('windowClosedNote')])
  if (error) console.error('[ai agent] clearing no-reply note failed:', error)
}

/** The real executor: every tool writes to the CRM. */
export function createAgentExecutor(ctx: AgentExecContext): AgentToolExecutor {
  const RESULT = toolResultsFor(ctx.profile)
  return async (name, input) => {
    switch (name) {
      case 'guardar_lead': {
        await logAction(ctx, name, input)
        await saveLead(ctx, input)
        return RESULT.leadSaved
      }
      case 'pasar_a_humano': {
        // Read before logging — the row we're about to write would
        // otherwise count as the earlier alert.
        const repeated = await alreadyAlerted(ctx)
        await logAction(ctx, name, input)
        const reason = str(input, 'motivo')
        const { error } = await ctx.db
          .from('conversations')
          .update({
            ai_handoff_summary: t('handoffNote', {
              reason: reason || t('noReason'),
            }),
          })
          .eq('id', ctx.conversationId)
          .eq('account_id', ctx.accountId)
        if (error) console.error('[ai agent] handoff note failed:', error)
        if (reason) await fileForService(ctx, reason)
        if (repeated) return RESULT.teamAlreadyNotified
        const contact = await loadContact(ctx)
        await notifyTeam(
          ctx,
          'ai_agent_handoff',
          t('handoffTitle'),
          `${contactLabel(contact)}: ${reason || t('noReason')}`,
          contact,
        )
        return RESULT.teamNotified
      }
      case 'marcar_sin_respuesta': {
        await logAction(ctx, name, input)
        // The agent told the customer it would check: someone has to.
        const contact = await loadContact(ctx)
        await notifyTeam(
          ctx,
          'ai_agent_handoff',
          t('unansweredTitle'),
          `${contactLabel(contact)}: ${str(input, 'pregunta')}`,
          contact,
        )
        return RESULT.unanswered
      }
      case 'calificar': {
        await logAction(ctx, name, input)
        const score = qualifyScore(input, ctx.profile)
        const summary = `${t('score', { score })}. ${str(input, 'resumen')}`.trim()
        const { news } = await upsertDeal(ctx, {
          stage: stageForScore(score),
          name: str(input, 'nombre'),
          company: str(input, 'empresa'),
          summary,
          lostReason: cleanReason(str(input, 'motivo_no_compra')),
        })
        if (news && score >= HOT_SCORE) {
          const contact = await loadContact(ctx)
          await notifyTeam(
            ctx,
            'ai_agent_hot_lead',
            t('hotLeadTitle'),
            `${contactLabel(contact)}: ${summary}`,
            contact,
          )
        }
        return score >= HOT_SCORE ? RESULT.qualifiedHot : RESULT.qualified
      }
      case 'solicitar_demo': {
        await logAction(ctx, name, input)
        const when = str(input, 'cuando') || t('toBeDefined')
        const confirm = ctx.profile ? t('confirmNextStep', { step: ctx.profile.stepLabel, when }) : t('confirmDemo', { when })
        await upsertDeal(ctx, {
          stage: 'demo',
          asked: true,
          booked: !ctx.teamConfirms && saysWhen(when),
          // What it is for goes with it: the line above keeps why they fit.
          next: [confirm, str(input, 'resumen')].filter(Boolean).join(' · '),
        })
        const contact = await loadContact(ctx)
        await notifyTeam(
          ctx,
          'ai_agent_demo',
          askedTitle(ctx),
          `${contactLabel(contact)}: ${when}`,
          contact,
        )
        return RESULT.demoRequested
      }
      case 'registrar_baja': {
        await logAction(ctx, name, input)
        await optOut(ctx)
        return RESULT.optedOut
      }
      default:
        return RESULT.unknown
    }
  }
}

/**
 * Dry-run executor for the Playground: answers the model exactly as the
 * real one would, writes nothing, and records what would have happened
 * in `log` so the tester can see it — and so the next turn's "already
 * done" state is right.
 */
export function createSimExecutor(
  log: AgentAction[],
  profile?: AgentSalesProfile | null,
): AgentToolExecutor {
  const RESULT = toolResultsFor(profile)
  return async (name, input) => {
    const repeated =
      name === 'pasar_a_humano' && log.some((a) => a.tool === 'pasar_a_humano')
    log.push({ tool: name, detail: actionDetail(name, input, profile) })
    switch (name) {
      case 'guardar_lead':
        return RESULT.leadSaved
      case 'pasar_a_humano':
        return repeated
          ? RESULT.teamAlreadyNotified
          : RESULT.teamNotified
      case 'marcar_sin_respuesta':
        return RESULT.unanswered
      case 'calificar':
        return qualifyScore(input, profile) >= HOT_SCORE
          ? RESULT.qualifiedHot
          : RESULT.qualified
      case 'solicitar_demo':
        return RESULT.demoRequested
      case 'registrar_baja':
        return RESULT.optedOut
      default:
        return RESULT.unknown
    }
  }
}
