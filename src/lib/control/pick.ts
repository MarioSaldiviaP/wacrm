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

const CALL = /^(?:ll[aá]ma(?:r|le|l[oa])?|call|phone|liga(?:r)?|ligue)\s+(?:(?:a|al|la|las|el|los|para|o|os|as|to|the)\s+)*/i
const SHOW = /^(?:abre|abrir|abra|muestra(?:me)?|mu[eé]stra(?:me)?|mostrar|mostre|ver|ve|ir|vamos|busca(?:r)?|busque|encuentra|open|show(?: me)?|go|find|look for)\s+(?:(?:a|al|la|las|el|los|to|the|o|os|as|para)\s+)*/i

/** An order in plain words: whether it asks to call somebody, and what is left once the verb is gone. */
export function orderOf(text: string): { call: boolean; what: string } {
  const said = text.trim().replace(/[.!?¿¡]+$/, '')
  const call = said.replace(CALL, '')
  if (call !== said && call) return { call: true, what: call }
  return { call: false, what: said.replace(SHOW, '') || said }
}
