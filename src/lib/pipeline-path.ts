// ponytail: stages carry no type in the database, so the ones outside the
// path to a sale are told by name; add a column if people rename them freely.
const ASIDE = /fr[ií]o|descartad|perdid|reactiv|no calific|\bcold\b|\blost\b|discard|unqualified/i

/** Parking and exit stages: a deal there isn't on its way to a sale. */
export const isAsideStage = (name: string) => ASIDE.test(name)

/**
 * The stages that lead to a sale, with how many deals reached each one.
 * Deals set aside came in, so they count in the first stage and no further.
 */
export function pathFunnel<S extends { id: string; name: string }>(
  stages: S[],
  deals: { stage_id: string; status?: string | null; value?: number | string | null }[],
) {
  const path = stages.filter((s) => !isAsideStage(s.name))
  const reached = deals
    .filter((d) => d.status !== 'lost')
    .map((d) => ({
      at: d.status === 'won' ? path.length : Math.max(0, path.findIndex((s) => s.id === d.stage_id)),
      value: Number(d.value || 0),
    }))
  return path.map((s, i) => {
    const here = reached.filter((d) => d.at >= i)
    return { id: s.id, name: s.name, count: here.length, value: here.reduce((sum, d) => sum + d.value, 0) }
  })
}
