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

const OF = /^(?:(?:el|la|los|las|the|o|a)\s+)?(?:chat|conversaci[oó]n|whatsapp|ficha|datos|perfil|file|conversa)\s+(?:de|del|con|com|do|da|of|with)\s+/i
const OPEN = /^(?:abre|abrir|abra|open)\s/i

/** An order in plain words: whether it asks to call or to open somebody, and what is left once the verb is gone. */
export function orderOf(text: string): { call: boolean; open: boolean; what: string } {
  const said = text.trim().replace(/[.!?¿¡]+$/, '')
  const call = said.replace(CALL, '')
  if (call !== said && call) return { call: true, open: false, what: call }
  const what = said.replace(SHOW, '') || said
  // «El chat de Ana», «la ficha de Ana»: it is Ana they want in front.
  const of = what.replace(OF, '')
  return { call: false, open: OPEN.test(said) || of !== what, what: of || what }
}

/** The words the pages use for what is in them, and where it is. Without a slash, it is for the bar to tell. */
const PLACES: [RegExp, string][] = [
  [/\b(espera\w*|sin respon|waiting)/, 'waiting'],
  [/\b(en juego|como va el pipeline|how is the pipeline|cuanto (hay|tengo|vendi))/, 'play'],
  [/\b(cuant[oa]s (clientes|personas)|how many (clients|customers))/, 'portfolio'],
  // Whether something is on is said where it is turned on.
  [/\b(activ[oa]s?|activad|prendid|encendid|apagad)/, '/automations'],
  [/\b(detenid|parad[oa]s?\b|stopped|stuck)/, 'stopped'],
  [/\b(por recuperar|recuperar|win back)/, '/customers'],
  [/\b(fuera del camino|fora do caminho|no compraron|off the path)/, '/pipelines?stage=out'],
  [/\b(pedidos?|orders?)\b/, '/service?kind=order'],
  [/\b(visitas?|visits?)\b/, '/service?kind=visit'],
  [/\b(reclamos?|reclamac|claims?)\b/, '/service?kind=claim'],
  [/\b(entregas?|despachos?|deliver)/, '/service?kind=delivery'],
  [/\b(hoy|hoje|today|pendientes?)\b/, '/service?kind=late'],
  [/\b(reporte|informe|relatorio|report)\b/, '/pipelines?view=report'],
]
/** Where what was asked for is, when it is one of those. A sentence that asks for more than that is not. */
export function placeOf(what: string): string | null {
  const said = plain(what)
  return said.split(' ').length > 5 ? null : (PLACES.find(([words]) => words.test(said))?.[1] ?? null)
}

/** How many letters apart two words are. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** Whoever an order names, in any of its words and with a letter or two wrong. The nearest ones only. */
export function named<T extends { name: string | null }>(text: string, people: T[]): T[] {
  const words = plain(text).split(' ').filter((w) => w.length >= 4)
  let best = Infinity
  let near: T[] = []
  for (const p of people) {
    for (const part of plain(p.name ?? '').split(' ')) {
      if (part.length < 4) continue
      for (const w of words) {
        const far = apart(w, part)
        // Short names need to be right: one letter there is already somebody else.
        if (far > (part.length < 5 ? 0 : part.length < 8 ? 1 : 2) || far > best) continue
        if (far < best) near = []
        best = far
        if (!near.includes(p)) near.push(p)
      }
    }
  }
  return near
}
