const plain = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * Which of the options on screen the person typed: its number, or words
 * that fit only one of them. Null when it could be several, or none.
 */
export function pickOption(typed: string, labels: string[]): number | null {
  const said = plain(typed)
  if (!said) return null
  if (/^\d+$/.test(said)) return Number(said) >= 1 && Number(said) <= labels.length ? Number(said) - 1 : null
  const exact = labels.findIndex((l) => plain(l) === said)
  if (exact >= 0) return exact
  if (said.length < 3) return null
  const hits = labels.flatMap((l, i) => (` ${plain(l)}`.includes(` ${said}`) ? [i] : []))
  return hits.length === 1 ? hits[0] : null
}
