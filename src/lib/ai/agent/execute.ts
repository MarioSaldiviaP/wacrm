import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanReason, kindOf } from '@/lib/clients/care'
import { getT } from '@/lib/i18n/translate'
import {
  actionDetail,
  qualifyScore,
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
import { sendTeamAlert } from './team-alert'

// ============================================================
// What each tool does to the CRM.
//
// The agent's tools are the same six the sales script was written
// around; here they land on CRM records instead of a side table:
//
//   guardar_lead         → the contact's name / company / email
//   calificar            → a deal in the sales pipeline, staged by score
//   solicitar_demo       → that deal moved to "Demo" + a team alert
//   pasar_a_humano       → a team alert; the agent keeps answering
//   marcar_sin_respuesta → a line in the Activity tab + alert
//   registrar_baja       → the bot off on the thread + a "do not
//                          contact" tag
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
}

const ALERT_REPEAT_MS = 24 * 60 * 60 * 1000

/** Stages the agent may move a deal between, lowest first. */
const STAGE_ORDER: AgentStageKey[] = ['nuevo', 'tibio', 'demo']

/** How a stage is recognised by name in a pipeline the team built. */
const STAGE_MATCH: Record<AgentStageKey, RegExp> = {
  nuevo: /nuevo|novo|new|lead|prospect/,
  tibio: /tibio|morno|warm|interes|calific|qualif/,
  demo: /demo|reuni|meeting|agend|calient|quente|\bhot\b/,
}

/**
 * Stages for prospects that went quiet ("Por reactivar", "Frío"). A
 * person parks a deal there, but unlike Customer or Discarded it is not
 * a verdict: when that prospect writes again and qualifies, the agent
 * brings the deal back into the funnel.
 */
const PARKED_MATCH = /reac?tiv|\bfri[oa]s?\b|\bcold\b|dormant|esfri|inactiv/

/** Lower-case, accent-free — stage names are typed by people. */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/**
 * The names the agent gives its own stages, in the app's language. The
 * top stage has two: "Demo" for the built-in profile and "Hot" for an
 * account whose next step is something else (a visit, a quote, an
 * appointment).
 */
function seededStageNames(key: AgentStageKey): string[] {
  if (key === 'demo') return [t('stageDemo'), t('stageHot')]
  return [t(key === 'nuevo' ? 'stageNew' : 'stageWarm')]
}

export function stageKeyOf(name: string): AgentStageKey | null {
  const folded = fold(name).trim()
  // The stages the agent seeded itself, whatever language they're in —
  // the patterns below only know Spanish, English and Portuguese roots.
  for (const key of STAGE_ORDER) {
    if (seededStageNames(key).some((name) => fold(name).trim() === folded)) return key
  }
  // Highest first, so "Demo agendada" reads as demo, not as a new lead.
  for (const key of [...STAGE_ORDER].reverse()) {
    if (STAGE_MATCH[key].test(folded)) return key
  }
  return null
}

