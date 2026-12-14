import { describe, expect, it } from 'vitest'
import { decodeEntities, extractPage, htmlToText, rankLinks } from './html'

const PAGE = `<!doctype html>
<html lang="es"><head>
<meta charset="utf-8">
<title>Cl&iacute;nica Dental Sur &mdash; Sonrisas en Temuco</title>
<meta name="description" content="Odontolog&iacute;a general y est&eacute;tica en Temuco.">
<meta property="og:site_name" content="Clínica Dental Sur">
<style>.hero{color:red} .x::after{content:"NO LEER"}</style>
<script>window.secret = "NO LEER TAMPOCO";</script>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Dentist","name":"Clínica Dental Sur",
 "telephone":"+56 45 222 3344","priceRange":"$$",
 "address":{"@type":"PostalAddress","streetAddress":"Av. Alemania 0671","addressLocality":"Temuco"},
 "openingHoursSpecification":[{"dayOfWeek":"Monday","opens":"09:00","closes":"19:00"}],
 "image":"https://example.com/x.jpg"}
</script>
</head>
<body>
<!-- comentario <b>que no</b> se lee -->
<nav><a href="/">Inicio</a> <a href="/tratamientos/">Tratamientos</a> <a href="/precios">Precios</a>
<a href="/blog/2024/caries">Blog</a> <a href="/mi-cuenta">Mi cuenta</a>
<a href="/docs/lista.pdf">Lista PDF</a> <a href="https://otro-sitio.cl/servicios">Otro sitio</a></nav>
<main>
<h1>Tu sonrisa, <em>sin dolor</em></h1>
<p>Atendemos adultos y ni&ntilde;os. Evaluaci&oacute;n inicial <strong>$15.000</strong>.</p>
<ul><li>Limpieza dental</li><li>Ortodoncia invisible</li></ul>
<table><tr><th>Servicio</th><th>Valor</th></tr><tr><td>Blanqueamiento</td><td>$90.000</td></tr></table>
<img src="b.jpg" alt="Promoción de invierno 20% en limpiezas">
<p>Escríbenos a <a href="mailto:Hola@DentalSur.cl?subject=Hora">hola@dentalsur.cl</a> o llama al
<a href="tel:+56452223344">45 222 3344</a>.</p>
<p>Tambi&eacute;n: contacto@dentalsur.cl, WhatsApp +56 9 8765 4321.</p>
</main>
<footer>
<a href="https://wa.me/56987654321?text=Hola">WhatsApp</a>
<a href="https://www.instagram.com/dentalsur/">Instagram</a>
<a href="https://www.facebook.com/sharer/sharer.php?u=x">Compartir</a>
<a href="https://facebook.com/dentalsur">Facebook</a>
<a href="/contacto#mapa">Contacto</a>
<a href="/preguntas-frecuentes">Dudas</a>
<a href="/tratamientos/ortodoncia/invisible/adultos">Ortodoncia adultos</a>
</footer>
</body></html>`

describe('decodeEntities', () => {
  it('decodes named, decimal and hex entities', () => {
    expect(decodeEntities('Ni&ntilde;os &amp; adultos &#8212; 10&#x25;')).toBe(
      'Niños & adultos — 10%',
    )
  })

  it('leaves unknown names alone and drops bad code points', () => {
    expect(decodeEntities('&noexiste; &#0; &#x110000;')).toBe('&noexiste;    ')
  })
})

