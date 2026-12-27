import { arrivals, asideIds, customerIds, isAsideStage, reachOf, type Move, type Phase } from '@/lib/pipeline-path'
import type { Origin } from './origin'

// The whole business as one funnel: the conversation first, then the
// stages of the pipeline. It counts people, each one once per step.

export interface FunnelMessage {
  contactId: string
  conversationId: string
  name: string
  fromClient: boolean
  at: string
  /** The last thing said in the chat, to read without opening it. */
  last?: string
}
export interface FunnelDeal {
  contactId: string | null
  stageId: string
  won: boolean
  /** They said no. */
  lost?: boolean
  /** When it last changed. */
  at?: string
  /** Its changes of stage, the oldest first. */
  moves?: Move[]
}
export interface FunnelPerson {
  id: string
  name: string
  href: string
  last?: string
  /** When something last happened with them. */
  at?: string
  /** What brought them in. */
  origin?: Origin
  /** They have a deal on its way: whoever only talks has nothing to stop. */
  deal?: boolean
  /** When they got to each step, by its key. */
  went?: Record<string, string>
}
export interface FunnelStep {
  key: string
  /** The stage's own name; without a pipeline, the conversation has none. */
  name?: string
  /** Whoever is here already bought. */
  customers?: boolean
  count: number
  /** Who got this far and no further, newest first… */
  here: FunnelPerson[]
  /** …and who left the path from here: set aside, or said no. */
  out: FunnelPerson[]
  /** Contact ids of everybody counted in this step, newest first. */
  reached: string[]
}

/** Where a step leads: its people, or the customers' own page. */
export const stepHref = (step: Pick<FunnelStep, 'key' | 'customers'>, range: number) =>
  step.customers ? '/customers' : `/dashboard/people?step=${step.key}&range=${range}`

/**
 * `stages`: the pipeline's, in order. Its first one is where everybody enters: here, the conversation.
 * `buyers`: who buys already, pipeline or not. When they write they are where customers are, unless something new of theirs is on its way.
 */
export function clientFunnel(
  messages: FunnelMessage[],
  deals: FunnelDeal[],
  stages: { id: string; name: string; phase?: Phase | null }[],
  buyers: ReadonlySet<string> = new Set(),
): FunnelStep[] {
  const path = stages.filter((s) => !isAsideStage(s))
  const aside = asideIds(stages)
  const customers = customerIds(path)
  // To be on a list, or to talk, is the conversation itself, whatever they call it.
  const talks = (s: (typeof path)[number], i: number) => i === 0 || s.phase === 'listed' || s.phase === 'talking'
  const steps: Pick<FunnelStep, 'key' | 'name' | 'customers'>[] = [
    { key: 'talking', name: path.filter(talks).at(-1)?.name },
    ...path.filter((s, i) => !talks(s, i)).map((s) => ({ key: s.id, name: s.name, customers: customers.has(s.id) })),
  ]

  const people = new Map<string, { person: FunnelPerson; step: number; last: string }>()
  for (const m of [...messages].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const p = people.get(m.contactId)
    if (p) p.last = m.at
    // Nobody is in the funnel until they write.
    else if (m.fromClient) people.set(m.contactId, { person: { id: m.contactId, name: m.name, href: `/inbox?c=${m.conversationId}`, last: m.last }, step: 0, last: m.at })
  }

  const parked = new Set<string>()
  const going = new Set(deals.filter((d) => !d.lost).map((d) => d.contactId))
  for (const d of deals) {
    const p = d.contactId ? people.get(d.contactId) : undefined
    if (!p) continue
    if (d.at && Date.parse(d.at) > Date.parse(p.last)) p.last = d.at
    if (d.lost) {
      // Unless another deal of theirs still is, they are not on the way. Whoever buys lost that sale, not the customer.
      if (!going.has(d.contactId) && !buyers.has(p.person.id)) parked.add(p.person.id)
      continue
    }
    if (!d.won) {
      if (aside.has(d.stageId)) parked.add(p.person.id)
      else p.person.deal = true
    }
    const got = path[reachOf(path, { stage_id: d.stageId, status: d.won ? 'won' : 'open' })]
    const step = Math.max(0, steps.findIndex((s) => s.key === got?.id))
    if (step < p.step) continue
    p.step = step
    if (d.moves?.length) p.person.went = Object.fromEntries([...arrivals(path, d.moves)].map(([i, m]) => [steps.find((s) => s.key === path[i].id)?.key ?? 'talking', m.at]))
  }
  const home = steps.findLastIndex((s) => s.customers)
  for (const p of people.values()) if (home > 0 && buyers.has(p.person.id) && !p.person.deal && !parked.has(p.person.id)) p.step = home

  const all = [...people.values()].sort((a, b) => Date.parse(b.last) - Date.parse(a.last))
  const stay = (i: number, left: boolean) => all.filter((p) => p.step === i && parked.has(p.person.id) === left).map((p) => ({ ...p.person, at: p.last }))
  return steps.map((s, i) => ({
    ...s,
    count: all.filter((p) => p.step >= i).length,
    reached: all.filter((p) => p.step >= i).map((p) => p.person.id),
    here: stay(i, false),
    out: stay(i, true),
  }))
}

/** The step where most people stop, or null when nobody does. The last step is the goal, not a leak. */
export function biggestLeak(steps: { count: number }[]): { step: number; lost: number } | null {
  let worst: { step: number; lost: number } | null = null
  for (let step = 0; step < steps.length - 1; step++) {
    const lost = steps[step].count - steps[step + 1].count
    if (lost > (worst?.lost ?? 0)) worst = { step, lost }
  }
  return worst
}
