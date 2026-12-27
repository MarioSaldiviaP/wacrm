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

const CALL = /^(?:(?:ll|y)[aá]ma(?:r|le|l[oa])?|call|phone|liga(?:r)?|ligue)\s+(?:(?:a|al|la|las|el|los|para|o|os|as|to|the)\s+)*/i
const SHOW = /^(?:abre|abr[ií]|abrir|abra|muestra(?:me)?|mu[eé]stra(?:me)?|mostrar|mostre|ver|ve|ir|vamos|busca(?:r)?|busque|encuentra|open|show(?: me)?|go|find|look for)\s+(?:(?:a|al|la|las|el|los|to|the|o|os|as|para)\s+)*/i

const OF = /^(?:(?:el|la|los|las|the|o|a)\s+)?(?:chat|conversaci[oó]n|whatsapp|wsp|wasap|guasap|chta|caht|ficha|datos|perfil|file|conversa)\s+(?:(?:de|del|con|com|do|da|of|with)\s+)?/i
const CHAT = /^(?:(?:el|la|los|las|the|o|a)\s+)?(?:chat|conversa|whatsapp|wsp|wasap|guasap|chta|caht)/i
const OPEN = /^(?:abre|abr[ií]|abrir|abra|open)\s/i

/** An order in plain words: whether it asks to call or to open somebody, and what is left once the verb is gone. */
export function orderOf(text: string): { call: boolean; open: boolean; /** It is their conversation that is asked for. */ chat?: true; what: string } {
  const said = text.trim().replace(/[.!?¿¡]+$/, '')
  const call = said.replace(CALL, '')
  if (call !== said && call) return { call: true, open: false, what: call }
  const what = said.replace(SHOW, '') || said
  // «El chat de Ana», «la ficha de Ana»: it is Ana they want in front.
  const of = what.replace(OF, '')
  return { call: false, open: OPEN.test(said) || of !== what, ...(of !== what && CHAT.test(what) && { chat: true as const }), what: of || what }
}

/** The words the pages use for what is in them, and where it is. Without a slash, it is for the bar to tell. */
const PLACES: [RegExp, string][] = [
  // From the most precise to the least: the first that fits is the one.
  [/\b(por recuperar|recuperar|win back)/, '/customers?view=lapsed'],
  [/\bvisitas?\b.*\b(activ|prendid|encendid|apagad)|\b(activ|prendid|encendid|apagad).*\bvisitas?\b/, 'visits'],
  [/\b(automatizacion|secuencia)\w*\b.*\b(activ|prendid|encendid|apagad)|\b(activ|prendid|encendid|apagad).*\b(automatizacion|secuencia)/, 'sequences'],
  [/\b(quien(es)? (me )?(esta(n)? )?espera\w*|esperan? respuesta|sin respon\w+|quem espera|who is waiting)/, 'waiting'],
  [/\b(en juego|em jogo|in play|como va el pipeline|how is the pipeline)/, 'play'],
  [/\b(por ?que|why)\b.*\b(compr|pierd|perd|buy|lost)|\bno compr(an|aron|a|o)\b|\bmotivos?\b/, 'why'],
  [/\bcompran? mas\b|\bmejor(es)? clientes?\b|\bbuys? (the )?most\b/, 'top'],
  [/\b(perdid[oa]s?|perdi|perdimos|lost)\b/, 'lost'],
  [/\b(compran? al mes|compra mensual|venta mensual)\b/, 'monthly'],
  [/\b(que hago|que hacer|por donde (parto|empiezo)|what (do|should) i do|o que faco)\b/, 'first'],
  [/\b(de donde (me )?(llega|viene|sale)\w*|fuentes|come from|de onde vem)/, 'sources'],
  [/\b(no contest\w+|cuantas llamadas|llamadas (hechas|hicimos|hiciste|se hicieron|hubo)|how many calls)\b/, 'calls'],
  [/\b(puedes|podrias|sabes|can you) (llamar|call)\b/, 'canCall'],
  [/\b(vendi|vendimos|vendido|ventas|vendas|sold|sales)\b/, 'sold'],
  [/^((mis|los|tus|my) )?(clientes|clients|customers)( activos)?$|\b(cuant[oa]s clientes|quantos clientes|how many (clients|customers))/, 'portfolio'],
  [/\b(detenid|parad[oa]s?\b|stopped|stuck)/, 'stopped'],
  [/\b(fuera del camino|fora do caminho|off the path)/, '/pipelines?stage=out'],
  [/\b(pedidos?|orders?)\b/, '/service?kind=order'],
  [/\b(visitas?|visits?)\b/, '/service?kind=visit'],
  [/\b(reclamos?|reclamac|claims?)\b/, '/service?kind=claim'],
  [/\b(entregas?|despachos?|deliver)/, '/service?kind=delivery'],
  [/\b(hoy|hoje|today|pendientes?)\b/, '/service?kind=late'],
  [/\b(reporte|informe|relatorio|report)\b/, '/pipelines?view=report'],
]
/** The ones typed on their own in a hurry, with a letter wrong or two swapped. */
const WORDS = ['pedidos', 'visitas', 'reclamos', 'entregas', 'despachos', 'reporte', 'detenidos', 'pendientes', 'ventas']
/** When something is asked for another moment, the words that say so. */
export const laterIn = (text: string) =>
  /\b(manana|pasado manana|mas tarde|(el |the )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)|proxima semana|a las \d+|tomorrow|later|next week|amanha|mais tarde)\b/.exec(plain(text))?.[0] ?? null