describe('extractPage', () => {
  const page = extractPage(PAGE, 'https://www.dentalsur.cl/')

  it('reads the title and description', () => {
    expect(page.title).toBe('Clínica Dental Sur — Sonrisas en Temuco')
    expect(page.description).toBe('Odontología general y estética en Temuco.')
  })

  it('keeps what a visitor reads and drops code, styles and comments', () => {
    expect(page.text).toContain('## Tu sonrisa, sin dolor')
    expect(page.text).toContain('Atendemos adultos y niños. Evaluación inicial $15.000.')
    expect(page.text).toContain('- Limpieza dental')
    expect(page.text).toContain('Blanqueamiento | $90.000')
    expect(page.text).toContain('Promoción de invierno 20% en limpiezas')
    expect(page.text).not.toMatch(/NO LEER|comentario|schema\.org|window\./)
    // The title belongs to the tab, not to the page body.
    expect(page.text).not.toContain('Sonrisas en Temuco')
  })

  it('collects the contact details the page links to', () => {
    expect(page.contacts.emails).toEqual(['hola@dentalsur.cl'])
    expect(page.contacts.phones).toEqual(['+56452223344'])
    expect(page.contacts.whatsapp).toEqual(['+56987654321'])
    expect(page.contacts.socials).toEqual([
      'https://instagram.com/dentalsur',
      'https://facebook.com/dentalsur',
    ])
  })

  it('does not harvest numbers or addresses that are only written in the text', () => {
    const p = extractPage(
      '<p>Fono (45) 222 3344, WhatsApp +56 9 8765 4321, ventas@a.cl. Valor $1.290.000.</p>',
      'https://a.cl/',
    )
    expect(p.contacts).toEqual({ phones: [], emails: [], whatsapp: [], socials: [] })
    // The model still reads them, in context.
    expect(p.text).toContain('+56 9 8765 4321')
  })

  it('rejects malformed tel: and mailto: links', () => {
    const p = extractPage(
      '<a href="tel:123">x</a><a href="mailto:no-es-correo">y</a><a href="mailto:ok@a.cl?subject=Hola">z</a><a href="https://wa.me/123">w</a>',
      'https://a.cl/',
    )
    expect(p.contacts).toEqual({ phones: [], emails: ['ok@a.cl'], whatsapp: [], socials: [] })
  })

  it('flattens schema.org facts and skips the rest', () => {
    expect(page.structured).toContain('type: Dentist')
    expect(page.structured).toContain('telephone: +56 45 222 3344')
    expect(page.structured).toContain('address.addressLocality: Temuco')
    expect(page.structured).toContain('openingHoursSpecification.opens: 09:00')
    expect(page.structured.join('\n')).not.toMatch(/x\.jpg|@context/)
  })

  it('resolves links against the page address and drops fragments', () => {
    const urls = page.links.map((l) => l.url)
    expect(urls).toContain('https://www.dentalsur.cl/tratamientos/')
    expect(urls).toContain('https://www.dentalsur.cl/contacto')
    expect(urls).not.toContain('https://www.dentalsur.cl/contacto#mapa')
    expect(page.links.find((l) => l.url.endsWith('/precios'))?.text).toBe('Precios')
  })

  it('survives invalid JSON-LD and a page with no markup at all', () => {
    const p = extractPage('<script type="application/ld+json">{oops</script>Hola mundo', 'https://a.cl/')
    expect(p.structured).toEqual([])
    expect(p.text).toBe('Hola mundo')
  })

  it('stops reading at markup that never closes instead of leaking it', () => {
    expect(htmlToText('<p>Antes</p><script>var x = "<p>dentro</p>"')).toBe('Antes')
    expect(htmlToText('<p>Antes</p><!-- sin cierre <p>dentro</p>')).toBe('Antes')
    expect(htmlToText('<p>Antes</p><div class="x')).toBe('Antes')
  })

  it('skips what the page hides from its visitors', () => {
    const html = `<p>Visible</p>
      <div hidden><p>Oculto uno <span>anidado</span></p></div>
      <div style="color:red; display: none"><div>Oculto dos</div><div>y tres</div></div>
      <span aria-hidden="true">Oculto cuatro</span>
      <section style="visibility:hidden">Oculto cinco <a href="/secreto">enlace oculto</a></section>
      <input type="hidden" value="x"><p data-hidden-note="no">También visible</p>
      <p>Final</p>`
    const page = extractPage(html, 'https://a.cl/')
    expect(page.text).toBe('Visible\nTambién visible\nFinal')
    expect(page.links).toEqual([])
  })

  it('comes back from a hidden block that is never closed', () => {
    expect(htmlToText('<p>Antes</p><div hidden><p>Oculto</p>')).toBe('Antes')
  })

  it('finds a closing tag written in capitals', () => {
    expect(htmlToText('<p>Antes</p><SCRIPT>var a = "</p>"; x = 1 </ 2</SCRIPT><p>Después</p>')).toBe(
      'Antes\nDespués',
    )
    expect(htmlToText('<style>a{}</STYLE ><p>Visible</p>')).toBe('Visible')
  })

  it('treats a lone < as text', () => {
    expect(htmlToText('<p>3 < 5 y precio < $10.000</p>')).toBe('3 < 5 y precio < $10.000')
  })
})

