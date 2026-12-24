import type { CareKind, CareStatus } from '@/lib/clients/care'
import type { Medium } from '@/lib/contacts/media'
import { isAsideStage } from '@/lib/pipeline-path'
import type { DemoRecord } from '@/lib/voice/demo'

// ============================================================
// A demo world: one made-up company, its customers and what happened
// with them. `demoRows` turns it into the rows of an account, so the
// screens show it exactly as they show a real one.
//
// Everything is relative to now. Hours ago are told in days: under 24 is
// always today, under 48 the working day before. `{2}` inside a text is the
// second working day from today, as whoever says it would («el jueves»).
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
  /** They asked for a person: what the assistant left written. */
  handoff?: string
  /** What the assistant suggests answering them. */
  reply?: string
  /** `due`: how many working days from today. */
  todo?: [kind: CareKind, title: string, status: CareStatus, due: number, waitsOn: 'us' | 'customer', source: 'team' | 'agent', hoursAgo: number][]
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
  /** The last one that isn't set aside is where people are customers. */
  stages: string[]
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
    baskets: Basket[]
  }
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const VAT = 1.19
/** How many hours ago the broadcast went out. */
const SENT = 98
/** Same measure as the calls page: voice, model and line. */
const PER_MINUTE_USD = 0.17
const zone = { timeZone: 'America/Santiago' } as const
// ponytail: only the holidays with a fixed date; Easter and the moving ones count as working days.
const HOLIDAYS = ['01-01', '05-01', '05-21', '09-18', '09-19', '12-08', '12-25']

/** YYYY-MM-DD in Chile. */
const dateOf = (at: number) => new Date(at).toLocaleDateString('en-CA', zone)

