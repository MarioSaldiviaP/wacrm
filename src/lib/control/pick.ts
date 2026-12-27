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
  [/\b(escribi\w+|escriben|escreveram|wrote)\b/, 'wrote'],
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

// A question half understood is answered wrong and with confidence. So every
// word of it has to be one of these, or it is told that it isn't known.
const COMMON = new Set(
  ('que k qe como quien quienes cual cuales cuanto cuanta cuantos cuantas q de del la el los las un una unos en a al y o me mi mis tu tus se es esta estan este hay tengo tenemos tiene tienen son fue han ha he por para pa con lo le les ahora total llevo llevamos va van todo todos nos ya aqui si favor dime cuentame ' +
  'what which how who many much is are the of in my i we do does have has there for to and now total ' +
  'quantos quantas quanto quanta quem o os as um uma do da dos das em meu meus tenho temos tem sao e ha para com no na').split(' '),
)
const TIMES = 'hoy|ayer|semana|mes|ano|pasad[oa]|today|yesterday|week|month|year|last|this|hoje|ontem'
const PEOPLE = 'clientes?|personas?|gente|negocios?|clients?|customers?|people|deals?|pessoas'
const KNOWS: Record<string, string> = {
  waiting: `esper\\w*|respuesta|resposta|responder|sin|nadie|waiting|answer|${PEOPLE}`,
  play: `juego|jogo|play|pipeline|plata|valor|abiertos?|${PEOPLE}`,
  sold: `vend\\w*|venta\\w*|sold|sales|sell|${TIMES}`,
  lost: `perd\\w*|lost|${PEOPLE}|${TIMES}`,
  why: `no|not|compr\\w*|motivos?|razon|razones|dejaron|pierd\\w*|perd\\w*|buy|lost|why|ventas?|${PEOPLE}`,
  top: `compran?|mas|mejor|mejores|buys?|most|mes|${PEOPLE}`,
  monthly: `compran?|compra|mensual|venta|mes|cartera|${PEOPLE}`,
  first: 'hago|hacer|primero|hoy|parto|empiezo|donde|should|first|today|faco|primeiro|hoje',
  sources: `donde|lleg\\w*|vien\\w*|sale\\w*|fuentes|where|come|from|onde|vem|${PEOPLE}`,
  calls: `no|contest\\w*|llamadas?|hechas?|hicimos|hiciste|hicieron|hubo|hecho|calls?|${PEOPLE}`,
  portfolio: `activos?|${PEOPLE}`,
  wrote: `escri\\w*|wrote|mensajes?|hoy|semana|mes|today|week|month|hoje|${PEOPLE}`,
  stopped: `deten\\w*|parad\\w*|stopped|stuck|${PEOPLE}`,
  visits: 'visitas?|activ\\w*|automatic\\w*|prendid\\w*|encendid\\w*|apagad\\w*',
  sequences: 'automatizacion\\w*|secuencia\\w*|activ\\w*|prendid\\w*|encendid\\w*|apagad\\w*',
  canCall: 'puedes|podrias|sabes|llamar|can|you|call',
  '/customers?view=lapsed': `recuperar|plata|win|back|${PEOPLE}`,
  '/service?kind=order': 'pedidos?|orders?|pendientes?|abiertos?|hoy|manana|today|tomorrow|hoje|amanha',
  '/service?kind=visit': 'visitas?|visits?|pendientes?|agendadas?|hoy|manana|today|tomorrow|hoje|amanha',
  '/service?kind=claim': 'reclamos?|claims?|pendientes?|abiertos?|hoy|manana|today|tomorrow|hoje|amanha',
  '/service?kind=delivery': 'entregas?|despachos?|deliver\\w*|pendientes?|hoy|manana|today|tomorrow|hoje|amanha',
  '/service?kind=late': 'hoy|manana|pendientes?|tareas?|hacer|hago|today|tomorrow|hoje|amanha',
}
const all = (text: string, known: RegExp, but: (word: string) => boolean = () => false) =>
  // «Kiere», «kien»: written as it sounds.
  plain(text).split(' ').every((w) => [w, w.replace(/k(?=[ei])/g, 'qu').replace(/k/g, 'c')].some((s) => COMMON.has(s) || known.test(s)) || but(w))
