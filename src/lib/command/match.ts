// What the search-and-go menu (command-menu.tsx) decides without a screen.

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Every word of the query is somewhere in the text; accents and case don't count. */
export function matches(query: string, text: string): boolean {
  const hay = fold(text)
  return fold(query).split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
}

/** Alt+1…9 and then 0: the place in the menu, counted from zero. */
export function digitIndex(code: string): number | null {
  const m = /^Digit(\d)$/.exec(code)
  if (!m) return null
  return m[1] === '0' ? 9 : Number(m[1]) - 1
}

/** The query as an `ilike` term that can't break out of a PostgREST `or(...)`. */
export function likeTerm(query: string): string {
  return `%${query.replace(/[\\%_,()"*]/g, ' ').trim().replace(/\s+/g, ' ')}%`
}