/** The n-th working day from now, or back when negative. */
function workday(n: number, now: number) {
  let at = now
  for (let left = Math.abs(n); left > 0; ) {
    at += Math.sign(n) * DAY
    const day = dateOf(at)
    if (new Date(day).getUTCDay() % 6 && !HOLIDAYS.includes(day.slice(5))) left--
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
const phoneOf = (i: number) => PHONE + String(i + 1).padStart(2, '0')

/** Everybody in the world. The rest of the portfolio gets its chat from how it buys. */
function everybody(world: DemoWorld): DemoPerson[] {
  const rest = world.rest.map(([company, name, tag, zone, seller, last, every, monthly, noBuy], i): DemoPerson => {
    // An order came out of its chat; whoever stopped buying was asked these days.
    const from = noBuy ? (1 + (i % 4)) * 24 + 6 + (i % 12) : last * 24 + 1 + (i % 5)
    const said: Said[] = noBuy
      ? [['b', world.ask], ['c', world.why[noBuy]], ['b', 'Gracias por contarme, {n}. Lo dejo anotado para el equipo.']]
      : world.usual[i % world.usual.length]
    return {
      company, name, tag, zone, seller, noBuy,
      // Whoever writes first is answering the broadcast.
      campaign: !noBuy && said[0][0] === 'c',
      buys: [last, every, monthly],
      chat: said.map(([who, text], k): Line => [who, text, from - k * 0.12]),
      ...(!noBuy && last <= 12 && { todo: [['order', world.order, last < 1 ? 'doing' : 'done', last < 1 ? 1 : -last, 'us', 'agent', from]] }),
      ...(noBuy && i % 2 === 0 && {
        call: {
          hoursAgo: from + 3,
          minutes: 0.8,
          scenario: 'Lleva más tiempo del normal sin comprar',
          objective: 'Saber por qué y qué falta para que vuelva',
          summary: `${world.why[noBuy]}. Motivo anotado en su ficha.`,
          interest: 'low',
          pain: world.why[noBuy],
          lines: [
            ['a', `Hola {n}, soy Sophie, asistente con inteligencia artificial de ${world.company}. ¿Tienes un minuto?`],
            ['u', 'Sí, dígame'],
            ['a', 'Hace tiempo que no nos compras. ¿Qué pasó?'],
            ['u', world.why[noBuy]],
            ['a', 'Gracias por la franqueza. Lo dejo anotado y el equipo te escribe por WhatsApp.'],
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
    deals: [] as Row[], care_items: [] as Row[], voice_calls: [] as Row[], notifications: [] as Row[],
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

  const customers = world.stages.filter((s) => !isAsideStage(s)).at(-1)
  const pipelineId = id()
  rows.pipelines.push({ id: pipelineId, ...own, name: world.pipeline, created_at: old })
  const stages = new Map(
    world.stages.map((name, position) => {
      const stage = { id: id(), pipeline_id: pipelineId, name, color, position }
      rows.pipeline_stages.push(stage)
      return [name, stage.id]
    }),
  )

  everybody(world).forEach((p, i) => {
    const contactId = id()
    const chatId = p.chat ? id() : null
    const phone = phoneOf(i)
    const say = (text: string, hoursAgo = 0) => fill(text, p.name, now, moment(hoursAgo, now))
    const chat = p.chat ?? []
    const [last] = chat.slice(-1)
    const met = chat[0]?.[2] ?? 24
    const mine = { account_id: accountId, contact_id: contactId }
    const theirs = chat.filter(([who]) => who === 'c')
    // Whoever gets a follow-up had already written the day before.
    const wrote = !p.missed && chat[0]?.[0] === 'b' ? met + 24 : theirs[0]?.[2]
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
      const waits = last[0] === 'c'
      const closed = !waits && last[2] > 48
      let unread = 0
      while (chat.at(-1 - unread)?.[0] === 'c') unread++
      rows.conversations.push({
        id: chatId, ...own, contact_id: contactId,
        status: closed ? 'closed' : 'open',
        closed_at: closed ? at(last[2]) : null,
        // What just came in is still nobody's.
        assigned_agent_id: waits && last[2] < 1 ? null : userId,
        last_message_text: say(last[1], last[2]), last_message_at: at(last[2]),
        unread_count: unread, created_at: came, first_inbound_at: wrote ? at(wrote) : null,
        ai_autoreply_disabled: !!p.handoff, ai_handoff_summary: p.handoff ? say(p.handoff, last[2]) : null,
      })
      chat.forEach(([who, text, ago], k) => {
        // The assistant answers. What goes out when nobody just wrote is a follow-up.
        const prev = chat[k - 1]
        const followUp = who === 'b' && (prev?.[0] !== 'c' || prev[2] - ago > 12)
        rows.messages.push({
          id: id(), conversation_id: chatId,
          sender_type: who === 'c' ? 'customer' : who === 'b' ? 'bot' : 'agent',
          sender_id: who === 'p' ? userId : null,
          ai_generated: who === 'b' && !followUp, content_type: 'text', content_text: say(text, ago),
          status: who === 'c' ? 'delivered' : 'read', message_id: `demo-${k + 1}`, created_at: at(ago),
        })
        if (followUp && text.includes(auto.asks)) {
          rows.automation_logs.push({
            id: id(), ...own, automation_id: automationId, contact_id: contactId, trigger_event: 'tag_added', status: 'success',
            steps_executed: steps.map((step) => ({ step_id: step.id, step_type: step.step_type, status: 'success' })), created_at: at(ago),
          })
        }
      })
    }

    if (p.deal) {
      const { title, stage, value, lost, why } = p.deal
      const status = lost ? 'lost' : stage === customers ? 'won' : 'open'
      const moved = at(last?.[2] ?? 24)
      rows.deals.push({
        id: id(), ...own, pipeline_id: pipelineId, stage_id: stages.get(stage), contact_id: contactId, conversation_id: chatId,
        title, value, currency: 'CLP', status, lost_reason: lost ?? why ?? null,
        created_at: came, updated_at: moved, closed_at: status === 'open' ? null : moved,
      })
    }

    // The broadcast went to these: who answered it, and who hasn't written since.
    const answered = !!p.campaign && wrote! < SENT
    if (answered || (theirs.at(-1)?.[2] ?? Infinity) >= SENT) {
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
        no_buy_reason: p.noBuy ?? null, updated_at: at(last?.[2] ?? 24),
      })
    }

    for (const [kind, title, status, due, waits_on, source, ago] of p.todo ?? []) {
      rows.care_items.push({
        id: id(), ...mine, kind, title: say(title, ago), status, waits_on, source,
        due_at: dateOf(due < 0 ? daysBack(-due, now) : workday(due, now)), created_at: at(ago), done_at: status === 'done' ? at(ago * 0.7) : null,
      })
    }

    if (p.alert) {
      const [type, title, body, ago] = p.alert
      rows.notifications.push({ id: id(), ...own, type: `ai_agent_${type}`, conversation_id: chatId, contact_id: contactId, title: say(title, ago), body: say(body, ago), created_at: at(ago) })
    }

    const call = p.call ?? p.missed
    if (call) {
      const talked = p.call
      const seconds = talked ? Math.round(talked.minutes * 60) : 0
      const told = (text?: string) => (text ? say(text, call.hoursAgo) : null)
      rows.voice_calls.push({
        id: id(), ...mine, conversation_id: `demo-${i + 1}`, agent_name: 'Sophie', phone: `+${phone}`,
        status: talked ? 'done' : 'failed', failure_reason: talked ? null : 'no-answer', answered: !!talked,
        started_at: at(call.hoursAgo), processed_at: at(call.hoursAgo), duration_secs: seconds,
        cost_usd: Number(((seconds / 60) * PER_MINUTE_USD).toFixed(2)), accepts_whatsapp: talked ? true : null,
        scenario: told(call.scenario), objective: told(talked?.objective), summary: told(talked?.summary),
        interest: talked?.interest ?? null, pain: told(talked?.pain), questions: told(talked?.questions),
        agreement: told(talked?.agreement), next_step: told(talked?.next), outcome: talked?.outcome ?? null,
        transcript: talked ? transcript(talked.lines.map(([who, text]) => [who, told(text)!]), seconds) : [],
      })
    }
  })

  for (const [title, content] of world.docs) rows.ai_knowledge_documents.push({ id: id(), account_id: accountId, created_by: userId, title, content })
  for (const [title, content_text] of world.quick) rows.quick_replies.push({ id: id(), ...own, title, kind: 'text', content_text })
  for (const [name, category, body_text] of world.templates) rows.message_templates.push({ id: id(), ...own, name, category, language: 'es', body_text, status: 'APPROVED', created_at: old })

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

/** The sample ERP record of a customer. Null for whoever hasn't bought yet. */
export function demoErp(world: DemoWorld, phone: string | null): ErpContext | null {
  const p = personAt(world, phone)
  if (!world.erp || !p?.buys) return null
  const i = Number(phone!.slice(PHONE.length))
  const [last, every, monthly] = p.buys
  const { products, baskets, priceList } = world.erp
  const priced = (basket: Basket, times = 1) =>
    basket.map(([code, quantity]) => {
      const [, name, unit, netPrice, stock] = products.find((x) => x[0] === code)!
      return { code, name, unit, quantity: Math.max(1, Math.round(quantity * times)), netPrice, stock }
    })
  const net = (lines: ReturnType<typeof priced>) => lines.reduce((sum, l) => sum + l.quantity * l.netPrice, 0)
  // A usual order adds up to what they buy in a month.
  const basket = baskets[i % baskets.length]
  const usual = p.erp?.usual ? priced(p.erp.usual) : priced(basket, (monthly * every) / 30 / VAT / net(priced(basket)))
  const total = Math.round(net(usual) * VAT)
  const [used, limit] = p.erp?.credit ?? [last <= 30 ? total : 0, Math.ceil((Math.max(monthly, total) * 2) / 500_000) * 500_000]
  return {
    code: String(1000 + i * 7),
    priceList,
    // Later invoices carry higher numbers.
    document: `Factura ${(48_900 - last * 9 + (i % 9)).toLocaleString('es-CL')}`,
    total,
    credit: world.erp.credit ? { used, limit } : null,
    usual,
  }
}