/** Whether a question is wholly about what that place answers. */
export const understood = (text: string, place: string) => !(place in KNOWS) || all(text, new RegExp(`^(?:${KNOWS[place]})$`))
/** Whether somebody's file answers what is asked of them: how they are and what comes next, not a figure or a day. */
export function inTheirFile(text: string, name: string) {
  const parts = plain(name).split(' ')
  return !/\b(cuant[oa]s?|how (much|many)|quant[oa]s?)\b/.test(plain(text)) &&
    all(text, /^(espera|esperando|pasa|paso|pasando|sigue|etapa|quiere|necesita|pendiente|proximo|falta|faltan|anda|hago|hacer|hacemos|waiting|next|want|wants|need|needs|stage|going|on)$/, (w) => parts.some((p) => p.length > 1 && apart(w, p) <= (p.length < 5 ? 0 : p.length < 8 ? 1 : 2)))
}
/** The day something is asked for, when it is one of these. */
export const dayIn = (text: string) => (/\b(manana|tomorrow|amanha)\b/.test(plain(text)) ? 'tomorrow' : /\b(hoy|today|hoje)\b/.test(plain(text)) ? 'today' : null)

/** Whose customers are asked for: the name after «clientes de». */
export const sellerIn = (text: string, sellers: string[]) => {
  const said = /\b(?:clientes|cartera|customers|carteira) (?:de|del|of|do|da) (.+)$/.exec(plain(text))?.[1]
  return said ? (sellers.find((s) => plain(s).split(' ').includes(said.split(' ')[0])) ?? null) : null
}

const CLOSE: [string[], 'call' | 'chat' | 'file'][] = [
  [['llama', 'llamar', 'llamale', 'llamame', 'call', 'ligar', 'ligue'], 'call'],
  [['chat', 'conversacion', 'whatsapp', 'wasap', 'wsp', 'conversa', 'hablar', 'talk'], 'chat'],
  [['ficha', 'datos', 'perfil', 'abre', 'abrir', 'muestra', 'mostrar', 'muestrame', 'ver', 'busca', 'buscar', 'open', 'show'], 'file'],
]
/** With somebody named already, what is wanted of them, even with the verb misspelled: the nearest one, and their chat before their file. */
export const leansTo = (text: string) => {
  let best = Infinity
  let lean: 'call' | 'chat' | 'file' | null = null
  for (const w of plain(text).split(' ')) {
    for (const [like, what] of CLOSE) {
      for (const l of like) {
        const far = apart(w, l)
        if (far > (w.length < 4 ? 0 : w.length < 6 ? 1 : 2)) continue
        // Asked by its name, it is the chat, however well the verb is written.
        const rank = far + (what === 'chat' ? -3 : 0)
        if (rank < best) [best, lean] = [rank, what]
      }
    }
  }
  return lean
}
/** Who it seems to be about, before looking: what follows «a», «de» or «con». */
export const aboutWhom = (text: string) => /\s(?:a|al|de|con|to|with)\s+(?:(?:la|el)\s+)?(\S.*)$/i.exec(text)?.[1] ?? null

/** The period a figure is asked for: this month unless another is said. */
export function periodOf(text: string, now = new Date()): { when: 'today' | 'yesterday' | 'week' | 'lastWeek' | 'before' | 'year' | 'month'; from: Date; to: Date } {
  const said = plain(text)
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()]
  if (/\b(ayer|yesterday|ontem)\b/.test(said)) return { when: 'yesterday', from: new Date(y, m, d - 1), to: new Date(y, m, d) }
  if (/\b(hoy|today|hoje)\b/.test(said)) return { when: 'today', from: new Date(y, m, d), to: now }
  const monday = d - ((now.getDay() + 6) % 7)
  if (/\b(semana pasada|last week)\b/.test(said)) return { when: 'lastWeek', from: new Date(y, m, monday - 7), to: new Date(y, m, monday) }
  if (/\b(semana|week)\b/.test(said)) return { when: 'week', from: new Date(y, m, monday), to: now }
  if (/\b(mes pasado|last month)\b/.test(said)) return { when: 'before', from: new Date(y, m - 1, 1), to: new Date(y, m, 1) }
  if (/\b(ano|year)\b/.test(said)) return { when: 'year', from: new Date(y, 0, 1), to: now }
  return { when: 'month', from: new Date(y, m, 1), to: now }
}

/** Whether it is asked rather than ordered. */
export const asks = (text: string) => /\?\s*$/.test(text) || /^((en|de|por|a) )?(que|como|quien|cuant[oa]s?|[ck]u?ando|d?o?nde|dond|cual|q|k|ke|qe|kien|komo|what|how|who|when|where|quem|quanto|quando|onde)\b/.test(plain(text))

/** Whether it asks where something of somebody stands, not for a figure or a day of it. */
export const whereabouts = (text: string) => /^(en que |como |que hay |qu?e? (?=(le |les )?deb)|what (?=do (i|we) owe))?([ck]u?ando|(le |les )?deb(o|emos)|do (i|we) owe|when|quando|d?o?nde|dond|esta|va|estado|tiene|where|onde|status)\b/.test(plain(text)) && !/\b(cuant[oa]s?|quant[oa]s?|how (much|many))\b/.test(plain(text))
