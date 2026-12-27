import { STOPPED_MS } from './stream'

/** The steps every sale takes, in order, whatever each account calls them (migration 092). */
export const PATH_PHASES = ['listed', 'talking', 'qualified', 'booked', 'quoted', 'bought', 'returning'] as const
/** Out of the path: for now, and for good. */
export const EXIT_PHASES = ['paused', 'lost'] as const
export const PHASES = [...PATH_PHASES, ...EXIT_PHASES] as const
export type Phase = (typeof PHASES)[number]
export const isPhase = (value: unknown): value is Phase => PHASES.includes(value as Phase)

/** A stage as far as its meaning goes. Without one it is on the path, and nobody has said what it is. */
type Meant = { phase?: Phase | null }

/** Parking and exit stages: a deal there isn't on its way to a sale. */
export const isAsideStage = ({ phase }: Meant) => phase === 'paused' || phase === 'lost'
export const asideIds = (stages: ({ id: string } & Meant)[]): ReadonlySet<string> => new Set(stages.filter(isAsideStage).map((s) => s.id))

/** Where people are customers already. When nobody said where they buy, nor what the last stage is, it is that one. */
export function customerIds(path: ({ id: string } & Meant)[]): ReadonlySet<string> {
  const bought = path.filter((s) => s.phase === 'bought' || s.phase === 'returning')
  const end = path.length > 1 ? path.slice(-1).filter((s) => !s.phase) : []
  return new Set((bought.length ? bought : end).map((s) => s.id))
}

/** How far along the path a deal got, -1 for nowhere. Whoever closed one as won bought, wherever it was left. */
export function reachOf(path: ({ id: string } & Meant)[], deal: { stage_id: string | null; status?: string | null }) {
  const here = path.findIndex((s) => s.id === deal.stage_id)
  if (deal.status !== 'won') return here
  const customers = customerIds(path)
  const sold = path.findIndex((s) => customers.has(s.id))
  // A path that ends before the sale was walked whole.
  return sold < 0 ? path.length - 1 : Math.max(here, sold)
}

/** The stage to show a deal in: whoever bought is with the customers, wherever their card was left. One set aside stays there. */
export function shownIn(stages: ({ id: string } & Meant)[], deal: { stage_id: string; status?: string | null }): string {
  const path = stages.filter((s) => !isAsideStage(s))
  return path.some((s) => s.id === deal.stage_id) ? path[reachOf(path, deal)].id : deal.stage_id
}

/** What taking a deal to a stage changes. Bringing back whoever had bought says there was no sale after all. */
export const taking = (stages: ({ id: string } & Meant)[], deal: { status?: string | null }, stage_id: string) =>
  deal.status === 'won' && shownIn(stages, { stage_id, status: 'won' }) !== stage_id ? { stage_id, status: 'open' as const } : { stage_id }

/** A change of stage, as the database notes it. */
export interface Move {
  at: string
  to_stage_id: string | null
  to_phase: Phase | null
  /** Who did it. Nobody: the system. */
  moved_by?: string | null
  /** What was understood of them then. */
  why?: string | null
}

const placeOf = (path: ({ id: string } & Meant)[], m: Move) =>
  isAsideStage({ phase: m.to_phase }) ? -1 : reachOf(path, { stage_id: m.to_stage_id, status: m.to_phase === 'bought' ? 'won' : 'open' })

/** The moves that changed somebody's place, each with it. A card dragged to where its sale already was isn't getting there again. */
const steps = (path: ({ id: string } & Meant)[], moves: Move[]) =>
  moves.map((m) => [placeOf(path, m), m] as const).filter(([place], k, all) => place !== all[k - 1]?.[0])

/** The move that took a deal to each place of the path, by place: the last one, when there were several. `moves`: the oldest first. */
export const arrivals = (path: ({ id: string } & Meant)[], moves: Move[]): ReadonlyMap<number, Move> =>
  new Map(steps(path, moves).filter(([place]) => place >= 0))

