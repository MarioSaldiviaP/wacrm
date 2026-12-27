import type { CareKind, CareStatus } from '@/lib/clients/care'
import type { Medium } from '@/lib/contacts/media'
import type { ErpOrder } from '@/lib/erp/types'
import { dealPhase, isAsideStage, newsOf, type Phase } from '@/lib/pipeline-path'
import { FRESH, HOLIDAYS, MARK, momentAt, nextStep, type Visit, type VisitOutcome } from '@/lib/visits/plan'
import { VISIT_MESSAGES, visitParams, visitTemplatePayload, visitText, visitWhen } from '@/lib/visits/templates'
import type { DemoRecord } from '@/lib/voice/demo'

// ============================================================
// A demo world: one made-up company, its customers and what happened
// with them. `demoRows` turns it into the rows of an account, so the
// screens show it exactly as they show a real one.
//
// Everything is relative to now. Hours ago are told in days: under 24 is
// always today, under 48 the working day before. `{2}` inside a text is the
// second working day from today, as whoever says it would («el jueves»).
// Nobody is left waiting: the assistant answers every message, and what only
// a person can decide goes on as a task, one per world (`handoff`).
// Companies, people, prices and figures are invented; the repository is
// public, so a real client's name never goes in a world.
// ============================================================

/** c: the customer · b: the assistant · p: a person of the team. */
type Who = 'c' | 'b' | 'p'
type Line = [who: Who, text: string, hoursAgo: number]
type Said = [who: Who, text: string]

interface Call {
  hoursAgo: number
  minutes: number
  scenario: string
  objective: string
  summary: string
  interest: DemoRecord['interest']
  pain?: string
  questions?: string
  agreement?: string
  next?: string
  outcome?: DemoRecord['outcome']
  /** a: the assistant · u: the person. */
  lines: [who: 'a' | 'u', text: string][]
}

/**
 * A visit. What was done about it comes from the same plan the system follows
 * (visits/plan.ts), and so does what its customer was written.
 */
interface DemoVisit {
  title: string
  /** Working days from today, back when negative, and the hour. */
  when?: [day: number, clock: string]
  /** In hours ago: asked for, confirmed if somebody did, and when they said they were going. */
  asked: number
  confirmed?: number
  going?: number
  /** `hoursAgo`: when they said it in the chat. */
  outcome?: { what: VisitOutcome; note: string } & ({ by: 'customer'; hoursAgo: number } | { by: 'seller' | 'customer'; call: Omit<Call, 'hoursAgo'> })
}

export interface DemoPerson {
  name: string
  company: string
  tag: string
  zone?: string
  seller?: string
  /** The medium that brought them in and, of a campaign, what it said. */
  from?: [medium: Medium, campaign?: string]
  /** They wrote because of the broadcast. */
  campaign?: boolean
  /** How they buy: last order (days ago), every how many days, and a usual month. */
  buys?: [last: number, every: number, monthly: number]
  noBuy?: string
  /** `lost`: why they didn't buy. `why`: what holds them back while it is open. */
  deal?: { title: string; stage: string; value: number; lost?: string; why?: string }
  /** Oldest first. */
  chat?: Line[]
  /** Only a person can decide it: what the assistant left written. It had answered them already. */
  handoff?: string
  /** What the assistant suggests that person write. */
  reply?: string
  /** `due`: how many working days from today. */
  todo?: [kind: CareKind, title: string, status: CareStatus, due: number, waitsOn: 'us' | 'customer', source: 'team' | 'agent', hoursAgo: number][]
  visits?: DemoVisit[]
  alert?: [type: 'demo' | 'handoff' | 'hot_lead', title: string, body: string, hoursAgo: number]
  call?: Call
  /** Rang and nobody answered. */
  missed?: { hoursAgo: number; scenario: string }
  /** What the ERP says of them, when the usual basket won't do. */
  erp?: { usual?: Basket; credit?: [used: number, limit: number] }
}

type Basket = [code: string, quantity: number][]

