import { STOPPED_MS } from './stream'

// ponytail: stages carry no type in the database, so the ones outside the
// path to a sale are told by name; add a column if people rename them freely.
const ASIDE = /fr[ií]o|descartad|perdid|reactiv|no calific|\bcold\b|\blost\b|discard|unqualified/i

/** Parking and exit stages: a deal there isn't on its way to a sale. */
export const isAsideStage = (name: string) => ASIDE.test(name)
export const asideIds = (stages: { id: string; name: string }[]): ReadonlySet<string> => new Set(stages.filter((s) => isAsideStage(s.name)).map((s) => s.id))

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
  stages: { id: string; name: string; position: number }[],
  now: number,
): ReadonlySet<string> {
  const path = stages.filter((s) => !isAsideStage(s.name)).sort((a, b) => a.position - b.position)
  const going = new Set((path.length > 1 ? path.slice(0, -1) : path).map((s) => s.id))
  return new Set(deals.filter((d) => d.status === 'open' && going.has(d.stage_id) && now - lastTouch(d) >= STOPPED_MS).map((d) => d.id))
}

/**
 * The stages that lead to a sale, with how many deals reached each one.
 * Deals set aside came in, so they count in the first stage and no further.
 * `people`: the contacts behind that count, those still in the stage first; `ids`: the deals.
 */
export function pathFunnel<S extends { id: string; name: string }>(
  stages: S[],
  deals: { id?: string; stage_id: string; status?: string | null; value?: number | string | null; contact_id?: string | null }[],
) {
  const path = stages.filter((s) => !isAsideStage(s.name))
  const reached = deals
    .filter((d) => d.status !== 'lost')
    .map((d) => ({
      at: d.status === 'won' ? path.length : Math.max(0, path.findIndex((s) => s.id === d.stage_id)),
      value: Number(d.value || 0),
      contact: d.contact_id,
      id: d.id,
    }))
  return path.map((s, i) => {
    const here = reached.filter((d) => d.at >= i)
    const people = [...here].sort((a, b) => a.at - b.at).flatMap((d) => d.contact ?? [])
    return { id: s.id, name: s.name, count: here.length, value: here.reduce((sum, d) => sum + d.value, 0), people: [...new Set(people)], ids: here.flatMap((d) => d.id ?? []) }
  })
}
