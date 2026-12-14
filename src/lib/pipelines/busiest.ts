/**
 * Which pipeline the Pipelines page opens on: the one with the most
 * open deals, so an account whose deals live in a second pipeline (the
 * sales agent's, next to the starter one) does not land on an empty
 * board. Ties and empty accounts keep the first pipeline.
 */
export function busiestPipelineId(
  pipelines: readonly { id: string }[],
  openDeals: readonly { pipeline_id?: string | null }[],
): string | null {
  if (pipelines.length === 0) return null
  const counts = new Map<string, number>()
  for (const d of openDeals) {
    if (d.pipeline_id) counts.set(d.pipeline_id, (counts.get(d.pipeline_id) ?? 0) + 1)
  }
  let best = pipelines[0].id
  let bestCount = counts.get(best) ?? 0
  for (const p of pipelines) {
    const n = counts.get(p.id) ?? 0
    if (n > bestCount) {
      best = p.id
      bestCount = n
    }
  }
  return best
}
