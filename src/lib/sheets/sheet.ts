import { isBrandId, type BrandId } from '@/lib/brand'
import { isIndustry, type IndustryId } from '@/lib/demo/industries'
import type { TranscriptTurn } from '@/lib/voice/call-event'

// ============================================================
// What a call leaves for the person who took it, on one page: their
// words, the place of their process each one belongs to, what moves it
// and what comes next. The screen that draws it is the same inside the
// CRM and at the client's link.
// ============================================================

/** How every call goes. The screen says why we do each one. */
export const MOMENTS = ['open', 'understand', 'pain', 'confirm', 'widen', 'agree'] as const
export type Moment = (typeof MOMENTS)[number]

/** Who moves a stage: the WhatsApp agent, a call, or their own team. */
export const MOVERS = ['whatsapp', 'call', 'team'] as const
export type Mover = (typeof MOVERS)[number]

export interface SheetStage {
  name: string
  /** Their words about it, and the second of the call where they are. */
  quote?: string
  at?: number
  /** Where they said it hurts most. */
  pain?: boolean
  /** What makes it advance. */
  move: string
  by: Mover
  /** It works today; otherwise it is set up with the project. */
  ready: boolean
}

/** Somebody made up, to see the process with people in it. */
export interface SheetPerson {
  name: string
  what: string
  /** The stage where they stop today, and the one they reach. */
  at: number
  then: number
}

export interface SheetStep {
  title: string
  note?: string
  /** What stands where a stage has its number: a day, a word. */
  mark?: string
  state: 'done' | 'now' | 'next'
  /** With a time, the page offers it to the calendar. */
  at?: string
  minutes?: number
}

export interface SheetQuestion {
  id: string
  text: string
  options: string[]
}

export interface SheetContent {
  company: string
  person: string
  /** What the call left clear, in one line. */
  headline: string
  call: {
    at: string
    seconds: number
    agent: string
    turns: TranscriptTurn[]
    /** How loud each slice of the recording is, 0 to 99. */
    peaks?: number[]
  }
  /** The second where each moment starts, in the order of MOMENTS. */
  moments: number[]
  stages: SheetStage[]
  people: SheetPerson[]
  steps: SheetStep[]
  questions: SheetQuestion[]
  host: { name: string; role?: string; phone?: string; email?: string }
  /** The demo closest to their business. Without one they choose. */
  world?: IndustryId
  /** The name they were called with. Without one, the deployment's. */
  brand?: BrandId
}

const rec = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown) => (Array.isArray(v) ? v : [])
const text = (v: unknown, max = 240) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const opt = (v: unknown, max?: number) => text(v, max) || undefined
const int = (v: unknown, min: number, max: number, or: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : or
/** A second of the call, to the tenth: a sentence can start in the middle of one. */
const sec = (v: unknown, min: number, max: number, or: number) => int(typeof v === 'number' ? v * 10 : v, min * 10, max * 10, or * 10) / 10

/**
 * A sheet that can be drawn, whatever was stored or a model wrote: known
 * fields only, bounded, and every index inside its list.
 */
export function readSheet(raw: unknown): SheetContent {
  const s = rec(raw)
  const call = rec(s.call)
  const seconds = int(call.seconds, 1, 36_000, 60)
  const stages = list(s.stages).slice(0, 8).flatMap((x): SheetStage[] => {
    const g = rec(x)
    const name = text(g.name, 40)
    if (!name) return []
    return [{
      name,
      quote: opt(g.quote),
      at: typeof g.at === 'number' ? sec(g.at, 0, seconds, 0) : undefined,
      pain: g.pain === true || undefined,
      move: text(g.move, 160),
      by: (MOVERS as readonly unknown[]).includes(g.by) ? (g.by as Mover) : 'team',
      ready: g.ready === true,
    }]
  })
  const last = Math.max(0, stages.length - 1)
  let from = 0
  return {
    company: text(s.company, 80),
    person: text(s.person, 80),
    headline: text(s.headline, 160),
    call: {
      at: text(call.at, 40),
      seconds,
      agent: text(call.agent, 40) || 'Sophie',
      turns: list(call.turns).slice(0, 400).flatMap((x): TranscriptTurn[] => {
        const g = rec(x)
        const said = text(g.text, 1200)
        return said ? [{ role: g.role === 'user' ? 'user' : 'agent', text: said, at: sec(g.at, 0, seconds, 0) }] : []
      }),
      peaks: Array.isArray(call.peaks) ? call.peaks.slice(0, 4000).map((p) => int(p, 0, 99, 0)) : undefined,
    },
    // Always six, never going back.
    moments: MOMENTS.map((_, i) => (from = sec(list(s.moments)[i], from, seconds, from))),
    stages,
    people: list(s.people).slice(0, 40).flatMap((x): SheetPerson[] => {
      const g = rec(x)
      const name = text(g.name, 60)
      const at = int(g.at, 0, last, 0)
      return name ? [{ name, what: text(g.what, 80), at, then: int(g.then, at, last, last) }] : []
    }),
    steps: list(s.steps).slice(0, 7).flatMap((x): SheetStep[] => {
      const g = rec(x)
      const title = text(g.title, 60)
      const at = text(g.at, 40)
      return title
        ? [{
            title,
            note: opt(g.note, 160),
            mark: opt(g.mark, 16),
            state: g.state === 'done' || g.state === 'now' ? g.state : 'next',
            at: at && !Number.isNaN(Date.parse(at)) ? at : undefined,
            minutes: g.minutes === undefined ? undefined : int(g.minutes, 5, 480, 30),
          }]
        : []
    }),
    questions: list(s.questions).slice(0, 5).flatMap((x, i): SheetQuestion[] => {
      const g = rec(x)
      const question = text(g.text, 160)
      const options = list(g.options).map((o) => text(o, 60)).filter(Boolean).slice(0, 6)
      return question && options.length > 1 ? [{ id: text(g.id, 24) || `q${i + 1}`, text: question, options }] : []
    }),
    host: {
      name: text(rec(s.host).name, 80),
      role: opt(rec(s.host).role, 80),
      phone: opt(rec(s.host).phone, 30),
      email: opt(rec(s.host).email, 120),
    },
    world: isIndustry(s.world) ? s.world : undefined,
    brand: isBrandId(s.brand) ? s.brand : undefined,
  }
}

/** The moment of the call a second belongs to. */
export function momentAt(moments: number[], second: number): number {
  let i = 0
  while (i < moments.length - 1 && moments[i + 1] <= second) i++
  return i
}

/** What it takes to be a user of the system. The email opened the door. */
export const PROFILE = ['name', 'job', 'phone', 'email'] as const
export type Profile = Record<(typeof PROFILE)[number], string | null>
export const missingOf = (p: Profile) => PROFILE.filter((key) => !p[key])

/** How far somebody took a sheet they were given, one thing after the other. */
export const REACH = ['link', 'entered', 'listened', 'demo', 'shared', 'wants'] as const
export function reachOf(events: { kind: string }[]): number {
  const did = (kind: string) => events.some((e) => e.kind === kind)
  if (did('wants') || did('answered')) return 5
  return did('shared') ? 4 : did('demo') ? 3 : did('listened') ? 2 : did('entered') ? 1 : 0
}

const compact = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '')

/** Opens the calendar with the meeting already written. */
export function calendarHref(title: string, at: string, minutes = 30, details = '') {
  const start = new Date(at)
  const end = new Date(start.getTime() + minutes * 60_000)
  const q = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${compact(start)}/${compact(end)}`, details })
  return `https://calendar.google.com/calendar/render?${q}`
}
