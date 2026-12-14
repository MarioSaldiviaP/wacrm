// ============================================================
// Read one public web page for the setup sweep.
//
// The address comes from whoever is setting the account up and our
// server makes the request, so this is the same Server-Side Request
// Forgery surface as outbound webhooks — and it gets the same guard:
// the host must resolve to public address space, the connection is
// pinned to the address that was checked, and redirects are followed
// by hand so each hop is checked again.
//
// On top of that: http(s) on the default ports only, a hard cap on the
// bytes read, a timeout, and HTML or plain text only.
// ============================================================

import { isDeliverableUrl, normalizedHostSet } from '@/lib/webhooks/ssrf'
import { isBlockedDestinationError, pinnedFetch } from '@/lib/webhooks/pinned-fetch'

export const SETUP_PRIVATE_HOSTS_ENV = 'AI_SETUP_ALLOWED_PRIVATE_HOSTS'

/** ASCII only — header values must be. Says plainly what this is. */
export const SETUP_USER_AGENT =
  'Mozilla/5.0 (compatible; wacrm-setup/1.0; one-time read requested by the site owner)'

export const SETUP_FETCH_DEFAULTS = {
  timeoutMs: 8000,
  /** A brochure page is tens of KB; a megabyte is somebody's mistake. */
  maxBytes: 700_000,
  maxRedirects: 4,
} as const

export type SetupFetchCode =
  | 'invalid_url'
  | 'blocked'
  | 'unreachable'
  | 'timeout'
  | 'http_error'
  | 'not_html'
  | 'too_many_redirects'

export class SetupFetchError extends Error {
  readonly code: SetupFetchCode
  /** HTTP status, for `http_error`. */
  readonly httpStatus: number | null
  constructor(code: SetupFetchCode, message: string, httpStatus: number | null = null) {
    super(message)
    this.name = 'SetupFetchError'
    this.code = code
    this.httpStatus = httpStatus
  }
}

