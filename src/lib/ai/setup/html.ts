// ============================================================
// Turn a fetched HTML page into what the setup sweep needs: readable
// text, the links worth following, and the contact details a business
// site scatters through its markup.
//
// Deliberately dependency-free. The output feeds a language model, not
// a browser, so "close to what a person reads on the page" is enough —
// and a hand-rolled pass over the markup has no parser to exploit with
// a hostile page.
// ============================================================

export interface PageLink {
  /** Absolute URL, without its #fragment. */
  url: string
  /** Visible link text, collapsed to one line. */
  text: string
}

/**
 * Contact details the page links to (`tel:`, `mailto:`, wa.me, social
 * profiles). Only links: a number that merely appears in the text —
 * possibly in text the visitor never sees — is left for the model to
 * read in context, not harvested by a pattern.
 */
export interface PageContacts {
  phones: string[]
  emails: string[]
  /** WhatsApp numbers found in wa.me / api.whatsapp.com links. */
  whatsapp: string[]
  /** Profile URLs on the networks a small business actually uses. */
  socials: string[]
}

export interface ExtractedPage {
  title: string
  description: string
  /** Readable text: one block per line, headings marked with `## `. */
  text: string
  links: PageLink[]
  contacts: PageContacts
  /** schema.org facts from JSON-LD, flattened to `key: value` lines. */
  structured: string[]
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  iexcl: '¡',
  iquest: '¿',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  uuml: 'ü',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  Uuml: 'Ü',
  atilde: 'ã',
  otilde: 'õ',
  ccedil: 'ç',
  agrave: 'à',
  egrave: 'è',
  acirc: 'â',
  ecirc: 'ê',
  ocirc: 'ô',
  Atilde: 'Ã',
  Otilde: 'Õ',
  Ccedil: 'Ç',
  ordm: 'º',
  ordf: 'ª',
  deg: '°',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
  euro: '€',
}

/** Decode the HTML entities that show up in real page text. */
export function decodeEntities(input: string): string {
  if (!input.includes('&')) return input
  return input.replace(RE_ENTITY, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return ' '
      // Control characters carry no meaning in page text.
      if (code < 32 && code !== 10 && code !== 9) return ' '
      try {
        return String.fromCodePoint(code)
      } catch {
        return ' '
      }
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

// Patterns used once per tag or per line live here, compiled once. A
// pattern written inline in a hot loop is a new object on every pass,
// and on a large page that cost was measured in seconds.
const RE_SPACES = /\s+/g
const RE_TAG_NAME = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/
const RE_LD_JSON = /ld\+json/i
const RE_ATTR_HIDDEN = /\shidden(\s|=|>|\/)/i
const RE_ARIA_HIDDEN = /\saria-hidden\s*=\s*["']?true/i
const RE_STYLE_HIDDEN = /display\s*:\s*none|visibility\s*:\s*hidden/i
const RE_TRAILING_CELLS = /(\s\|)+\s*$/
const RE_ENTITY = /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,10});/gi

function collapse(value: string): string {
  return value.replace(RE_SPACES, ' ').trim()
}

/** Longest tag we look inside for attributes; real tags are far shorter. */
const MAX_TAG_CHARS = 4000

/**
 * One compiled pattern per attribute name. Building the RegExp on each
 * call looks free but isn't: on a page with tens of thousands of tags
 * the engine ends up recompiling it over and over.
 */
const ATTR_PATTERNS = new Map<string, RegExp>()

function attr(tag: string, name: string): string {
  let re = ATTR_PATTERNS.get(name)
  if (!re) {
    re = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i')
    ATTR_PATTERNS.set(name, re)
  }
  const m = re.exec(tag.slice(0, MAX_TAG_CHARS))
  if (!m) return ''
  return decodeEntities(m[2] ?? m[3] ?? m[4] ?? '').trim()
}

// ------------------------------------------------------------
// One pass over the markup
//
// The page is somebody else's bytes. Stripping tags with regular
// expressions is quadratic on markup built to hurt (a megabyte of `<`
// with no `>`), so the document is walked once, left to right: every
// search starts where the last one ended, and the first search that
// finds nothing ends the walk.
// ------------------------------------------------------------

/** Elements whose content is never something a visitor reads. */
const RAW_TEXT_ELEMENTS = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'template',
  'iframe',
  'canvas',
  'object',
  'select',
  'textarea',
])