export interface DemoWorld {
  company: string
  pipeline: string
  /** What it calls each one, and what it means. The last one that isn't set aside is where deals are won. */
  stages: [name: string, phase: Phase][]
  people: DemoPerson[]
  /** The rest of the portfolio: who they are and how they buy. */
  rest: [company: string, name: string, tag: string, zone: string, seller: string, last: number, every: number, monthly: number, noBuy?: string][]
  /** How a usual order sounds, and what it is called. */
  usual: Said[][]
  order: string
  /** What somebody who stopped buying is asked, and what each reason sounds like. */
  ask: string
  why: Record<string, string>
  docs: [title: string, content: string][]
  quick: [title: string, text: string][]
  templates: [name: string, category: 'Marketing' | 'Utility', body: string][]
  /** The medium this business puts forward. */
  own: Medium
  broadcast: { name: string; template: string }
  /** Starts when the tag is put; waits; sends the template. `asks`: what tells its messages from the rest. */
  automation: { name: string; description: string; tag: string; days: number; template: string; asks: string }
  erp?: {
    /** Only what that ERP really hands over: see EVALUACION-ERP. */
    credit: boolean
    priceList: string
    products: [code: string, name: string, unit: string, netPrice: number, stock: number][]
    /** What one costs from a quantity on. */
    volume?: [code: string, from: number, netPrice: number][]
    baskets: Basket[]
  }
  /**
   * Orders that come in while it is being watched (live.ts): these are the
   * words, and every figure is what the ERP answers. Without `wants`, they
   * say yes to what they were just shown.
   */
  live?: { who: string; says: string; wants?: Basket }[]
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const VAT = 1.19
/** How many hours ago the broadcast went out. */
const SENT = 98
/** Same measure as the calls page: voice, model and line. */
const PER_MINUTE_USD = 0.17
const ZONE = 'America/Santiago'
const zone = { timeZone: ZONE } as const

/** YYYY-MM-DD in Chile. */
const dateOf = (at: number) => new Date(at).toLocaleDateString('en-CA', zone)

/** The n-th working day from now, or back when negative. */
function workday(n: number, now: number) {
  let at = now
  for (let left = Math.abs(n); left > 0; ) {
    at += Math.sign(n) * DAY
    const day = dateOf(at)
    if (new Date(day).getUTCDay() % 6 && !HOLIDAYS[ZONE].includes(day.slice(5))) left--
  }
  return at
}
/** Up to three days back are working days; from there on, plain days. */
const daysBack = (n: number, now: number) => (n <= 3 ? workday(-n, now) : Math.min(now - n * DAY, workday(-3, now)))

/** When something happened: nobody writes at night, and today never spills into yesterday. */
function moment(hoursAgo: number, now: number) {
  const days = Math.floor(hoursAgo / 24)
  const day = daysBack(days, now)
  const [h, m] = new Date(day).toLocaleTimeString('en-GB', { ...zone, hour: '2-digit', minute: '2-digit' }).split(':').map(Number)
  const midnight = day - h * HOUR - m * 60_000
  const close = days ? midnight + 20 * HOUR : now
  const open = days || h > 9 ? midnight + 9 * HOUR : Math.max(midnight, now - HOUR)
  return close - ((hoursAgo % 24) / 24) * (close - open)
}

/** The person's name and the days, as they are said at `said`. */
function fill(text: string, name: string, now: number, said = now) {
  return text
    .replaceAll('{n}', name.split(' ')[0])
    .replace(/\{(\d)\}/g, (_, n) => {
      const day = workday(Number(n), now)
      if (dateOf(day) === dateOf(said)) return 'hoy'
      if (dateOf(day) === dateOf(said + DAY)) return 'mañana'
      return `el ${new Date(day).toLocaleDateString('es-CL', { ...zone, weekday: 'long' })}`
    })
    .replaceAll(' de el ', ' del ')
}

/** Phones that can't exist: no Chilean mobile starts with a zero. */
const PHONE = '569000001'
const SELLER_PHONE = '569000002'
const phoneOf = (i: number, of = PHONE) => of + String(i + 1).padStart(2, '0')

/** A visit with all that has been done about it by now. */
function visitSoFar(v: DemoVisit, seller: string | null, sellerPhone: string | null, now: number): Visit {
  const iso = (at: number) => new Date(at).toISOString()
  let visit: Visit = {
    ...FRESH,
    status: v.confirmed ? 'doing' : 'todo',
    starts_at: v.when ? momentAt(dateOf(workday(v.when[0], now)), v.when[1], ZONE)!.toISOString() : null,
    seller, seller_phone: sellerPhone,
    confirmed_at: v.confirmed ? iso(moment(v.confirmed, now)) : null,
    attending_at: v.going ? iso(moment(v.going, now)) : null,
  }
  if (!v.confirmed) return visit
  const { outcome } = v
  const last = outcome && 'call' in outcome ? MARK[outcome.by] : null
  const until = outcome && 'hoursAgo' in outcome ? moment(outcome.hoursAgo, now) : now
  for (let at = moment(v.confirmed, now); !last || !visit[last]; ) {
    const next = nextStep(visit, { zone: ZONE, now: at, calls: true })
    if (!next || next.at > until) break
    at = next.at
    visit = { ...visit, [MARK[next.step]]: iso(at) }
  }
  return outcome ? { ...visit, status: 'done', outcome: outcome.what, outcome_note: outcome.note, outcome_by: outcome.by } : visit
}

/** Everybody in the world. The rest of the portfolio gets its chat from how it buys. */
function everybody(world: DemoWorld): DemoPerson[] {
  const rest = world.rest.map(([company, name, tag, zone, seller, last, every, monthly, noBuy], i): DemoPerson => {
    // An order came out of its chat; whoever stopped buying was asked these days.
    const from = noBuy ? (1 + (i % 4)) * 24 + 6 + (i % 12) : last * 24 + 1 + (i % 5)
    // Who didn't answer the chat is called, and what they say on the phone isn't asked again.
    const called = !!noBuy && i % 2 === 0
    const said: Said[] = called
      ? [['b', `Hola {n}. ${world.ask}`], ['b', 'Gracias por atenderme, {n}. Dejé anotado lo que me contaste.']]
      : noBuy
        ? [['b', `Hola {n}. ${world.ask}`], ['c', world.why[noBuy]], ['b', 'Gracias por contarme, {n}. Lo dejo anotado para el equipo.']]
        : world.usual[i % world.usual.length]
    return {
      company, name, tag, zone, seller, noBuy,
      // Whoever writes first is answering the broadcast.
      campaign: !noBuy && said[0][0] === 'c',
      buys: [last, every, monthly],
      chat: said.map(([who, text], k): Line => [who, text, called && !k ? from + 24 : from - k * 0.12]),
      ...(!noBuy && last <= 12 && { todo: [['order', world.order, last < 1 ? 'doing' : 'done', last < 1 ? 1 : -last, 'us', 'agent', from]] }),
      ...(called && {
        call: {
          hoursAgo: from + 1,
          minutes: 0.8,
          scenario: 'Se salió de su ritmo de siempre',
          objective: 'Saber por qué y qué falta para que vuelva',
          summary: `${world.why[noBuy!]}. Motivo anotado en su ficha.`,
          interest: 'low',
          pain: world.why[noBuy!],
          lines: [
            ['a', `Hola {n}, soy Sophie, asistente con inteligencia artificial de ${world.company}. ¿Tienes un minuto?`],
            ['u', 'Sí, dígame'],
            ['a', world.ask],
            ['u', world.why[noBuy!]],
            ['a', 'Gracias por la franqueza. Lo dejo anotado para el equipo.'],
          ],
        },
      }),
    }
  })
  return [...world.people, ...rest]
}

/** Spreads the lines over the call by how long each one is. */
function transcript(lines: Call['lines'], seconds: number) {
  const words = lines.map(([, text]) => text.split(' ').length)
  const total = words.reduce((sum, n) => sum + n, 0)
  let at = 2
  return lines.map(([who, text], i) => {
    const turn = { role: who === 'a' ? 'agent' : 'user', text, at: Math.round(at) }
    at += (words[i] / total) * (seconds - 4)
    return turn
  })
}

type Row = Record<string, unknown>
/** What a pending item leaves empty: only a visit fills it in. */
const CARE = { due_at: null, done_at: null, starts_at: null, seller: null, seller_phone: null, ...FRESH }

export const attendsVisits = (world: DemoWorld) => world.people.some((p) => p.visits)

/** The rows of a demo account, by table. Every row of a table has the same keys. */
export function demoRows(world: DemoWorld, accountId: string, userId: string, now = Date.now()) {
  const own = { account_id: accountId, user_id: userId }
  const id = () => crypto.randomUUID()
  const at = (hoursAgo: number) => new Date(moment(hoursAgo, now)).toISOString()
  const old = at(300 * 24)
  // One palette: a stage or a tag is told by its name, not by its colour.
  const color = '#3f9b6b'

  const rows = {
    tags: [] as Row[], contacts: [] as Row[], contact_tags: [] as Row[], customer_care: [] as Row[],
    pipelines: [] as Row[], pipeline_stages: [] as Row[], conversations: [] as Row[], messages: [] as Row[],
    deals: [] as Row[], deal_moves: [] as Row[], care_items: [] as Row[], voice_calls: [] as Row[], notifications: [] as Row[],
    ai_knowledge_documents: [] as Row[], quick_replies: [] as Row[], message_templates: [] as Row[],
    broadcasts: [] as Row[], broadcast_recipients: [] as Row[], automations: [] as Row[], automation_steps: [] as Row[], automation_logs: [] as Row[],
  }

  const auto = world.automation
  const automationId = id()
  const steps = [
    { id: id(), automation_id: automationId, step_type: 'wait', step_config: { amount: auto.days, unit: 'days' }, position: 0 },
    { id: id(), automation_id: automationId, step_type: 'send_template', step_config: { template_name: auto.template, language: 'es' }, position: 1 },
  ]

  const broadcastId = id()
  const tags = new Map<string, string>()
  const tagId = (name: string) => {
    if (!tags.has(name)) {
      tags.set(name, id())
      rows.tags.push({ id: tags.get(name), ...own, name, color, created_at: old })
    }
    return tags.get(name)!
  }

  const path = world.stages.filter(([, phase]) => !isAsideStage({ phase })).map(([name]) => name)
  const customers = path.at(-1)
  const meaning = new Map(world.stages)
  const pipelineId = id()
  rows.pipelines.push({ id: pipelineId, ...own, name: world.pipeline, created_at: old })
  const stages = new Map(
    world.stages.map(([name, phase], position) => {
      const stage = { id: id(), pipeline_id: pipelineId, name, color, position, phase }
      rows.pipeline_stages.push(stage)
      return [name, stage.id]
    }),
  )

  const iso = (moment: number) => new Date(moment).toISOString()
  const all = everybody(world)
  const sellers = [...new Set(all.flatMap((p) => p.seller ?? []))]

  all.forEach((p, i) => {
    const contactId = id()
    const chatId = p.chat ? id() : null
    const phone = phoneOf(i)
    const sellerPhone = p.seller ? `+${phoneOf(sellers.indexOf(p.seller), SELLER_PHONE)}` : null
    const say = (text: string, hoursAgo = 0) => fill(text, p.name, now, moment(hoursAgo, now))
    const visits = (p.visits ?? []).map((v) => {
      const so = visitSoFar(v, p.seller ?? null, sellerPhone, now)
      const { outcome } = v
      const ended = outcome && ('hoursAgo' in outcome ? moment(outcome.hoursAgo, now) : Date.parse(so[MARK[outcome.by]]!))
      return { ...v, so, ended }
    })
    // What they were written about a visit takes its place among the rest.
    const chat = [
      ...(p.chat ?? []).map(([who, text, ago]) => ({ who, text: say(text.replaceAll('{v}', visits[0]?.so.starts_at ? visitWhen(visits[0].so.starts_at, ZONE, 'es') : ''), ago), ago, at: moment(ago, now), auto: false })),
      ...visits.flatMap(({ so }) => VISIT_MESSAGES.flatMap((m) => {
        const sent = Date.parse(so[MARK[m]] ?? '')
        const facts = { name: p.name, startsAt: so.starts_at!, seller: so.seller }
        return sent ? [{ who: 'b' as const, text: visitText(m, visitParams(m, facts, ZONE, 'es'), 'es'), ago: (now - sent) / HOUR, at: sent, auto: true }] : []
      })),
    ].sort((a, b) => a.at - b.at)
    const last = chat.at(-1)
    const met = chat[0]?.ago ?? 24
    const mine = { account_id: accountId, contact_id: contactId }
    const theirs = chat.filter(({ who }) => who === 'c')
    // Whoever gets a follow-up had already written the day before.
    const wrote = !p.missed && chat[0]?.who === 'b' ? met + 24 : theirs[0]?.ago
    const came = at(Math.max(met, wrote ?? 0, p.missed?.hoursAgo ?? 0))

    // Whoever already buys was here long before this chat.
    const since = p.buys ? at((200 + i * 5) * 24) : came
    rows.contacts.push({
      id: contactId, ...own, phone, name: p.name, company: p.company,
      referral_source: p.from ? { medium: p.from[0], ...(p.from[1] && { source_type: 'ad', headline: p.from[1] }) } : null,
      referral_received_at: p.from ? since : null,
      created_at: since,
    })
    rows.contact_tags.push({ contact_id: contactId, tag_id: tagId(p.tag) })

    if (last) {
      const closed = last.ago > 48
      rows.conversations.push({
        id: chatId, ...own, contact_id: contactId,
        status: closed ? 'closed' : 'open',
        closed_at: closed ? iso(last.at) : null,
        // The assistant has them all. Only what a person has to decide is somebody's.
        assigned_agent_id: p.handoff ? userId : null,
        last_message_text: last.text, last_message_at: iso(last.at),
        unread_count: 0, created_at: came, first_inbound_at: wrote ? at(wrote) : null,
        ai_autoreply_disabled: !!p.handoff, ai_handoff_summary: p.handoff ? say(p.handoff, last.ago) : null,
      })
      chat.forEach(({ who, text, ago, at: said, auto: sent }, k) => {
        // The assistant answers. What goes out when nobody just wrote is a follow-up.
        const prev = chat[k - 1]
        const followUp = who === 'b' && (sent || prev?.who !== 'c' || prev.ago - ago > 12)
        rows.messages.push({
          id: id(), conversation_id: chatId,
          sender_type: who === 'c' ? 'customer' : who === 'b' ? 'bot' : 'agent',
          sender_id: who === 'p' ? userId : null,
          ai_generated: who === 'b' && !followUp, content_type: 'text', content_text: text,
          status: who === 'c' ? 'delivered' : 'read', message_id: `demo-${k + 1}`, created_at: iso(said),
        })
        if (followUp && text.includes(auto.asks)) {
          rows.automation_logs.push({
            id: id(), ...own, automation_id: automationId, contact_id: contactId, trigger_event: 'tag_added', status: 'success',
            steps_executed: steps.map((step) => ({ step_id: step.id, step_type: step.step_type, status: 'success' })), created_at: iso(said),
          })
        }
      })
    }

    if (p.deal) {
      const { title, stage, value, lost, why } = p.deal
      const status = lost ? 'lost' : stage === customers ? 'won' : 'open'
      const moved = iso(Math.max(last?.at ?? moment(24, now), ...visits.map((v) => v.ended ?? 0)))
      const dealId = id()
      // Each step up to where they are, spread over the days it took. The first ones move on their own; the price, a person gives.
      const steps = [...path.slice(0, path.indexOf(stage) + 1 || 1), ...(path.includes(stage) ? [] : [stage])]
        .map((name) => ({ name, phase: name === stage && !lost ? dealPhase(status, { phase: meaning.get(name) }) : meaning.get(name)! }))
      if (lost) steps.push({ name: stage, phase: 'lost' })
      // Whoever already buys has done it at their own pace, before this chat.
      const orders = steps.filter((step) => step.phase === 'bought' || step.phase === 'returning').length
      const start = p.buys && orders ? iso(Date.parse(moved) - orders * p.buys[1] * DAY) : came
      // Nobody tries a sample in ten minutes: whoever ordered on the spot went straight there.
      if (Date.parse(moved) - Date.parse(start) < HOUR) steps.splice(1, steps.length - 2)
      // A visit says itself when it was agreed and when it was known how it went.
      const visit = visits.find(({ so }) => so.confirmed_at)
      const known = visit ? [visit.so.confirmed_at, visit.ended && iso(visit.ended)] : []
      steps.forEach((step, k) => {
        const when = (step.phase === 'booked' && known.shift())
          || iso(Date.parse(start) + ((Date.parse(moved) - Date.parse(start)) * k) / Math.max(1, steps.length - 1))
        rows.deal_moves.push({
          id: id(), account_id: accountId, deal_id: dealId,
          from_stage_id: k ? stages.get(steps[k - 1].name) : null, to_stage_id: stages.get(step.name),
          from_phase: k ? steps[k - 1].phase : null, to_phase: step.phase,
          moved_by: ['quoted', 'bought', 'lost'].includes(step.phase!) ? userId : null, at: when, acted_at: when,
          told: p.from?.[1] ? newsOf({ from_phase: k ? steps[k - 1].phase : null, to_phase: step.phase, now: steps.at(-1)!.phase }) : [],
        })
      })
      rows.deals.push({
        id: dealId, ...own, pipeline_id: pipelineId, stage_id: stages.get(stage), contact_id: contactId, conversation_id: chatId,
        title, value, currency: 'CLP', status, lost_reason: lost ?? why ?? null,
        created_at: start, updated_at: moved, closed_at: status === 'open' ? null : moved,
      })
    }

    // The broadcast went to these: who answered it, and who hasn't written since.
    const answered = !!p.campaign && wrote! < SENT
    if (answered || (theirs.at(-1)?.ago ?? Infinity) >= SENT) {
      const read = answered || i % 4 > 0
      rows.broadcast_recipients.push({
        id: id(), broadcast_id: broadcastId, contact_id: contactId, status: answered ? 'replied' : read ? 'read' : 'delivered',
        sent_at: at(SENT), delivered_at: at(SENT - 0.1), read_at: read ? at(SENT - 1) : null, replied_at: answered ? at(wrote!) : null, created_at: at(SENT),
      })
    }

    // Whoever has one is listed in Clientes, «quienes ya te compraron».
    if (p.buys) {
      const [daysAgo, every, month] = p.buys
      rows.customer_care.push({
        ...mine, seller: p.seller ?? null, zone: p.zone ?? null,
        last_order_at: dateOf(daysBack(daysAgo, now)), order_every_days: every, monthly_value: month,
        no_buy_reason: p.noBuy ?? null, updated_at: last ? iso(last.at) : at(24),
      })
    }

    for (const [kind, title, status, due, waits_on, source, ago] of p.todo ?? []) {
      rows.care_items.push({
        id: id(), ...mine, kind, title: say(title, ago), status, waits_on, source, created_at: at(ago), ...CARE,
        due_at: dateOf(due < 0 ? daysBack(-due, now) : workday(due, now)), done_at: status === 'done' ? iso(Math.min(now, Math.max(moment(ago * 0.7, now), moment(ago, now) + HOUR))) : null,
      })
    }

    const alert = (type: string, title: string, body: string, when: number) =>
      rows.notifications.push({ id: id(), ...own, type: `ai_agent_${type}`, conversation_id: chatId, contact_id: contactId, title, body, created_at: iso(when) })
    if (p.alert) {
      const [type, title, body, ago] = p.alert
      alert(type, say(title, ago), say(body, ago), moment(ago, now))
    }

    /** One call, to them or to who received them. Without lines, nobody answered. */
    const ring = (when: number, call: Partial<Call>, visit?: Visit, callee: string | null = null) => {
      const { lines } = call
      const seconds = lines ? Math.round(call.minutes! * 60) : 0
      const told = (text?: string) =>
        text ? fill(visit ? text.replaceAll('{v}', visitWhen(visit.starts_at!, ZONE, 'es', false)) : text, p.name, now, when) : null
      const row = {
        id: id(), ...mine, contact_id: callee ? null : contactId, callee, conversation_id: `demo-${rows.voice_calls.length + 1}`,
        agent_name: 'Sophie', phone: callee ? sellerPhone : `+${phone}`,
        status: lines ? 'done' : 'failed', failure_reason: lines ? null : 'no-answer', answered: !!lines,
        started_at: iso(when), processed_at: iso(when), duration_secs: seconds,
        cost_usd: Number(((seconds / 60) * PER_MINUTE_USD).toFixed(2)), accepts_whatsapp: lines && !visit ? true : null,
        scenario: told(call.scenario), objective: told(call.objective), summary: told(call.summary),
        interest: call.interest ?? null, pain: told(call.pain), questions: told(call.questions),
        agreement: told(call.agreement), next_step: told(call.next), outcome: call.outcome ?? null,
        transcript: lines ? transcript(lines.map(([who, text]) => [who, told(text)!]), seconds) : [],
      }
      rows.voice_calls.push(row)
      return row.id
    }
    const call = p.call ?? p.missed
    if (call) ring(moment(call.hoursAgo, now), call)

    for (const { title, asked, outcome, so, ended } of visits) {
      const { status, ...rest } = so
      const calls = (['seller', 'customer'] as const).flatMap((who) => {
        const when = Date.parse(so[MARK[who]] ?? '')
        const talked = outcome && 'call' in outcome && outcome.by === who ? outcome.call : { scenario: 'Saber cómo resultó la visita' }
        return when ? [ring(when, talked, so, who === 'seller' ? p.seller : null)] : []
      })
      rows.care_items.push({
        id: id(), ...mine, kind: 'visit', title: say(title, asked), status, waits_on: status === 'doing' ? 'customer' : 'us',
        source: 'agent', created_at: at(asked), ...CARE, ...rest,
        due_at: status === 'todo' ? dateOf(now) : null, done_at: ended ? iso(ended) : null, call_id: calls.at(-1) ?? null,
      })
      if (outcome && ended && calls.length) {
        const source = outcome.by === 'seller' ? ` Lo dijo ${p.seller}.` : ''
        alert(outcome.what === 'interested' ? 'hot_lead' : 'handoff', `${p.name}: resultado de su visita`, `${outcome.note}.${source}`, ended)
      }
    }
  })

  for (const [title, content] of world.docs) rows.ai_knowledge_documents.push({ id: id(), account_id: accountId, created_by: userId, title, content })
  for (const [title, content_text] of world.quick) rows.quick_replies.push({ id: id(), ...own, title, kind: 'text', content_text })
  const templates = [
    ...world.templates,
    // The three every account that looks after visits registers with WhatsApp.
    ...(attendsVisits(world) ? VISIT_MESSAGES : []).map((m) => {
      const { name, category, body_text } = visitTemplatePayload('es', m)
      return [name, category, body_text] as const
    }),
  ]
  for (const [name, category, body_text] of templates) rows.message_templates.push({ id: id(), ...own, name, category, language: 'es', body_text, status: 'APPROVED', created_at: old })

  // How many got it, read it and answered: the database counts them from its recipients.
  const { name, template } = world.broadcast
  rows.broadcasts.push({
    id: broadcastId, ...own, name, template_name: template, template_language: 'es', status: 'sent',
    total_recipients: rows.broadcast_recipients.length, created_at: at(SENT),
  })

  const runs = rows.automation_logs.map((l) => String(l.created_at)).sort()
  rows.automations.push({
    id: automationId, ...own, name: auto.name, description: auto.description,
    trigger_type: 'tag_added', trigger_config: { tag_id: tagId(auto.tag) }, is_active: true, execution_count: runs.length, last_executed_at: runs.at(-1), created_at: old,
  })
  rows.automation_steps.push(...steps)
  return rows
}

const personAt = (world: DemoWorld, phone: string | null) =>
  phone?.startsWith(PHONE) ? everybody(world)[Number(phone.slice(PHONE.length)) - 1] : undefined

/** What the assistant would answer this person. */
export function demoReply(world: DemoWorld, phone: string | null, now = Date.now()) {
  const p = personAt(world, phone)
  return p?.reply ? fill(p.reply, p.name, now) : null
}

/** What an ERP knows of one customer, to read before answering them. */
export interface ErpContext {
  code: string
  priceList: string
  document: string
  /** Of the last document, tax included. */
  total: number
  /** What they owe and up to how much. Not every ERP hands it over. */
  credit: { used: number; limit: number } | null
  usual: { code: string; name: string; unit: string; quantity: number; netPrice: number; stock: number }[]
}

/**
 * The sample ERP record of a customer, with the orders that got in while the
 * demo was watched, newest first. Null for whoever hasn't bought yet.
 */
export function demoErp(world: DemoWorld, phone: string | null, placed: Pick<ErpOrder, 'customerCode' | 'lines' | 'netTotal' | 'number'>[] = []): ErpContext | null {
  const p = personAt(world, phone)
  if (!world.erp || !p?.buys) return null
  const i = Number(phone!.slice(PHONE.length))
  const [last, every, monthly] = p.buys
  const { products, baskets, priceList } = world.erp
  const code = String(1000 + i * 7)
  const taken = (item: string) => placed.flatMap((o) => o.lines).reduce((sum, l) => sum + (l.code === item ? l.quantity : 0), 0)
  const priced = (basket: Basket, times = 1) =>
    basket.map(([item, quantity]) => {
      const [, name, unit, netPrice, stock] = products.find((x) => x[0] === item)!
      return { code: item, name, unit, quantity: Math.max(1, Math.round(quantity * times)), netPrice, stock: stock - taken(item) }
    })
  const net = (lines: ReturnType<typeof priced>) => lines.reduce((sum, l) => sum + l.quantity * l.netPrice, 0)
  // A usual order adds up to what they buy in a month.
  const basket = baskets[i % baskets.length]
  const usual = p.erp?.usual ? priced(p.erp.usual) : priced(basket, (monthly * every) / 30 / VAT / net(priced(basket)))
  const total = Math.round(net(usual) * VAT)
  const [used, limit] = p.erp?.credit ?? [last <= 30 ? total : 0, Math.ceil((Math.max(monthly, total) * 2) / 500_000) * 500_000]
  const mine = placed.filter((o) => o.customerCode === code).map((o) => ({ document: `Orden ${o.number}`, total: Math.round(o.netTotal * VAT) }))
  return {
    code,
    priceList,
    // Later invoices carry higher numbers.
    document: `Factura ${(48_900 - last * 9 + (i % 9)).toLocaleString('es-CL')}`,
    total,
    ...mine.at(0),
    credit: world.erp.credit ? { used: mine.reduce((sum, o) => sum + o.total, used), limit } : null,
    usual,
  }
}

/** Everybody the ERP knows, with the phone they write from. */
export const demoCustomers = (world: DemoWorld) =>
  everybody(world).flatMap(({ name, company }, i) => {
    const erp = demoErp(world, phoneOf(i))
    return erp ? [{ name, company, phone: phoneOf(i), erp }] : []
  })
