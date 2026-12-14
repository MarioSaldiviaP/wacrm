import { describe, expect, it, vi } from 'vitest'
import {
  fetchPage,
  normalizeSiteUrl,
  SetupFetchError,
  type RawPageFetch,
} from './fetch-page'

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  })

const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } })

const ok = async () => true

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'no error'
  } catch (err) {
    return err instanceof SetupFetchError ? err.code : `other: ${String(err)}`
  }
}

describe('normalizeSiteUrl', () => {
  const none = new Set<string>()

  it('accepts what people type', () => {
    expect(normalizeSiteUrl('www.minegocio.cl', none)).toBe('https://www.minegocio.cl/')
    expect(normalizeSiteUrl('  minegocio.cl/tienda#top ', none)).toBe('https://minegocio.cl/tienda')
    expect(normalizeSiteUrl('http://minegocio.cl', none)).toBe('http://minegocio.cl/')
    expect(normalizeSiteUrl('HTTPS://MiNegocio.CL/Ruta?x=1', none)).toBe('https://minegocio.cl/Ruta?x=1')
  })

  it('rejects what is not a public web address', () => {
    for (const bad of [
      '',
      'ftp://minegocio.cl',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'https://user:clave@minegocio.cl',
      'https://minegocio.cl:8443/',
      'intranet',
      'http://localhost',
      'mi negocio.cl',
      `https://a.cl/${'x'.repeat(600)}`,
    ]) {
      expect(normalizeSiteUrl(bad, none), bad).toBeNull()
    }
  })

  it('lets the operator allow a private host, on any port', () => {
    const allowed = new Set(['localhost', 'intranet'])
    expect(normalizeSiteUrl('http://localhost:4010/x', allowed)).toBe('http://localhost:4010/x')
    expect(normalizeSiteUrl('http://intranet/', allowed)).toBe('http://intranet/')
    expect(normalizeSiteUrl('http://otra:4010/', allowed)).toBeNull()
  })
})