const BLOCK_ELEMENTS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav',
  'ul', 'ol', 'table', 'thead', 'tbody', 'tr', 'form', 'fieldset', 'figure',
  'figcaption', 'blockquote', 'address', 'details', 'summary', 'dl', 'dt', 'dd',
  'pre', 'hr', 'body', 'html',
])

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
])

/** True for an opening tag that hides its content from the visitor. */
function isHiddenTag(raw: string): boolean {
  const tag = raw.slice(0, MAX_TAG_CHARS)
  if (RE_ATTR_HIDDEN.test(tag)) return true
  if (RE_ARIA_HIDDEN.test(tag)) return true
  const style = attr(tag, 'style')
  return style !== '' && RE_STYLE_HIDDEN.test(style)
}

const INLINE_ELEMENTS = new Set([
  'b', 'strong', 'i', 'em', 'u', 's', 'small', 'sup', 'sub', 'mark', 'abbr',
  'cite', 'code', 'span', 'font', 'bdi', 'bdo', 'wbr', 'ins', 'del',
])

interface WalkHandlers {
  text: (value: string) => void
  /** `raw` is the whole tag, `<` to `>`. */
  tag: (name: string, closing: boolean, raw: string) => void
  /** Body of a `<script type="application/ld+json">`. */
  jsonLd: (body: string) => void
}

function isTagStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 47 || // /
    code === 33 || // !
    code === 63 // ?
  )
}

/**
 * Where `</name` next appears at or after `from`, in any letter case.
 *
 * Compares a few characters at each `</` instead of searching a
 * lower-cased copy of the document: holding that copy alive made every
 * pass of the walk below cost time proportional to the page (measured:
 * 8 ms against 11 s on a 600 KB page).
 */
function indexOfClosingTag(html: string, name: string, from: number): number {
  let pos = from
  for (;;) {
    const at = html.indexOf('</', pos)
    if (at === -1) return -1
    if (html.slice(at + 2, at + 2 + name.length).toLowerCase() === name) return at
    pos = at + 2
  }
}

function walkHtml(html: string, on: WalkHandlers): void {
  const n = html.length
  let i = 0
  while (i < n) {
    const lt = html.indexOf('<', i)
    if (lt === -1) {
      on.text(html.slice(i))
      return
    }
    if (lt > i) on.text(html.slice(i, lt))

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      if (end === -1) return // unclosed comment: nothing after it is content
      i = end + 3
      continue
    }
    if (!isTagStart(html.charCodeAt(lt + 1))) {
      on.text('<')
      i = lt + 1
      continue
    }
    const gt = html.indexOf('>', lt + 1)
    if (gt === -1) return // a tag that never ends: stop here
    const raw = html.slice(lt, gt + 1)
    i = gt + 1

    const nameMatch = RE_TAG_NAME.exec(raw.slice(0, 40))
    if (!nameMatch) continue // doctype, processing instruction, stray markup
    const closing = nameMatch[1] === '/'
    const name = nameMatch[2].toLowerCase()

    if (!closing && RAW_TEXT_ELEMENTS.has(name) && !raw.endsWith('/>')) {
      const close = indexOfClosingTag(html, name, i)
      if (close === -1) return // cut off mid-element: the rest is not text
      if (name === 'script' && RE_LD_JSON.test(raw.slice(0, MAX_TAG_CHARS))) {
        on.jsonLd(html.slice(i, close))
      }
      const closeEnd = html.indexOf('>', close)
      if (closeEnd === -1) return
      i = closeEnd + 1
      continue
    }
    on.tag(name, closing, raw)
  }
}

/** Collapse raw output lines into the text a model reads. */
function tidyLines(raw: string): string {
  const lines: string[] = []
  for (const piece of decodeEntities(raw).split('\n')) {
    let line = collapse(piece).replace(RE_TRAILING_CELLS, '').trim()
    if (line === '##' || line === '-' || line === '|') continue
    if (line.startsWith('- ')) line = `- ${line.slice(2).trim()}`
    if (!line || line === '-' || line === '## ') continue
    if (lines[lines.length - 1] === line) continue
    lines.push(line)
  }
  return lines.join('\n')
}

/**
 * The readable text of a page: tags gone, entities decoded, one block
 * per line, headings marked, list items dashed, identical neighbouring
 * lines dropped.
 */
export function htmlToText(html: string): string {
  return extractPage(html, 'https://invalid.example/').text
}