/** The days people take to leave each stage, those in the middle. Null where nobody has left yet. */
export function daysIn(path: ({ id: string } & Meant)[], histories: Move[][]): (number | null)[] {
  const stays: number[][] = path.map(() => [])
  for (const moves of histories) {
    const all = steps(path, moves)
    for (const [k, [place, m]] of all.slice(0, -1).entries()) stays[place]?.push(Date.parse(all[k + 1][1].at) - Date.parse(m.at))
  }
  return stays.map((all) => (all.length ? all.sort((a, b) => a - b)[all.length >> 1] / 86_400_000 : null))
}

/** Where a deal is: closing it says more than the column it was left in. The database says the same in `deal_phase`. */
export const dealPhase = (status: string | null | undefined, stage: Meant | undefined): Phase | null =>
  status === 'lost' ? 'lost' : status === 'won' && stage?.phase !== 'returning' ? 'bought' : (stage?.phase ?? null)

/** What an ad is judged by, in Meta's words. */
export type News = 'QualifiedLead' | 'Purchase'

/** What a move means to the ad that brought them, while the deal is still that far along. Whoever buys at once qualified too. */
export function newsOf(move: { from_phase: Phase | null; to_phase: Phase | null; now: Phase | null }): News[] {
  const [from, to, now] = [move.from_phase, move.to_phase, move.now].map((p) => (PATH_PHASES as readonly (Phase | null)[]).indexOf(p))
  const passes = (phase: 'qualified' | 'bought') => {
    const line = PATH_PHASES.indexOf(phase)
    return from < line && to >= line && now >= line
  }
  // Coming back is not buying again.
  if (move.to_phase === 'returning') return []
  return [...(passes('qualified') ? ['QualifiedLead' as const] : []), ...(passes('bought') ? ['Purchase' as const] : [])]
}

/** The last time somebody did something about a deal: change it, or talk to the person. */
export function lastTouch(d: {
  created_at: string
  updated_at?: string | null
  contact?: { conversations?: { last_message_at: string | null }[]; voice_calls?: { started_at: string }[] } | null
}) {
  const talks = [...(d.contact?.conversations ?? []).map((c) => c.last_message_at), ...(d.contact?.voice_calls ?? []).map((c) => c.started_at)]
  return Math.max(...[d.updated_at ?? d.created_at, ...talks].map((at) => (at ? Date.parse(at) : 0)))
}

/** The deals nobody takes forward: open, on the path, not customers yet, and untouched for a week. */
export function stoppedIds(
  deals: (Parameters<typeof lastTouch>[0] & { id: string; stage_id: string; status?: string | null })[],
  stages: ({ id: string; position: number } & Meant)[],
  now: number,
): ReadonlySet<string> {
  const path = stages.filter((s) => !isAsideStage(s)).sort((a, b) => a.position - b.position)
  const customers = customerIds(path)
  const going = new Set(path.flatMap((s) => (customers.has(s.id) ? [] : s.id)))
  return new Set(deals.filter((d) => d.status === 'open' && going.has(d.stage_id) && now - lastTouch(d) >= STOPPED_MS).map((d) => d.id))
}

/**
 * The stages that lead to a sale, with how many deals reached each one.
 * Deals set aside, and those who said no, came in: they count in the first stage and no further, without what they were worth.
 * `people`: the contacts behind that count, those still in the stage first; `ids`: the deals.
 */
export function pathFunnel<S extends { id: string; name: string } & Meant>(
  stages: S[],
  deals: { id?: string; stage_id: string; status?: string | null; value?: number | string | null; contact_id?: string | null }[],
) {
  const path = stages.filter((s) => !isAsideStage(s))
  const customers = customerIds(path)
  const reached = deals
    .map((d) => ({
      at: d.status === 'lost' ? 0 : Math.max(0, reachOf(path, d)),
      value: d.status === 'lost' ? 0 : Number(d.value || 0),
      contact: d.contact_id,
      id: d.id,
    }))
  return path.map((s, i) => {
    const here = reached.filter((d) => d.at >= i)
    const people = [...here].sort((a, b) => a.at - b.at).flatMap((d) => d.contact ?? [])
    return { id: s.id, name: s.name, customers: customers.has(s.id), count: here.length, value: here.reduce((sum, d) => sum + d.value, 0), people: [...new Set(people)], ids: here.flatMap((d) => d.id ?? []) }
  })
}
