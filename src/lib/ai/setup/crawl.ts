// ============================================================
// The sweep: read a business's home page, pick the few inner pages a
// sales agent needs (what they sell, prices, who they are, FAQ,
// contact, policies) and turn them into one text the model can read.
//
// Small on purpose — at most a handful of pages, once, at the owner's
// request. This is a reader, not a crawler.
// ============================================================

import {
  extractPage,
  rankLinks,
  type ExtractedPage,
  type PageContacts,
  type ScoredLink,
} from './html'
import {
  fetchPage,
  SetupFetchError,
  type FetchedPage,
  type FetchPageOptions,
} from './fetch-page'

export const SCAN_LIMITS = {
  /** Home page included. */
  maxPages: 6,
  /** Wall-clock budget for the whole sweep. */
  budgetMs: 25_000,
  perPageChars: 9_000,
  corpusChars: 45_000,
  /** Inner pages read at the same time. */
  concurrency: 3,
} as const

export interface ScanPage {
  url: string
  title: string
  /** What the page was read for: home, offer, price, about, faq… */
  topic: string
  /** Characters of new text this page added. */
  chars: number
  ok: boolean
  /** Why it was skipped, when it was. */
  note?: string
}

export interface ScanResult {
  /** The home page's final address. */
  url: string
  siteTitle: string
  pages: ScanPage[]
  /** Everything read, as one document. */
  corpus: string
  contacts: PageContacts
}

export interface ScanOptions {
  maxPages?: number
  budgetMs?: number
  /** Injected in tests; defaults to the guarded fetch. */
  fetch?: (url: string, options?: FetchPageOptions) => Promise<FetchedPage>
  now?: () => number
}

// ------------------------------------------------------------
// robots.txt — honoured for the pages we choose ourselves. The address
// the owner typed is theirs to ask for.
// ------------------------------------------------------------

interface RobotsRule {
  allow: boolean
  path: string
}

/** Rules that apply to us: our own group if there is one, else `*`. */
export function parseRobots(text: string): RobotsRule[] {
  const groups = new Map<string, RobotsRule[]>()
  let agents: string[] = []
  let collecting = false
  for (const rawLine of text.split('\n').slice(0, 2000)) {
    const line = rawLine.split('#')[0].trim()
    const sep = line.indexOf(':')
    if (sep <= 0) continue
    const field = line.slice(0, sep).trim().toLowerCase()
    const value = line.slice(sep + 1).trim()
    if (field === 'user-agent') {
      if (collecting) {
        agents = []
        collecting = false
      }
      agents.push(value.toLowerCase())
      continue
    }
    if (field !== 'allow' && field !== 'disallow') continue
    collecting = true
    if (!value || value.length > 300) continue
    for (const agent of agents) {
      const list = groups.get(agent) ?? []
      list.push({ allow: field === 'allow', path: value })
      groups.set(agent, list)
    }
  }
  return groups.get('wacrm-setup') ?? groups.get('*') ?? []
}

function ruleMatches(rule: string, path: string): boolean {
  const anchored = rule.endsWith('$')
  const parts = (anchored ? rule.slice(0, -1) : rule).split('*')
  if (!path.startsWith(parts[0])) return false
  if (parts.length === 1) return anchored ? path === parts[0] : true
  let pos = parts[0].length
  // Middle pieces match left to right, each after the one before.
  for (let i = 1; i < parts.length - 1; i++) {
    const found = path.indexOf(parts[i], pos)
    if (found === -1) return false
    pos = found + parts[i].length
  }
  const last = parts[parts.length - 1]
  if (anchored) return path.length - last.length >= pos && path.endsWith(last)
  return path.indexOf(last, pos) !== -1
}

/** Longest matching rule wins; a tie goes to Allow. */
export function robotsAllows(rules: RobotsRule[], pathWithQuery: string): boolean {
  let best: RobotsRule | null = null
  for (const rule of rules) {
    if (!ruleMatches(rule.path, pathWithQuery)) continue
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow)
    ) {
      best = rule
    }
  }
  return best ? best.allow : true
}

// ------------------------------------------------------------
// Choosing pages
// ------------------------------------------------------------

/**
 * One page per topic first — a price list is worth more than a third
 * product page — then the best of what is left.
 */
export function choosePages(ranked: ScoredLink[], count: number): ScoredLink[] {
  const picked: ScoredLink[] = []
  const topics = new Set<string>()
  for (const link of ranked) {
    if (picked.length >= count) break
    if (topics.has(link.topic)) continue
    topics.add(link.topic)
    picked.push(link)
  }
  for (const link of ranked) {
    if (picked.length >= count) break
    if (!picked.includes(link)) picked.push(link)
  }
  return picked
}

// ------------------------------------------------------------
// Building the corpus
// ------------------------------------------------------------

function mergeContacts(into: PageContacts, from: PageContacts): void {
  const caps: Record<keyof PageContacts, number> = {
    phones: 6,
    emails: 6,
    whatsapp: 4,
    socials: 8,
  }
  for (const key of Object.keys(caps) as (keyof PageContacts)[]) {
    for (const value of from[key]) {
      if (into[key].length >= caps[key]) break
      if (!into[key].includes(value)) into[key].push(value)
    }
  }
}