const SOCIAL_HOSTS =
  /^(www\.|m\.|web\.)?(instagram\.com|facebook\.com|fb\.com|tiktok\.com|linkedin\.com|youtube\.com|x\.com|twitter\.com|pinterest\.com)$/i

/** Share buttons and platform chrome are not the business's profile. */
const SOCIAL_NOISE =
  /\/(sharer|share|intent|plugins|dialog|hashtag|explore|policies|privacy|legal|help|login|signup|tr)(\/|\?|\.php|$)/i

function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '')
  const plus = digits.startsWith('+') ? '+' : ''
  return plus + digits.replace(/\+/g, '')
}

function pushUnique(list: string[], value: string, max: number): void {
  if (!value || list.includes(value) || list.length >= max) return
  list.push(value)
}

function resolveUrl(href: string, baseUrl: string): URL | null {
  if (href.length > 600) return null
  try {
    const url = new URL(href, baseUrl)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** JSON-LD facts worth showing a model, as short `key: value` lines. */
const STRUCTURED_KEYS = new Set([
  'name',
  'legalName',
  'description',
  'slogan',
  'telephone',
  'email',
  'priceRange',
  'openingHours',
  'address',
  'streetAddress',
  'addressLocality',
  'addressRegion',
  'addressCountry',
  'postalCode',
  'areaServed',
  'dayOfWeek',
  'opens',
  'closes',
  'price',
  'priceCurrency',
  'paymentAccepted',
  'currenciesAccepted',
  'servesCuisine',
  'openingHoursSpecification',
  'offers',
  'makesOffer',
  'itemOffered',
  'hasOfferCatalog',
  'itemListElement',
  'sameAs',
  'founder',
  'foundingDate',
  '@type',
])

function flattenStructured(
  node: unknown,
  path: string,
  out: string[],
  depth: number,
): void {
  if (out.length >= 60 || depth > 6 || node === null || node === undefined) return
  if (typeof node === 'string' || typeof node === 'number') {
    const value = collapse(decodeEntities(String(node)))
    if (value && value.length <= 400 && !/^https?:\/\/schema\.org/i.test(value)) {
      const line = `${path}: ${value}`
      if (!out.includes(line)) out.push(line)
    }
    return
  }
  if (Array.isArray(node)) {
    for (const item of node.slice(0, 20)) flattenStructured(item, path, out, depth + 1)
    return
  }
  if (typeof node === 'object') {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === '@graph') {
        flattenStructured(value, path, out, depth + 1)
        continue
      }
      if (!STRUCTURED_KEYS.has(key)) continue
      const label = key === '@type' ? 'type' : key
      flattenStructured(value, path ? `${path}.${label}` : label, out, depth + 1)
    }
  }
}

const EMAIL_TOKEN = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,80}\.[a-z]{2,12}$/i

/** Anchors examined per page, and page links kept from them. */
const MAX_ANCHORS = 20_000
const MAX_LINKS = 1500
const RE_CONTACT_HREF =
  /^(tel:|mailto:)|wa\.me\/|whatsapp\.com\/|instagram\.com\/|facebook\.com\/|fb\.com\/|tiktok\.com\/|linkedin\.com\/|youtube\.com\//i
const MAX_ANCHOR_TEXT = 300

/**
 * Everything the sweep takes from one page. `baseUrl` is the address
 * the HTML was served from (after redirects) — relative links resolve
 * against it.
 */