/** Hosts the server operator allows even though they are private. */
export function setupAllowedPrivateHosts(): Set<string> {
  return normalizedHostSet((process.env[SETUP_PRIVATE_HOSTS_ENV] ?? '').split(','))
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

/**
 * Turn what a person types ("www.minegocio.cl", "minegocio.cl/tienda")
 * into the address to read, or null when it is not a public web
 * address. No credentials, no odd ports, no bare hostnames.
 */
export function normalizeSiteUrl(
  input: string,
  allowedPrivateHosts: Set<string> = setupAllowedPrivateHosts(),
): string | null {
  const raw = input.trim()
  if (!raw || raw.length > 500 || /\s/.test(raw)) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  const host = bareHost(url.hostname)
  const allowed = allowedPrivateHosts.has(host)
  if (!allowed) {
    // A non-default port on a public host is a port probe, not a site.
    if (url.port) return null
    if (!host.includes('.')) return null
  }
  url.hash = ''
  return url.toString()
}

/** The slice of `fetch` this module needs — injected in tests. */
export type RawPageFetch = (
  url: string,
  init: {
    method: 'GET'
    headers: Record<string, string>
    redirect: 'manual'
    signal: AbortSignal
  },
) => Promise<Response>

export interface FetchPageOptions {
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  /** Defaults to the DNS-pinned fetch. */
  fetchImpl?: RawPageFetch
  /** Defaults to the public-address check. */
  checkUrl?: (url: string) => Promise<boolean>
  allowedPrivateHosts?: Set<string>
  /** Accept text/plain too (robots.txt). */
  allowPlainText?: boolean
}

export interface FetchedPage {
  /** Where the content was finally served from. */
  url: string
  html: string
}

function charsetOf(contentType: string, head: Uint8Array): string {
  const fromHeader = contentType.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1]
  if (fromHeader) return fromHeader
  // <meta charset="…"> or the http-equiv form, in the first bytes.
  const sniff = new TextDecoder('latin1').decode(head.subarray(0, 2048))
  return sniff.match(/<meta[^>]{0,200}charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1] ?? 'utf-8'
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  const label = charsetOf(contentType, bytes)
  try {
    return new TextDecoder(label).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array(await res.arrayBuffer()).subarray(0, maxBytes)
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const room = maxBytes - total
      chunks.push(value.byteLength > room ? value.subarray(0, room) : value)
      total += Math.min(value.byteLength, room)
    }
  } finally {
    // Stop the download: the rest of a huge page is not needed.
    await reader.cancel().catch(() => {})
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

/**
 * GET one page. Throws `SetupFetchError`; never returns a partial or
 * non-HTML result.
 */
export async function fetchPage(
  rawUrl: string,
  options: FetchPageOptions = {},
): Promise<FetchedPage> {
  const timeoutMs = options.timeoutMs ?? SETUP_FETCH_DEFAULTS.timeoutMs
  const maxBytes = options.maxBytes ?? SETUP_FETCH_DEFAULTS.maxBytes
  const maxRedirects = options.maxRedirects ?? SETUP_FETCH_DEFAULTS.maxRedirects
  const allowed = options.allowedPrivateHosts ?? setupAllowedPrivateHosts()
  const check =
    options.checkUrl ??
    ((url: string) => isDeliverableUrl(url, { allowPrivateHosts: allowed }))
  const doFetch: RawPageFetch =
    options.fetchImpl ??
    ((url, init) => pinnedFetch(url, init, { allowPrivateHosts: allowed }))

  let current = normalizeSiteUrl(rawUrl, allowed)
  if (!current) throw new SetupFetchError('invalid_url', 'Not a public web address')

  // One deadline for the whole chain, so redirects can't stretch it.
  const signal = AbortSignal.timeout(timeoutMs)

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!(await check(current))) {
      throw new SetupFetchError('blocked', 'The address does not point to a public site')
    }

    let res: Response
    try {
      res = await doFetch(current, {
        method: 'GET',
        headers: {
          'user-agent': SETUP_USER_AGENT,
          accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5',
          'accept-language': 'es,es-CL;q=0.9,pt;q=0.6,en;q=0.5',
        },
        redirect: 'manual',
        signal,
      })
    } catch (err) {
      if (isBlockedDestinationError(err)) {
        throw new SetupFetchError('blocked', 'The address does not point to a public site')
      }
      if (signal.aborted || (err instanceof Error && err.name === 'TimeoutError')) {
        throw new SetupFetchError('timeout', 'The site took too long to answer')
      }
      throw new SetupFetchError('unreachable', 'The site could not be reached')
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!location) throw new SetupFetchError('http_error', 'Redirect without a target', res.status)
      let next: string | null = null
      try {
        next = normalizeSiteUrl(new URL(location, current).toString(), allowed)
      } catch {
        next = null
      }
      if (!next) throw new SetupFetchError('blocked', 'The site redirects somewhere it may not')
      current = next
      continue
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new SetupFetchError('http_error', `The site answered ${res.status}`, res.status)
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    const isHtml = /text\/html|application\/xhtml\+xml/.test(contentType)
    const isPlain = /text\/plain/.test(contentType)
    // No content type at all: read it and let the extractor decide.
    if (contentType && !isHtml && !(isPlain && options.allowPlainText)) {
      await res.body?.cancel().catch(() => {})
      throw new SetupFetchError('not_html', 'The address is not a web page')
    }

    let bytes: Uint8Array
    try {
      bytes = await readCapped(res, maxBytes)
    } catch {
      if (signal.aborted) throw new SetupFetchError('timeout', 'The site took too long to answer')
      throw new SetupFetchError('unreachable', 'The site stopped answering')
    }
    return { url: current, html: decodeBody(bytes, contentType) }
  }

  throw new SetupFetchError('too_many_redirects', 'The site redirects too many times')
}