/** Where what was asked for is, when it is one of those. A sentence that asks for more than that is not. */
export function placeOf(what: string): string | null {
  const typed = plain(what)
  const sorted = (w: string) => [...w].sort().join('')
  const said = WORDS.find((w) => typed.length > 5 && (apart(typed, w) === 1 || sorted(typed) === sorted(w))) ?? typed
  // Asked, it can be longer: an order that long asks for more than to be shown.
  return said.split(' ').length > (asks(what) ? 8 : 5) ? null : (PLACES.find(([words]) => words.test(said))?.[1] ?? null)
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
export function named<T extends { name: string | null }>(text: string, people: T[], exact = false): T[] {
  const words = plain(text).split(' ').filter((w) => w.length >= 4)
  // Name and surname said together are one person: more words right first, then the nearest.
  let best = 0
  let near: T[] = []
  for (const p of people) {
    let score = 0
    for (const part of plain(p.name ?? '').split(' ')) {
      if (part.length < 4) continue
      let hit = 0
      for (const w of words) {
        const far = apart(w, part)
        // Short names need to be right: one letter there is already somebody else.
        if (far > (exact || part.length < 5 ? 0 : part.length < 8 ? 1 : 2)) continue
        hit = Math.max(hit, 10 - far)
      }
      score += hit
    }
    if (!score || score < best) continue
    if (score > best) near = []
    best = score
    near.push(p)
  }
  return near
}

/** A figure, a day or a debt of somebody: their file alone does not answer it. */
export const wantsMore = (text: string) => /\b(cuant[oa]s?|cuando|donde|debe|deuda|how (much|many)|when|where|owes?|quanto|quando|onde|deve)\b/.test(plain(text))
/** Whose customers are asked for: the name after «clientes de». */
export const sellerIn = (text: string, sellers: string[]) => {
  const said = /\b(?:clientes|cartera|customers|carteira) (?:de|del|of|do|da) (.+)$/.exec(plain(text))?.[1]
  return said ? (sellers.find((s) => plain(s).split(' ').includes(said.split(' ')[0])) ?? null) : null
}

const CLOSE: [string[], 'call' | 'chat' | 'file'][] = [
  [['llama', 'llamar', 'llamale', 'call', 'ligar', 'ligue'], 'call'],
  [['chat', 'conversacion', 'whatsapp', 'conversa'], 'chat'],
  [['ficha', 'datos', 'perfil', 'abre', 'abrir', 'muestra', 'mostrar', 'muestrame', 'ver', 'busca', 'buscar', 'open', 'show'], 'file'],
]
/** With somebody named already, what is wanted of them, even with the verb misspelled. */
export const leansTo = (text: string) => {
  const words = plain(text).split(' ')
  return CLOSE.find(([like]) => words.some((w) => like.some((l) => (w.length < 4 ? w === l : apart(w, l) <= 1))))?.[1] ?? null
}

/** The period a figure is asked for: this month unless another is said. */
export function periodOf(text: string, now = new Date()): { when: 'today' | 'yesterday' | 'week' | 'before' | 'year' | 'month'; from: Date; to: Date } {
  const said = plain(text)
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()]
  if (/\b(ayer|yesterday|ontem)\b/.test(said)) return { when: 'yesterday', from: new Date(y, m, d - 1), to: new Date(y, m, d) }
  if (/\b(hoy|today|hoje)\b/.test(said)) return { when: 'today', from: new Date(y, m, d), to: now }
  if (/\b(semana|week)\b/.test(said) && !/pasad|last/.test(said)) return { when: 'week', from: new Date(y, m, d - ((now.getDay() + 6) % 7)), to: now }
  if (/\b(mes pasado|last month)\b/.test(said)) return { when: 'before', from: new Date(y, m - 1, 1), to: new Date(y, m, 1) }
  if (/\b(ano|year)\b/.test(said)) return { when: 'year', from: new Date(y, 0, 1), to: now }
  return { when: 'month', from: new Date(y, m, 1), to: now }
}

/** Whether it is asked rather than ordered. */
export const asks = (text: string) => /\?\s*$/.test(text) || /^(en )?(que|como|quien|cuant[oa]s?|cuando|donde|cual|q|what|how|who|when|where|quem|quanto|quando|onde)\b/.test(plain(text))
