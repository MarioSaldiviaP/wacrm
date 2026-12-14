import { describe, expect, it } from 'vitest'
import { choosePages, parseRobots, robotsAllows, scanSite, SCAN_LIMITS } from './crawl'
import { SetupFetchError, type FetchedPage } from './fetch-page'

type Site = Record<string, string | SetupFetchError>

const NAV = `<nav><a href="/">Inicio</a><a href="/servicios">Servicios</a><a href="/precios">Precios</a>
<a href="/nosotros">Nosotros</a><a href="/contacto">Contacto</a><a href="/preguntas">Preguntas</a>
<a href="/envios">Envíos</a><a href="/servicios/detalle/a">Detalle A</a><a href="/privado/ofertas-servicios">Privado</a>
<a href="/blog">Blog</a></nav>`
const FOOT = `<footer><p>Av. Siempre Viva 123, Santiago</p><a href="tel:+56222223333">Llámanos</a></footer>`
const page = (title: string, body: string) =>
  `<html><head><title>${title}</title></head><body>${NAV}<main>${body}</main>${FOOT}</body></html>`

function site(extra: Site = {}): Site {
  return {
    'https://taller.cl/': page('Taller Rápido', '<h1>Mecánica express</h1><p>Reparamos tu auto en el día.</p>'),
    'https://taller.cl/robots.txt': 'User-agent: *\nDisallow: /privado/\n',
    'https://taller.cl/servicios': page('Servicios', '<ul><li>Cambio de aceite</li><li>Frenos</li></ul>'),
    'https://taller.cl/precios': page('Precios', '<p>Cambio de aceite desde $35.000</p>'),
    'https://taller.cl/nosotros': page('Nosotros', '<p>Desde 1998 en Ñuñoa.</p>'),
    'https://taller.cl/contacto': page('Contacto', '<p>Lunes a viernes de 9 a 18 h.</p>'),
    'https://taller.cl/preguntas': page('Preguntas', '<p>¿Trabajan con seguros? Sí.</p>'),
    'https://taller.cl/envios': page('Envíos', '<p>Retiro a domicilio en Santiago.</p>'),
    ...extra,
  }
}

function reader(pages: Site, log: string[] = []) {
  return async (url: string): Promise<FetchedPage> => {
    log.push(url)
    const key = url.startsWith('http') ? url : `https://${url}/`
    const hit = pages[key]
    if (hit === undefined) throw new SetupFetchError('http_error', '404', 404)
    if (hit instanceof SetupFetchError) throw hit
    return { url: key, html: hit }
  }
}

describe('parseRobots / robotsAllows', () => {
  it('reads the * group and applies the longest rule', () => {
    const rules = parseRobots(`# comentario
User-agent: Googlebot
Disallow: /

User-agent: *
Disallow: /privado/
Allow: /privado/publico
Disallow: /*.pdf$
Disallow: /buscar?*orden=
`)
    expect(robotsAllows(rules, '/servicios')).toBe(true)
    expect(robotsAllows(rules, '/privado/x')).toBe(false)
    expect(robotsAllows(rules, '/privado/publico/y')).toBe(true)
    expect(robotsAllows(rules, '/docs/lista.pdf')).toBe(false)
    expect(robotsAllows(rules, '/x.pdf/y.pdf')).toBe(false)
    expect(robotsAllows(rules, '/docs/lista.pdf?x=1')).toBe(true)
    expect(robotsAllows(rules, '/buscar?q=a&orden=precio')).toBe(false)
  })

  it('prefers a group written for us', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: wacrm-setup\nDisallow: /solo-esto\n')
    expect(robotsAllows(rules, '/servicios')).toBe(true)
    expect(robotsAllows(rules, '/solo-esto')).toBe(false)
  })

  it('allows everything when there are no rules', () => {
    expect(robotsAllows(parseRobots(''), '/lo-que-sea')).toBe(true)
    expect(robotsAllows(parseRobots('User-agent: *\nDisallow:\n'), '/x')).toBe(true)
  })

  it('shares rules between agents listed together', () => {
    const rules = parseRobots('User-agent: a\nUser-agent: *\nDisallow: /x\n')
    expect(robotsAllows(rules, '/x/1')).toBe(false)
  })
})

describe('choosePages', () => {
  const link = (topic: string, score: number, n = 0) => ({
    url: `https://a.cl/${topic}${n}`,
    text: '',
    topic,
    score,
  })

  it('takes one page per topic before a second of any', () => {
    const ranked = [link('offer', 100), link('offer', 95, 1), link('price', 90), link('faq', 70)]
    expect(choosePages(ranked, 3).map((l) => l.topic)).toEqual(['offer', 'price', 'faq'])
    expect(choosePages(ranked, 4).map((l) => l.url)).toContain('https://a.cl/offer1')
  })

  it('returns nothing when asked for nothing', () => {
    expect(choosePages([link('offer', 1)], 0)).toEqual([])
  })
})