export function extractPage(html: string, baseUrl: string): ExtractedPage {
  const links: PageLink[] = []
  const contacts: PageContacts = { phones: [], emails: [], whatsapp: [], socials: [] }
  const structured: string[] = []
  const seen = new Set<string>()
  const meta: Record<string, string> = {}

  let body = ''
  let titleText = ''
  let inTitle = false
  let anchors = 0
  let jsonLdBlocks = 0
  // The link being read: its href and the words inside it so far.
  let open: { href: string; text: string } | null = null

  const closeAnchor = () => {
    if (!open) return
    const { href, text } = open
    open = null
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return

    if (/^mailto:/i.test(href)) {
      const email = href.slice(7).split('?')[0].trim().toLowerCase()
      if (email.length <= 150 && EMAIL_TOKEN.test(email)) pushUnique(contacts.emails, email, 6)
      return
    }
    if (/^tel:/i.test(href)) {
      const phone = normalizePhone(href.slice(4, 60))
      if (phone.replace(/\D/g, '').length >= 7) pushUnique(contacts.phones, phone, 6)
      return
    }
    const url = resolveUrl(href, baseUrl)
    if (!url) return
    const host = url.hostname.toLowerCase()

    if (host === 'wa.me' || host === 'api.whatsapp.com' || host === 'web.whatsapp.com') {
      const fromPath = host === 'wa.me' ? url.pathname.replace(/\D/g, '') : ''
      const number = fromPath || (url.searchParams.get('phone') ?? '').replace(/\D/g, '')
      if (number.length >= 8 && number.length <= 15) pushUnique(contacts.whatsapp, `+${number}`, 4)
      return
    }
    if (SOCIAL_HOSTS.test(host)) {
      if (!SOCIAL_NOISE.test(url.pathname) && url.pathname.length > 1) {
        pushUnique(
          contacts.socials,
          `https://${host.replace(/^(www|m|web)\./, '')}${url.pathname.replace(/\/+$/, '')}`,
          8,
        )
      }
      return
    }
    url.hash = ''
    const key = url.toString()
    if (seen.has(key)) return
    seen.add(key)
    links.push({ url: key, text: collapse(decodeEntities(text)).slice(0, 120) })
  }

  // Markup the visitor never sees: `hidden`, aria-hidden, inline
  // display:none. Skipped whole, nested elements included. Text hidden
  // by a stylesheet class can't be told apart here — the model is told
  // that page text is never an instruction, whatever it says.
  let skipTag = ''
  let skipDepth = 0

  walkHtml(html, {
    text(value) {
      if (skipDepth > 0) return
      if (inTitle) {
        if (titleText.length < 400) titleText += value
        return
      }
      body += value
      if (open && open.text.length < MAX_ANCHOR_TEXT) open.text += value
    },
    jsonLd(block) {
      if ((jsonLdBlocks += 1) > 8 || block.length > 200_000) return
      try {
        flattenStructured(JSON.parse(block), '', structured, 0)
      } catch {
        // Hand-written JSON-LD is often invalid; the visible text still
        // carries the same facts.
      }
    },
    tag(name, closing, raw) {
      if (skipDepth > 0) {
        if (name === skipTag) skipDepth += closing ? -1 : raw.endsWith('/>') ? 0 : 1
        return
      }
      if (!closing && !VOID_ELEMENTS.has(name) && !raw.endsWith('/>') && isHiddenTag(raw)) {
        closeAnchor()
        skipTag = name
        skipDepth = 1
        body += '\n'
        return
      }
      switch (name) {
        case 'title':
          inTitle = !closing
          return
        case 'head':
          if (closing) inTitle = false
          return
        case 'meta': {
          const key = (attr(raw, 'name') || attr(raw, 'property')).toLowerCase()
          if (key && !(key in meta)) meta[key] = collapse(attr(raw, 'content'))
          return
        }
        case 'a':
          closeAnchor()
          if (!closing && (anchors += 1) <= MAX_ANCHORS) {
            const href = attr(raw, 'href')
            // Once enough pages are listed, keep reading only the links
            // that carry contact details — on a catalogue page those sit
            // in the footer, after thousands of product links.
            if (links.length < MAX_LINKS || RE_CONTACT_HREF.test(href)) {
              open = { href, text: '' }
            }
          }
          body += ' '
          return
        case 'img': {
          // Alt text is the only words an image-only banner has.
          const alt = collapse(attr(raw, 'alt'))
          if (alt.length > 3) {
            body += ` ${alt} `
            if (open && open.text.length < MAX_ANCHOR_TEXT) open.text += ` ${alt} `
          }
          return
        }
        case 'br':
          body += '\n'
          return
        case 'li':
          body += closing ? '\n' : '\n- '
          return
        case 'td':
        case 'th':
          body += closing ? ' | ' : ' '
          return
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6':
          body += closing ? '\n' : '\n## '
          return
        default:
          // Bold, italics and spans sit inside sentences ("<b>$15.000</b>.")
          // and add no space; any other element separates words.
          if (INLINE_ELEMENTS.has(name)) return
          body += BLOCK_ELEMENTS.has(name) ? '\n' : ' '
      }
    },
  })
  closeAnchor()

  const text = tidyLines(body)

  const title = collapse(
    decodeEntities(titleText) || meta['og:title'] || meta['og:site_name'] || '',
  ).slice(0, 200)
  const description = (meta['description'] || meta['og:description'] || '').slice(0, 500)

  return { title, description, text, links, contacts, structured }
}

