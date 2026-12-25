import { describe, expect, it, vi } from 'vitest'
import { phoneKey } from './phone'
import { createRandomAdapter } from './random'

const SETTINGS = { empresa: '01', rut: '76000000', tido: 'NVV', modalidad: 'WEB', bodega: 'B1' }
const ORDER = { reference: 'PW-1', customerCode: 'C1', lines: [{ code: 'LON', name: 'x', unit: 'kg', quantity: 2, netPrice: 10 }] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function adapter(answer: (url: string) => Response | Promise<Response>) {
  const fetcher = vi.fn(async (url: string, _init: { method: string; body?: string }) => answer(url))
  return { erp: createRandomAdapter('https://erp.test/', 'tok', SETTINGS, fetcher), fetcher }
}

describe('Random adapter', () => {
  it('joins prices, names and the stock of the chosen warehouse', async () => {
    const { erp } = adapter((url) => {
      if (url.includes('precios')) return json({ nombre: '01P', datos: [{ kopr: 'LON ', unidades: [{ nombre: 'KG', prunneto: [{ f: 5490 }] }] }, { kopr: 'SIN', unidades: [] }] })
      if (url.includes('productos')) return json({ data: [{ KOPR: 'LON', NOKOPR: 'LONGANIZA' }, { KOPR: 'SIN', NOKOPR: 'SIN PRECIO' }] })
      return json({ data: [{ KOPR: 'LON', KOBO: 'B1', STFI1: 7 }, { KOPR: 'LON', KOBO: 'B2', STFI1: 90 }] })
    })
    expect(await erp.catalog()).toEqual({ priceList: '01P', products: [{ code: 'LON', name: 'LONGANIZA', unit: 'KG', netPrice: 5490, stock: 7 }] })
  })

  it('joins the branches of a customer', async () => {
    const { erp } = adapter(() => json([{ KOEN: 'C1', NOKOEN: 'Uno', FOEN: '' }, { KOEN: 'C1', NOKOEN: 'Uno', FOEN: '+56 9 1234 5678' }]))
    expect(await erp.customers()).toEqual([{ code: 'C1', name: 'Uno', taxId: null, phone: '912345678', priceLists: [] }])
  })

  it('checks without writing, and sends no price', async () => {
    const { erp, fetcher } = adapter(() => json({ ok: true }))
    await erp.check(ORDER)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toContain('dryRun=true')
    expect(init.body).not.toContain('10')
    expect(JSON.parse(init.body!).datos.lineas).toEqual([{ cantidad: 2, codigoProducto: 'LON' }])
  })

  it('tells a refusal from a lost answer', async () => {
    const kind = async (answer: () => Response | Promise<Response>) => adapter(answer).erp.create(ORDER).then((r) => r.number, (e) => e.kind)
    expect(await kind(() => json({ numero: '48211' }, 201))).toBe('48211')
    expect(await kind(() => json({ message: 'Entidad bloqueada', errorId: 'x' }, 400))).toBe('rejected')
    expect(await kind(() => json({}, 401))).toBe('rejected')
    expect(await kind(() => json({ message: 'boom' }, 500))).toBe('unknown')
    expect(await kind(() => new Response('<html>', { status: 200 }))).toBe('unknown')
    expect(await kind(() => json({}, 201))).toBe('unknown')
    expect(await kind(() => Promise.reject(new Error('timeout')))).toBe('unknown')
  })
})

it('phoneKey reads the ways a Chilean number is written', () => {
  for (const p of ['+56 9 1234 5678', '912345678', '9-1234-5678', '56912345678', '0912345678']) expect(phoneKey(p)).toBe('912345678')
  for (const p of ['12345678', '', null, '5491122334455']) expect(phoneKey(p)).toBeNull()
})