/** True for a stage the agent may pull a deal out of (see PARKED_MATCH). */
export function isParkedStage(name: string): boolean {
  return stageKeyOf(name) === null && PARKED_MATCH.test(fold(name))
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const AGENT_NOTE = '🤖 '

/**
 * Rewrite the agent's own lines in a deal's notes, leaving anything a
 * person wrote untouched. The agent's lines carry a prefix so the two
 * never mix.
 */
export function mergeDealNotes(
  existing: string | null,
  update: { summary?: string; next?: string },
): string {
  const lines = (existing ?? '').split('\n')
  const human = lines.filter((l) => !l.startsWith(AGENT_NOTE))
  const nextPrefix = `${AGENT_NOTE}${t('nextAction')}: `
  let summary = lines.find(
    (l) => l.startsWith(AGENT_NOTE) && !l.startsWith(nextPrefix),
  )
  let next = lines.find((l) => l.startsWith(nextPrefix))
  if (update.summary) summary = `${AGENT_NOTE}${oneLine(update.summary)}`
  if (update.next) next = `${nextPrefix}${oneLine(update.next)}`
  const rest = human.join('\n').trim()
  return [summary, next, rest].filter(Boolean).join('\n')
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

interface ContactRow {
  name: string | null
  phone: string | null
  company: string | null
}

async function loadContact(ctx: AgentExecContext): Promise<ContactRow | null> {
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
  'db' | 'accountId' | 'contactId' | 'handoffAgentId' | 'alertPhone' | 'demoChat'
> & { conversationId: string | null }

/** Alert the handoff agent, or the owner and admins when none is set. */
export async function notifyTeam(
  ctx: AlertContext,
  type: 'ai_agent_handoff' | 'ai_agent_demo' | 'ai_agent_hot_lead',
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
  name: string
  position: number
}

/** The pipeline the agent files deals in, created on first use. */
async function resolvePipeline(
  ctx: AgentExecContext,
): Promise<{ id: string; stages: StageRow[] } | null> {
  const loadStages = async (pipelineId: string): Promise<StageRow[]> => {
    const { data } = await ctx.db
      .from('pipeline_stages')
      .select('id, name, position')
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
  const seed: { name: string; color: string }[] = [
    { name: t('stageNew'), color: '#64748b' },
    { name: t('stageReactivate'), color: '#8b5cf6' },
    { name: t('stageWarm'), color: '#f59e0b' },
    { name: t(ctx.profile ? 'stageHot' : 'stageDemo'), color: '#16a34a' },
    { name: t('stageCustomer'), color: '#0ea5e9' },
    { name: t('stageCold'), color: '#94a3b8' },
    { name: t('stageDiscarded'), color: '#ef4444' },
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
  name?: string
  company?: string
  summary?: string
  next?: string
  /** Why they don't buy, if they said it. */
  lostReason?: string | null
}

/**
 * Create or update the prospect's open deal. The stage only ever moves
 * forward, and never out of a stage the agent doesn't recognise
 * (Customer, Discarded, anything the team added) — those were set by a
 * person. The exception is a parking stage ("Por reactivar", "Frío"):
 * a prospect there who qualifies again goes back into the funnel.
 * Returns whether the deal just reached the demo stage.
 */
async function upsertDeal(
  ctx: AgentExecContext,
  update: DealUpdate,
): Promise<{ reachedDemo: boolean }> {
  // A demo chat is a test of the system, kept out of the pipeline.
  if (ctx.demoChat) return { reachedDemo: false }
  const pipeline = await resolvePipeline(ctx)
  if (!pipeline) return { reachedDemo: false }

  // A pipeline setup built says which stages are the agent's; in it, a
  // name that happens to look like one ("Interesados") means nothing.
  const ids = ctx.profile?.stageIds
  const mapped = ids && pipeline.stages.some((s) => Object.values(ids).includes(s.id)) ? ids : null
  const keyOf = (s: StageRow): AgentStageKey | null =>
    mapped ? (STAGE_ORDER.find((key) => mapped[key] === s.id) ?? null) : stageKeyOf(s.name)
  const stageFor = (key: AgentStageKey) => pipeline.stages.find((s) => keyOf(s) === key) ?? null
  const target = stageFor(update.stage)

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
      return { reachedDemo: false }
    }
    return { reachedDemo: keyOf(stage) === 'demo' }
  }

  const current = pipeline.stages.find((s) => s.id === deal.stage_id)
  const currentKey = current ? keyOf(current) : null
  const patch: Record<string, unknown> = {}
  let reachedDemo = false
  const movesForward =
    currentKey !== null &&
    STAGE_ORDER.indexOf(update.stage) > STAGE_ORDER.indexOf(currentKey)
  // Out of parking only on real interest — "new" says nothing yet.
  const revived =
    !!current && isParkedStage(current.name) && update.stage !== 'nuevo'
  if (target && (movesForward || revived)) {
    patch.stage_id = target.id
    reachedDemo = update.stage === 'demo'
  }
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
      return { reachedDemo: false }
    }
  }
  return { reachedDemo }
}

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

/** They asked not to be written to again. */
export async function hasOptedOut(db: SupabaseClient, accountId: string, contactId: string): Promise<boolean> {
  const { data: tags, error } = await db.from('tags').select('id').eq('account_id', accountId).eq('name', t('optOutTag'))
  if (error) throw new Error(`tags: ${error.message}`)
  if (!tags?.length) return false
  const { data, error: linkError } = await db
    .from('contact_tags')
    .select('tag_id')
    .eq('contact_id', contactId)
    .in('tag_id', tags.map((tag) => tag.id as string))
    .limit(1)
  if (linkError) throw new Error(`contact_tags: ${linkError.message}`)
  return !!data?.length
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

  const tagName = t('optOutTag')
  const { data: tags } = await ctx.db
    .from('tags')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('name', tagName)
    .limit(1)
  let tagId = ((tags ?? [])[0] as { id: string } | undefined)?.id
  if (!tagId) {
    const { data: created, error: tagErr } = await ctx.db
      .from('tags')
      .insert({
        user_id: ctx.ownerUserId,
        account_id: ctx.accountId,
        name: tagName,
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
        const { reachedDemo } = await upsertDeal(ctx, {
          stage: stageForScore(score),
          name: str(input, 'nombre'),
          company: str(input, 'empresa'),
          summary,
          lostReason: cleanReason(str(input, 'motivo_no_compra')),
        })
        if (reachedDemo) {
          const contact = await loadContact(ctx)
          await notifyTeam(
            ctx,
            'ai_agent_hot_lead',
            t('hotLeadTitle'),
            `${contactLabel(contact)}: ${summary}`,
            contact,
          )
        }
        return score >= 70 ? RESULT.qualifiedHot : RESULT.qualified
      }
      case 'solicitar_demo': {
        await logAction(ctx, name, input)
        const when = str(input, 'cuando') || t('toBeDefined')
        await upsertDeal(ctx, {
          stage: 'demo',
          summary: str(input, 'resumen') || undefined,
          next: ctx.profile
            ? t('confirmNextStep', { step: ctx.profile.stepLabel, when })
            : t('confirmDemo', { when }),
        })
        const contact = await loadContact(ctx)
        await notifyTeam(
          ctx,
          'ai_agent_demo',
          ctx.profile ? t('nextStepTitle', { step: ctx.profile.stepLabel }) : t('demoTitle'),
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
        return qualifyScore(input, profile) >= 70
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