/**
 * A page's text minus every line an earlier page already had — menus
 * and footers repeat on each page and would crowd out the content.
 */
function newLines(text: string, seen: Set<string>, limit: number): string {
  const out: string[] = []
  let size = 0
  for (const line of text.split('\n')) {
    if (seen.has(line)) continue
    seen.add(line)
    if (size + line.length + 1 > limit) {
      const room = limit - size
      if (room > 80) out.push(line.slice(0, room))
      break
    }
    out.push(line)
    size += line.length + 1
  }
  return out.join('\n')
}

function contactBlock(contacts: PageContacts, structured: string[]): string {
  const lines: string[] = []
  if (contacts.phones.length) lines.push(`Teléfonos: ${contacts.phones.join(', ')}`)
  if (contacts.whatsapp.length) lines.push(`WhatsApp: ${contacts.whatsapp.join(', ')}`)
  if (contacts.emails.length) lines.push(`Correos: ${contacts.emails.join(', ')}`)
  if (contacts.socials.length) lines.push(`Redes: ${contacts.socials.join(', ')}`)
  if (structured.length) {
    lines.push('Datos estructurados (schema.org):', ...structured.slice(0, 40).map((s) => `- ${s}`))
  }
  return lines.length ? `### Datos detectados en el sitio\n${lines.join('\n')}` : ''
}

async function inBatches<T, R>(
  items: T[],
  size: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(run))))
  }
  return out
}

/**
 * Read the site. Throws `SetupFetchError` only when the home page
 * itself can't be read; inner pages that fail are listed as skipped.
 */
export async function scanSite(
  inputUrl: string,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const now = options.now ?? Date.now
  const read = options.fetch ?? fetchPage
  const maxPages = options.maxPages ?? SCAN_LIMITS.maxPages
  const deadline = now() + (options.budgetMs ?? SCAN_LIMITS.budgetMs)
  const remaining = () => Math.max(0, deadline - now())

  const home = await read(inputUrl, { timeoutMs: Math.min(10_000, remaining()) })
  const homePage = extractPage(home.html, home.url)
  const origin = new URL(home.url).origin

  // Best effort: a site without robots.txt allows everything.
  let rules: RobotsRule[] = []
  try {
    const robots = await read(`${origin}/robots.txt`, {
      timeoutMs: Math.min(3000, remaining()),
      maxBytes: 100_000,
      allowPlainText: true,
    })
    // A missing robots.txt often comes back as the site's HTML 404 page.
    if (!/<html|<body|<!doctype/i.test(robots.html.slice(0, 500))) {
      rules = parseRobots(robots.html)
    }
  } catch {
    rules = []
  }

  const candidates = rankLinks(homePage.links, home.url).filter((link) => {
    const u = new URL(link.url)
    return robotsAllows(rules, u.pathname + u.search)
  })
  const chosen = choosePages(candidates, Math.max(0, maxPages - 1))

  type Loaded = { link: ScoredLink; page: ExtractedPage | null; url: string; note?: string }
  const loaded = await inBatches<ScoredLink, Loaded>(
    chosen,
    SCAN_LIMITS.concurrency,
    async (link) => {
      const left = remaining()
      if (left < 1500) return { link, page: null, url: link.url, note: 'time' }
      try {
        const res = await read(link.url, { timeoutMs: Math.min(8000, left) })
        return { link, page: extractPage(res.html, res.url), url: res.url }
      } catch (err) {
        return {
          link,
          page: null,
          url: link.url,
          note: err instanceof SetupFetchError ? err.code : 'unreachable',
        }
      }
    },
  )

  const contacts: PageContacts = { phones: [], emails: [], whatsapp: [], socials: [] }
  const structured: string[] = [...homePage.structured]
  const seen = new Set<string>()
  const sections: string[] = []
  const pages: ScanPage[] = []
  let budget: number = SCAN_LIMITS.corpusChars

  const add = (url: string, topic: string, page: ExtractedPage) => {
    mergeContacts(contacts, page.contacts)
    for (const line of page.structured) {
      if (structured.length < 60 && !structured.includes(line)) structured.push(line)
    }
    const text = newLines(page.text, seen, Math.min(SCAN_LIMITS.perPageChars, budget))
    budget -= text.length
    const heading = `### Página: ${page.title || url}\nDirección: ${url}${
      page.description ? `\nDescripción: ${page.description}` : ''
    }`
    if (text.length > 0 || page.description) sections.push(`${heading}\n\n${text}`.trim())
    pages.push({ url, title: page.title, topic, chars: text.length, ok: true })
  }

  add(home.url, 'home', homePage)
  for (const item of loaded) {
    if (!item.page) {
      pages.push({
        url: item.url,
        title: item.link.text,
        topic: item.link.topic,
        chars: 0,
        ok: false,
        note: item.note,
      })
      continue
    }
    if (budget <= 200) {
      pages.push({
        url: item.url,
        title: item.page.title,
        topic: item.link.topic,
        chars: 0,
        ok: false,
        note: 'budget',
      })
      continue
    }
    add(item.url, item.link.topic, item.page)
  }

  const block = contactBlock(contacts, structured)
  const corpus = [block, ...sections].filter(Boolean).join('\n\n---\n\n')

  return {
    url: home.url,
    siteTitle: homePage.title,
    pages,
    corpus,
    contacts,
  }
}