describe('extractPage on hostile markup', () => {
  // Each of these is quadratic for a regex-based tag stripper. A page is
  // capped well below a megabyte, so finishing 600 KB quickly is the bar.
  const cases: Record<string, string> = {
    'unclosed tags': '<'.repeat(600_000),
    'unclosed anchors': '<a href="/x">'.repeat(40_000),
    'unclosed comments': '<!--'.repeat(150_000),
    'unclosed scripts': '<script>'.repeat(70_000),
    'unclosed titles': '<title>'.repeat(80_000),
    'one endless word': 'a'.repeat(600_000),
    'one endless number': '9'.repeat(600_000),
    'endless email-ish run': `${'a.'.repeat(200_000)}@`,
    'many spaces in a tag': `<a${' '.repeat(590_000)}>`,
    'deeply nested hidden blocks': `${'<div hidden>'.repeat(40_000)}x${'</div>'.repeat(40_000)}`,
    'many styled tags': '<p style="display:block">a</p>'.repeat(20_000),
    'alternating lines': '<p style="display:block">a1</p><p style="display:block">a2</p>'.repeat(10_000),
    'distinct lines': Array.from({ length: 20_000 }, (_, i) => `<p>línea ${i}</p>`).join(''),
    'short lines of digits': '<p>12 34 56 78 90 12 34 56 78 90 12 34</p>'.repeat(15_000),
    'a wall of digits': `<p>${'12 34 56 78 '.repeat(50_000)}</p>`,
    'many phones': Array.from({ length: 4000 }, (_, i) => `<p>Fono +56 9 ${String(i).padStart(4, '0')} 4321</p>`).join(''),
    'script full of closers': `<script>${'</ x '.repeat(120_000)}</script>`,
    'hidden blocks side by side': '<div hidden>x</div>'.repeat(30_000),
  }
  it('reads a large real-looking page quickly, and reads it right', () => {
    const card = (i: number) => `
      <div class="product-card col-md-4" data-id="${i}">
        <a href="/productos/item-${i}" class="thumb"><img src="/img/${i}.jpg" alt="Producto ${i} en oferta"></a>
        <h3 class="title"><a href="/productos/item-${i}">Taladro percutor modelo ${i}</a></h3>
        <p class="price"><span class="currency">$</span>${(i * 37) % 900}.990</p>
        <ul class="specs"><li>Potencia ${500 + i} W</li><li>Garantía 12 meses</li></ul>
        <script>window.cards = window.cards || []; window.cards.push({ id: ${i}, html: "<b>x</b>" });</script>
        <button type="button" onclick="add(${i})">Agregar</button>
      </div>`
    const html = `<!DOCTYPE html><html><head><title>Ferretería Los Aromos</title>
      <style>${'.c{margin:0}'.repeat(2000)}</style>
      <script type="application/ld+json">{"@type":"Store","name":"Ferretería Los Aromos","telephone":"+56 2 2555 1234"}</script>
      </head><body><nav><a href="/precios">Precios</a><a href="/contacto">Contacto</a></nav>
      ${Array.from({ length: 1400 }, (_, i) => card(i)).join('')}
      <footer><a href="tel:+56 2 2555 1234">Fono +56 2 2555 1234</a> · <a href="mailto:ventas@losaromos.example">ventas@losaromos.example</a></footer></body></html>`
    expect(html.length).toBeGreaterThan(650_000)

    const started = Date.now()
    const page = extractPage(html, 'https://losaromos.example/')
    expect(Date.now() - started).toBeLessThan(1500)

    expect(page.title).toBe('Ferretería Los Aromos')
    expect(page.text).toContain('## Taladro percutor modelo 1399')
    expect(page.text).toContain('- Potencia 1899 W')
    expect(page.text).not.toMatch(/window\.cards|margin:0/)
    expect(page.contacts.phones).toEqual(['+56225551234'])
    expect(page.contacts.emails).toEqual(['ventas@losaromos.example'])
    expect(page.structured).toContain('name: Ferretería Los Aromos')
    // Anchors are capped; the menu, which comes first, always makes it.
    expect(page.links.length).toBeLessThanOrEqual(1500)
    expect(page.links.slice(0, 2).map((l) => l.text)).toEqual(['Precios', 'Contacto'])
  })

  for (const [name, html] of Object.entries(cases)) {
    it(`finishes fast on ${name}`, () => {
      const started = Date.now()
      const page = extractPage(html, 'https://a.cl/')
      expect(Date.now() - started).toBeLessThan(1500)
      expect(page.links.length).toBeLessThanOrEqual(1500)
    })
  }
})

describe('rankLinks', () => {
  const page = extractPage(PAGE, 'https://www.dentalsur.cl/')
  const ranked = rankLinks(page.links, 'https://www.dentalsur.cl/')
  const paths = ranked.map((l) => new URL(l.url).pathname)

  it('keeps the pages a sales agent needs, offer and prices first', () => {
    expect(paths.slice(0, 2).sort()).toEqual(['/precios', '/tratamientos/'])
    expect(paths).toContain('/preguntas-frecuentes')
    expect(paths).toContain('/contacto')
  })

  it('drops the home page, files, account pages, blog posts and other sites', () => {
    expect(paths).not.toContain('/')
    expect(paths.join(' ')).not.toMatch(/pdf|mi-cuenta|blog|otro-sitio/)
    expect(ranked.every((l) => l.url.includes('dentalsur.cl'))).toBe(true)
  })

  it('prefers a section page over a deep page of the same topic', () => {
    expect(paths.indexOf('/tratamientos/')).toBeLessThan(
      paths.indexOf('/tratamientos/ortodoncia/invisible/adultos'),
    )
  })

  it('treats www and bare hosts as the same site', () => {
    const r = rankLinks(
      [{ url: 'https://dentalsur.cl/servicios', text: '' }],
      'https://www.dentalsur.cl/',
    )
    expect(r).toHaveLength(1)
  })

  it('matches on the link text when the path says nothing', () => {
    const r = rankLinks(
      [{ url: 'https://a.cl/p/123', text: 'Lista de precios' }],
      'https://a.cl/',
    )
    expect(r[0]?.topic).toBe('price')
  })

  it('returns nothing for a home address that is not a URL', () => {
    expect(rankLinks(page.links, 'no es url')).toEqual([])
  })
})