describe('fetchPage', () => {
  it('returns the page and where it was served from', async () => {
    const fetchImpl = vi.fn<RawPageFetch>(async () => html('<p>Hola</p>'))
    const res = await fetchPage('minegocio.cl', { fetchImpl, checkUrl: ok })
    expect(res).toEqual({ url: 'https://minegocio.cl/', html: '<p>Hola</p>' })
    const [, init] = fetchImpl.mock.calls[0]
    expect(init.redirect).toBe('manual')
    expect(init.headers['user-agent']).toMatch(/wacrm-setup/)
    // Header values must be ASCII or the request never leaves.
    expect(Object.values(init.headers).every((v) => /^[\x20-\x7e]+$/.test(v))).toBe(true)
  })

  it('follows redirects by hand and checks every hop', async () => {
    const seen: string[] = []
    const checkUrl = async (url: string) => {
      seen.push(url)
      return true
    }
    const fetchImpl: RawPageFetch = async (url) =>
      url === 'https://minegocio.cl/'
        ? redirect('https://www.minegocio.cl/inicio')
        : url === 'https://www.minegocio.cl/inicio'
          ? redirect('/home', 301)
          : html('<h1>Inicio</h1>')
    const res = await fetchPage('minegocio.cl', { fetchImpl, checkUrl })
    expect(res.url).toBe('https://www.minegocio.cl/home')
    expect(seen).toEqual([
      'https://minegocio.cl/',
      'https://www.minegocio.cl/inicio',
      'https://www.minegocio.cl/home',
    ])
  })

  it('refuses a redirect into private space before connecting to it', async () => {
    const fetchImpl = vi.fn<RawPageFetch>(async () => redirect('http://169.254.169.254/latest/meta-data'))
    const checkUrl = async (url: string) => !url.includes('169.254')
    expect(await codeOf(fetchPage('minegocio.cl', { fetchImpl, checkUrl }))).toBe('blocked')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('refuses a redirect to another scheme or an odd port', async () => {
    for (const target of ['file:///etc/passwd', 'https://minegocio.cl:22/', 'gopher://x.cl/']) {
      const fetchImpl: RawPageFetch = async () => redirect(target)
      expect(await codeOf(fetchPage('minegocio.cl', { fetchImpl, checkUrl: ok })), target).toBe('blocked')
    }
  })

  it('never fetches an address the check turns down', async () => {
    const fetchImpl = vi.fn<RawPageFetch>(async () => html('x'))
    expect(
      await codeOf(fetchPage('http://10.0.0.5.nip.io/', { fetchImpl, checkUrl: async () => false })),
    ).toBe('blocked')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives up on a redirect loop', async () => {
    const fetchImpl: RawPageFetch = async (url) => redirect(`${url}x`)
    expect(await codeOf(fetchPage('minegocio.cl', { fetchImpl, checkUrl: ok }))).toBe('too_many_redirects')
  })

  it('reports HTTP errors with their status', async () => {
    const fetchImpl: RawPageFetch = async () => new Response('no', { status: 403 })
    try {
      await fetchPage('minegocio.cl', { fetchImpl, checkUrl: ok })
      throw new Error('should have failed')
    } catch (err) {
      expect(err).toBeInstanceOf(SetupFetchError)
      expect((err as SetupFetchError).code).toBe('http_error')
      expect((err as SetupFetchError).httpStatus).toBe(403)
    }
  })

  it('reads only web pages', async () => {
    const pdf: RawPageFetch = async () =>
      new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } })
    expect(await codeOf(fetchPage('minegocio.cl/lista', { fetchImpl: pdf, checkUrl: ok }))).toBe('not_html')

    const plain: RawPageFetch = async () =>
      new Response('User-agent: *', { status: 200, headers: { 'content-type': 'text/plain' } })
    expect(await codeOf(fetchPage('minegocio.cl/robots.txt', { fetchImpl: plain, checkUrl: ok }))).toBe('not_html')
    const robots = await fetchPage('minegocio.cl/robots.txt', {
      fetchImpl: plain,
      checkUrl: ok,
      allowPlainText: true,
    })
    expect(robots.html).toBe('User-agent: *')
  })

  it('stops reading at the size cap', async () => {
    const big = 'a'.repeat(50_000)
    const fetchImpl: RawPageFetch = async () => html(big)
    const res = await fetchPage('minegocio.cl', { fetchImpl, checkUrl: ok, maxBytes: 1000 })
    expect(res.html).toHaveLength(1000)
  })

  it('decodes Latin-1 pages declared in the header or in a meta tag', async () => {
    const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
    const byHeader: RawPageFetch = async () =>
      new Response(latin('<p>Atenci\xf3n ni\xf1os</p>'), {
        status: 200,
        headers: { 'content-type': 'text/html; charset=ISO-8859-1' },
      })
    expect((await fetchPage('a.cl', { fetchImpl: byHeader, checkUrl: ok })).html).toBe('<p>Atención niños</p>')

    const byMeta: RawPageFetch = async () =>
      new Response(latin('<meta charset="windows-1252"><p>Dise\xf1o</p>'), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    expect((await fetchPage('a.cl', { fetchImpl: byMeta, checkUrl: ok })).html).toContain('Diseño')

    const bogus: RawPageFetch = async () =>
      new Response('<p>ok</p>', { status: 200, headers: { 'content-type': 'text/html; charset=no-existe' } })
    expect((await fetchPage('a.cl', { fetchImpl: bogus, checkUrl: ok })).html).toBe('<p>ok</p>')
  })

  it('tells a timeout from a dead host', async () => {
    const slow: RawPageFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(new DOMException('The operation timed out', 'TimeoutError')),
        )
      })
    expect(await codeOf(fetchPage('a.cl', { fetchImpl: slow, checkUrl: ok, timeoutMs: 30 }))).toBe('timeout')

    const dead: RawPageFetch = async () => {
      throw new TypeError('fetch failed')
    }
    expect(await codeOf(fetchPage('a.cl', { fetchImpl: dead, checkUrl: ok }))).toBe('unreachable')
  })

  it('maps the pinned connector refusing an address to blocked', async () => {
    const refused: RawPageFetch = async () => {
      const cause = Object.assign(new Error('refused'), { code: 'ERR_BLOCKED_DESTINATION' })
      throw new TypeError('fetch failed', { cause })
    }
    expect(await codeOf(fetchPage('a.cl', { fetchImpl: refused, checkUrl: ok }))).toBe('blocked')
  })

  it('uses the real public-address check by default', async () => {
    const fetchImpl = vi.fn<RawPageFetch>(async () => html('x'))
    for (const target of ['http://127.0.0.1.nip.io.invalid/', 'http://192.168.1.10/', 'http://[::1]/']) {
      expect(await codeOf(fetchPage(target, { fetchImpl })), target).toMatch(/blocked|invalid_url/)
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
