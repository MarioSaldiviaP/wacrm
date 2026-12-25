import { nextOpening } from '@/lib/automations/sequence-rules'
import type { CareStatus } from '@/lib/clients/care'

// ============================================================
// A visit, from the day it is agreed to what came of it. Pure: which step
// is next and when. The server takes the steps (run.ts) and the screens
// draw this same list, so what is shown is what will happen.
// ============================================================

export const VISIT_OUTCOMES = ['interested', 'thinking', 'declined', 'no_show', 'cancelled', 'no_answer'] as const
export type VisitOutcome = (typeof VISIT_OUTCOMES)[number]
export type VisitSource = 'customer' | 'seller' | 'team'

export interface Visit {
  /** todo: asked for · doing: confirmed, being looked after · done. */
  status: CareStatus
  starts_at: string | null
  seller: string | null
  seller_phone: string | null
  confirmed_at: string | null
  reminded_at: string | null
  asked_at: string | null
  seller_called_at: string | null
  customer_called_at: string | null
  /** When the customer said they are going. */
  attending_at: string | null
  /** The last step that could not be done, as '<step>:<why>'. */
  problem: string | null
  outcome: VisitOutcome | null
  /** Why, or what they said, in few words. */
  outcome_note: string | null
  outcome_by: VisitSource | null
  /** The last call about it. */
  call_id: string | null
}

export const VISIT_COLUMNS =
  'starts_at, seller, seller_phone, confirmed_at, reminded_at, asked_at, seller_called_at, customer_called_at, attending_at, problem, outcome, outcome_note, outcome_by, call_id'

/** The steps in order, each with the mark it leaves. */
export const MARK = {
  confirm: 'confirmed_at',
  remind: 'reminded_at',
  ask: 'asked_at',
  seller: 'seller_called_at',
  customer: 'customer_called_at',
} as const satisfies Record<string, keyof Visit>
export type VisitStep = keyof typeof MARK
export const VISIT_STEPS = Object.keys(MARK) as VisitStep[]

/** What a new day or hour leaves undone. */
export const FRESH = {
  confirmed_at: null, reminded_at: null, asked_at: null, seller_called_at: null, customer_called_at: null,
  attending_at: null, problem: null, outcome: null, outcome_note: null, outcome_by: null, call_id: null,
} as const

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** When a customer gets a message nobody is waiting for, and when a phone may ring. */
const MESSAGE_HOURS = '09:00-20:30'
const CALL_HOURS = '10:00-19:00'

const messageOpening = (at: number, zone: string) => nextOpening(new Date(at), MESSAGE_HOURS, zone).getTime()

/** Days off besides weekends, by time zone. */
// ponytail: Chile's with a fixed date. Easter and the ones that move count as working days;
// add a country's list when an account from there turns its calls on.
export const HOLIDAYS: Record<string, string[]> = {
  'America/Santiago': ['01-01', '05-01', '05-21', '07-16', '08-15', '09-18', '09-19', '11-01', '12-08', '12-25'],
}

/** Working hours of a working day. */
function callOpening(at: number, zone: string) {
  const opening = (from: number) => nextOpening(new Date(from), CALL_HOURS, zone).getTime()
  const dayOff = (moment: number) => {
    const day = new Date(moment).toLocaleDateString('en-CA', { timeZone: zone })
    return new Date(day).getUTCDay() % 6 === 0 || !!HOLIDAYS[zone]?.includes(day.slice(5))
  }
  let day = opening(at)
  while (dayOff(day)) day = opening(day + DAY)
  return day
}

/** The day before, or that same morning when it was agreed later than that. */
function reminderAt(starts: number, confirmed: number, zone: string) {
  for (const before of [DAY, 3 * HOUR]) {
    const at = messageOpening(starts - before, zone)
    if (at >= confirmed + 2 * HOUR && at <= starts - HOUR) return at
  }
  return null
}

export interface VisitClock {
  zone: string
  now: number
  /** The account's calls are on. Without them a person is asked to find out. */
  calls: boolean
}

export interface VisitStop {
  step: VisitStep
  /** When it was done, or when it will be. */
  at: number
  done: boolean
  /** It was its turn and it could not be done. */
  failed: boolean
}

/** Every step of a visit with a day and an hour. Once there is an outcome, only what was done. */
export function visitPlan(v: Visit, { zone, now, calls }: VisitClock): VisitStop[] {
  if (!v.starts_at || v.status === 'todo') return []
  const over = !!v.outcome || v.status === 'done'
  const starts = Date.parse(v.starts_at)
  const mark = (step: VisitStep) => (v[MARK[step]] ? Date.parse(v[MARK[step]]!) : null)

  // Each step counts from the one before it, so a late one never piles up.
  const asked = mark('ask') ?? messageOpening(Math.max(starts + DAY, now), zone)
  const seller = mark('seller') ?? callOpening(Math.max(starts + 3 * DAY, asked + DAY, now), zone)
  const due: Record<VisitStep, number | null> = {
    // Written down after it happened: nothing left to confirm.
    confirm: now < starts ? now : null,
    // Half an hour before the visit there is nobody left to remind.
    remind: v.confirmed_at && now < starts - HOUR / 2 ? reminderAt(starts, Date.parse(v.confirmed_at), zone) : null,
    ask: asked,
    seller,
    customer: calls ? callOpening(Math.max(seller + DAY, now), zone) : null,
  }
  if (due.remind !== null) due.remind = messageOpening(Math.max(due.remind, now), zone)

  return VISIT_STEPS.flatMap((step): VisitStop[] => {
    const done = mark(step)
    if (done !== null) return [{ step, at: done, done: true, failed: !!v.problem?.startsWith(`${step}:`) }]
    const at = due[step]
    return over || at === null ? [] : [{ step, at, done: false, failed: false }]
  })
}

/** The step that comes next, and when. */
export const nextStep = (v: Visit, clock: VisitClock): VisitStop | null =>
  v.status === 'doing' ? (visitPlan(v, clock).find((s) => !s.done) ?? null) : null

/** The moment a clock in `zone` shows that day and hour. Null when it isn't a real one. */
export function momentAt(day: string, clock: string, zone: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return null
  const wall = Date.parse(`${day}T${clock}:00Z`)
  if (Number.isNaN(wall) || new Date(wall).toISOString().slice(0, 10) !== day) return null
  const offset = (at: number) => Date.parse(`${new Date(at).toLocaleString('sv-SE', { timeZone: zone }).replace(' ', 'T')}Z`) - at
  // Twice: the first guess can fall on the other side of a clock change.
  return new Date(wall - offset(wall - offset(wall)))
}

/** The other way round: what a clock in `zone` shows at that moment. */
export function wallClock(iso: string, zone: string): { day: string; clock: string } {
  const [day, clock] = new Date(iso).toLocaleString('sv-SE', { timeZone: zone }).split(' ')
  return { day, clock: clock.slice(0, 5) }
}

/** The stages a visit moves its deal to, told by name like the rest (see execute.ts). */
export const VISIT_STAGE = {
  booked: /visita (agendada|confirmada|coordinada|marcada|programada)|visit (booked|confirmed|scheduled)|방문 (예정|확정)/i,
  // The database reads these too, in `visit_from_deal` (migration 090).
  made: /(^|[^\p{L}])visit(ó|o|ou|ed)($|[^\p{L}])|visita (realizada|hecha|feita)|visit (made|done)|방문 완료/iu,
}