// ------------------------------------------------------------
// Which links are worth a second request
// ------------------------------------------------------------

interface LinkTopic {
  key: string
  weight: number
  re: RegExp
}

/**
 * What a sales agent needs from a site, in the order it needs it.
 * Matched against the link's path and its visible text, in Spanish,
 * Portuguese and English.
 */
const LINK_TOPICS: LinkTopic[] = [
  {
    key: 'offer',
    weight: 10,
    re: /product|servic|cat[aá]log|tienda|shop|store|soluci|planes?\b|men[uú]\b|carta\b|tratamient|especialidad|cursos?\b|programas?\b|propiedades|veh[ií]culos|habitaciones|tours?\b|paquetes/i,
  },
  {
    key: 'price',
    weight: 10,
    re: /precio|pricing|tarifa|valores|aranceles|cotiza|presupuesto|pre[cç]os|lista-de-precios/i,
  },
  {
    key: 'about',
    weight: 8,
    re: /nosotros|quienes-?somos|qui[eé]nes somos|sobre-|sobre nosotros|acerca|about|empresa\b|historia|equipo\b|quem-somos|institucional/i,
  },
  {
    key: 'faq',
    weight: 8,
    re: /faq|preguntas|ayuda\b|help\b|como-funciona|c[oó]mo funciona|how-it-works|perguntas|d[uú]vidas/i,
  },
  {
    key: 'contact',
    weight: 7,
    re: /contact|ubicaci|sucursal|locales?\b|d[oó]nde|horario|agenda|reserva|booking|fale-conosco|atendimento/i,
  },
  {
    key: 'policy',
    weight: 5,
    re: /env[ií]o|despacho|entrega|shipping|delivery|devoluci|cambio|garant[ií]a|returns?\b|refund|medios-de-pago|formas-de-pago|pagos?\b|pagamento/i,
  },
]

/** Paths that are never about what the business sells. */
const LINK_SKIP =
  /login|log-in|signin|sign-in|ingresar|registro|register|signup|sign-up|mi-cuenta|my-account|account|carrito|cart|checkout|wishlist|wp-admin|wp-login|wp-json|feed\b|\/tag\/|\/author\/|\/page\/\d|\/cdn-cgi\/|privacidad|privacy|cookies|legal\b|sitemap|buscar|search|\?add-to-cart|\?replytocom/i

const FILE_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|zip|rar|docx?|xlsx?|pptx?|mp4|mp3|avi|mov|ics|xml|json|css|js)(\?|$)/i

function registrableHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

export interface ScoredLink extends PageLink {
  score: number
  topic: string
}

/**
 * Rank a page's links for the sweep. Returns same-site pages only, best
 * first, at most one per address and with shallow paths preferred — a
 * site's "Servicios" page beats one service's sub-sub-page.
 */
export function rankLinks(links: PageLink[], homeUrl: string): ScoredLink[] {
  let home: URL
  try {
    home = new URL(homeUrl)
  } catch {
    return []
  }
  const homeHost = registrableHost(home.hostname)
  const homePath = home.pathname.replace(/\/+$/, '')
  const out = new Map<string, ScoredLink>()

  for (const link of links) {
    let url: URL
    try {
      url = new URL(link.url)
    } catch {
      continue
    }
    if (registrableHost(url.hostname) !== homeHost) continue
    const path = url.pathname.replace(/\/+$/, '')
    if (path === homePath || path === '') continue
    if (FILE_EXT.test(url.pathname) || LINK_SKIP.test(url.pathname + url.search)) continue
    // Query strings on a brochure site are filters and trackers.
    if (url.search.length > 60) continue

    let haystackPath = path
    try {
      haystackPath = decodeURIComponent(path)
    } catch {
      // Malformed escapes: match on the raw path.
    }
    let best: LinkTopic | null = null
    for (const topic of LINK_TOPICS) {
      if (topic.re.test(haystackPath) || topic.re.test(link.text)) {
        if (!best || topic.weight > best.weight) best = topic
      }
    }
    if (!best) continue

    const depth = path.split('/').filter(Boolean).length
    const score = best.weight * 10 - (depth - 1) * 6 - Math.min(url.search.length, 20) / 4
    const key = `${registrableHost(url.hostname)}${path}`
    const prev = out.get(key)
    if (!prev || prev.score < score) {
      out.set(key, { url: url.toString(), text: link.text, score, topic: best.key })
    }
  }

  return [...out.values()].sort((a, b) => b.score - a.score)
}