describe('scanSite', () => {
  it('reads the home page plus the pages a sales agent needs', async () => {
    const log: string[] = []
    const res = await scanSite('taller.cl', { fetch: reader(site(), log) })

    expect(res.url).toBe('https://taller.cl/')
    expect(res.siteTitle).toBe('Taller Rápido')
    expect(res.pages).toHaveLength(SCAN_LIMITS.maxPages)
    expect(res.pages[0]).toMatchObject({ topic: 'home', ok: true })
    expect(res.pages.every((p) => p.ok)).toBe(true)
    expect(res.pages.map((p) => p.topic).slice(1).sort()).toEqual(
      ['about', 'contact', 'faq', 'offer', 'price'].sort(),
    )
    // robots.txt was asked for, the disallowed page and the blog were not.
    expect(log).toContain('https://taller.cl/robots.txt')
    expect(log.join(' ')).not.toMatch(/privado|blog/)
  })

  it('builds one document without repeating menus and footers', async () => {
    const res = await scanSite('taller.cl', { fetch: reader(site()) })
    expect(res.corpus).toContain('### Página: Taller Rápido')
    expect(res.corpus).toContain('Cambio de aceite desde $35.000')
    expect(res.corpus).toContain('¿Trabajan con seguros? Sí.')
    expect(res.corpus.match(/Av\. Siempre Viva 123/g)).toHaveLength(1)
    expect(res.corpus.match(/Inicio Servicios Precios/g) ?? []).toHaveLength(1)
    expect(res.corpus).toContain('### Datos detectados en el sitio')
    expect(res.corpus).toContain('Teléfonos: +56222223333')
    expect(res.contacts.phones).toEqual(['+56222223333'])
  })

  it('lists an inner page that fails as skipped and keeps going', async () => {
    const pages = site({ 'https://taller.cl/precios': new SetupFetchError('timeout', 'slow') })
    const res = await scanSite('taller.cl', { fetch: reader(pages) })
    const price = res.pages.find((p) => p.topic === 'price')
    expect(price).toMatchObject({ ok: false, note: 'timeout', chars: 0 })
    expect(res.pages.filter((p) => p.ok).length).toBe(SCAN_LIMITS.maxPages - 1)
    expect(res.corpus).not.toContain('$35.000')
  })

  it('fails only when the home page itself cannot be read', async () => {
    const pages = site({ 'https://taller.cl/': new SetupFetchError('unreachable', 'down') })
    await expect(scanSite('taller.cl', { fetch: reader(pages) })).rejects.toMatchObject({
      code: 'unreachable',
    })
  })

  it('works without robots.txt, and ignores an HTML page served in its place', async () => {
    const pages = site()
    delete pages['https://taller.cl/robots.txt']
    const res = await scanSite('taller.cl', { fetch: reader(pages) })
    expect(res.pages.every((p) => p.ok)).toBe(true)

    const html404 = site({ 'https://taller.cl/robots.txt': '<!doctype html><html><body>Disallow: /</body></html>' })
    const res2 = await scanSite('taller.cl', { fetch: reader(html404) })
    expect(res2.pages).toHaveLength(SCAN_LIMITS.maxPages)
  })

  it('honours a robots.txt that closes the whole site to inner pages', async () => {
    const pages = site({ 'https://taller.cl/robots.txt': 'User-agent: *\nDisallow: /\n' })
    const res = await scanSite('taller.cl', { fetch: reader(pages) })
    expect(res.pages).toHaveLength(1)
    expect(res.pages[0].topic).toBe('home')
  })

  it('stops opening pages when the time budget is spent', async () => {
    let t = 0
    const log: string[] = []
    const res = await scanSite('taller.cl', {
      fetch: reader(site(), log),
      budgetMs: 10_000,
      // Every look at the clock costs 3 s: home and robots fit, little else.
      now: () => (t += 3000),
    })
    expect(res.pages[0].ok).toBe(true)
    expect(res.pages.some((p) => p.note === 'time')).toBe(true)
    expect(log.length).toBeLessThan(SCAN_LIMITS.maxPages + 1)
  })

  it('caps how much one page and the whole sweep can contribute', async () => {
    const long = Array.from({ length: 4000 }, (_, i) => `<p>Línea número ${i} con texto de relleno suficiente.</p>`).join('')
    const pages = site({
      'https://taller.cl/': page('Taller', long),
      'https://taller.cl/servicios': page('Servicios', long.replace(/Línea/g, 'Fila')),
    })
    const res = await scanSite('taller.cl', { fetch: reader(pages) })
    expect(res.pages[0].chars).toBeLessThanOrEqual(SCAN_LIMITS.perPageChars)
    expect(res.corpus.length).toBeLessThan(SCAN_LIMITS.corpusChars + 6000)
  })

  it('returns an empty-ish corpus for a site with no readable text', async () => {
    const res = await scanSite('spa.cl', {
      fetch: reader({ 'https://spa.cl/': '<html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>' }),
    })
    expect(res.pages).toHaveLength(1)
    expect(res.pages[0].chars).toBe(0)
    expect(res.corpus).toBe('')
  })
})
