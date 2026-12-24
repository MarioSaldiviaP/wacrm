import { isAsideStage } from '@/lib/pipeline-path'
import type { Origin } from './origin'

// The whole business as one funnel: the conversation first, then the
// stages of the pipeline. It counts people, each one once per step.

export const TALK_STEPS = ['wrote', 'answered', 'talking'] as const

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
}
export interface FunnelPerson {
  id: string
  name: string
  href: string
  last?: string
  /** When something last happened in their chat. */
  at?: string
  /** What brought them in. */
  origin?: Origin
}
export interface FunnelStep {
  key: string
  /** The stage's own name; the conversation steps have none. */
  name?: string
  count: number
  /** Who got this far and no further, newest first. People set aside are left out. */
  here: FunnelPerson[]
  /** Contact ids of everybody counted in this step, newest first. */
  reached: string[]
}

/** The last stage of the pipeline is where people are customers; the conversation steps never are. */
export const isCustomerStep = (steps: { name?: string }[], i: number) => i === steps.length - 1 && !!steps[i].name

/** Where a step leads: its people, or the customers' own page. */
export const stepHref = (steps: { key: string; name?: string }[], i: number, range: number) =>
  isCustomerStep(steps, i) ? '/customers' : `/dashboard/people?step=${steps[i].key}&range=${range}`

/** `stages`: the pipeline's, in order. Its first one is where everybody enters, so it isn't a step. */
export function clientFunnel(
  messages: FunnelMessage[],
  deals: FunnelDeal[],
  stages: { id: string; name: string }[],
): FunnelStep[] {
  const path = stages.filter((s) => !isAsideStage(s.name))
  const aside = new Set(stages.filter((s) => isAsideStage(s.name)).map((s) => s.id))
  const steps = [...TALK_STEPS.map((key) => ({ key, name: undefined as string | undefined })), ...path.slice(1).map((s) => ({ key: s.id, name: s.name }))]

  const people = new Map<string, { person: FunnelPerson; step: number; last: string }>()
  for (const m of [...messages].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const p = people.get(m.contactId)
    if (!p) {
      // Nobody is in the funnel until they write.
      if (m.fromClient) {
        people.set(m.contactId, { person: { id: m.contactId, name: m.name, href: `/inbox?c=${m.conversationId}`, last: m.last }, step: 0, last: m.at })
      }
      continue
    }
    p.last = m.at
    if (!m.fromClient) p.step = Math.max(p.step, 1)
    else if (p.step === 1) p.step = 2
  }

  const parked = new Set<string>()
  const going = new Set(deals.filter((d) => !d.lost).map((d) => d.contactId))
  for (const d of deals) {
    const p = d.contactId ? people.get(d.contactId) : undefined
    if (!p) continue
    if (d.lost) {
      // Unless another deal of theirs still is, they are not on the way.
      if (!going.has(d.contactId)) parked.add(p.person.id)
      continue
    }
    if (aside.has(d.stageId) && !d.won) parked.add(p.person.id)
    const at = d.won ? path.length - 1 : path.findIndex((s) => s.id === d.stageId)
    if (at > 0) p.step = Math.max(p.step, TALK_STEPS.length - 1 + at)
  }

  const all = [...people.values()].sort((a, b) => Date.parse(b.last) - Date.parse(a.last))
  return steps.map((s, i) => ({
    ...s,
    count: all.filter((p) => p.step >= i).length,
    reached: all.filter((p) => p.step >= i).map((p) => p.person.id),
    here: all.filter((p) => p.step === i && !parked.has(p.person.id)).map((p) => ({ ...p.person, at: p.last })),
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
