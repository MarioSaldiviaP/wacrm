import { describe, expect, it } from 'vitest'
import { createDesk } from './desk'
import { memoryChat } from './memory'
import { createSapB1Adapter, type SapB1Settings } from './sap-b1'
import { createSapSim, type SapItem, type SapSeed } from './sap-b1-sim'
import type { ErpFetch } from './types'

const URL_BASE = 'https://sap.test:50000'
const item = (code: string, over: Partial<SapItem> = {}): SapItem => ({ code, name: `Perno ${code}`, unit: 'unidad', prices: { 1: 100 }, stock: { '01': 1 }, ...over })

interface Over {
  settings?: Partial<SapB1Settings>
  password?: string
  seed?: (s: SapSeed) => void
  /** Stands between the adapter and SAP. */
  wire?: (sap: ErpFetch) => ErpFetch
}

function setup(over: Over = {}) {
  let clock = Date.parse('2026-12-22T12:00:00Z')
  const seed: SapSeed = {
    companyDb: 'SBO_PRUEBA',
    user: 'crm',
    password: 'clave-inventada',
    firstDocNum: 9001,
    now: () => clock,
    items: [
      item('TOR', { name: 'Tornillo Galvanizado', unit: 'caja', prices: { 1: 5000, 2: 4500 }, stock: { '01': 300, '02': 40 } }),
      item('PIN', { name: 'Pintura Blanca', unit: 'galón', prices: { 1: 12990 }, stock: { '01': 20 } }),
      item('VIE', { name: 'Tornillo Antiguo', frozen: true }),
    ],
    partners: [
      {
        code: 'C1', name: 'Ferretería Uno', taxId: '76000000-5', phone: '+56 9 1234 5678', priceList: 2,
        creditLimit: 1_000_000, balance: 200_000, special: [{ item: 'TOR', price: 4000, from: 100 }],
      },
      { code: 'C2', name: 'Ferretería Dos', priceList: 1 },
      { code: 'C3', name: 'Ferretería Tres', priceList: 1, frozen: true },
    ],
  }
  over.seed?.(seed)
  const sim = createSapSim(seed)
  const erp = createSapB1Adapter(
    URL_BASE,
    over.password ?? seed.password,
    { companyDb: seed.companyDb, user: seed.user, ...over.settings },
    over.wire?.(sim.fetcher) ?? sim.fetcher,
  )
  const asked = (path: string) => sim.log.filter((r) => r.path.startsWith(path))
  return { seed, sim, erp, asked, now: () => clock, pass: (ms: number) => (clock += ms) }
}
const order = (customerCode: string, netPrice: number, quantity = 10, reference = 'PW-1') => ({
  reference, customerCode, lines: [{ code: 'TOR', name: 'x', unit: 'caja', quantity, netPrice }],
})
const failure = (p: Promise<unknown>) => p.then(() => null, (e) => ({ kind: e.kind, message: e.message }))

describe('SAP Business One adapter', () => {
  it('lists what sells, page by page, with the list and the warehouse it was told', async () => {
    const s = setup({ settings: { warehouse: '01', priceList: 2 }, seed: ({ items }) => items.push(...Array.from({ length: 450 }, (_, i) => item(`X${i}`))) })
    const { priceList, products } = await s.erp.catalog()
    expect(priceList).toBe('2')
    expect(products).toHaveLength(452)
    expect(new Set(products.map((p) => p.code)).size).toBe(452)
    expect(products.slice(0, 2)).toEqual([
      { code: 'TOR', name: 'Tornillo Galvanizado', unit: 'caja', netPrice: 4500, stock: 300 },
      { code: 'PIN', name: 'Pintura Blanca', unit: 'galón', netPrice: 0, stock: 20 },
    ])
    expect(s.asked('/Items')).toHaveLength(3)
  })

  it('counts stock in sales units, and never shows dollars as pesos', async () => {
    const s = setup({
      seed: ({ items }) => items.push(item('DOC', { perUnit: 12, stock: { '01': 30 } }), item('FLE', { stock: undefined }), item('USD', { currency: 'USD' })),
    })
    const { products } = await s.erp.catalog()
    expect(products.map((p) => [p.code, p.netPrice, p.stock])).toEqual([
      ['TOR', 5000, 340], ['PIN', 12990, 20], ['DOC', 100, 2.5], ['FLE', 100, null], ['USD', 0, 1],
    ])
    expect(await s.erp.prices('C2', [{ code: 'USD', quantity: 1 }])).toEqual([0])
  })

  it('reads the active customers', async () => {
    expect(await setup().erp.customers()).toEqual([
      { code: 'C1', name: 'Ferretería Uno', taxId: '76000000-5', phone: '912345678', priceLists: ['2'] },
      { code: 'C2', name: 'Ferretería Dos', taxId: null, phone: null, priceLists: ['1'] },
    ])
  })

  it('asks what each customer pays: their list, or their own price from a quantity on', async () => {
    const { erp } = setup()
    const items = [{ code: 'TOR', quantity: 99 }, { code: 'TOR', quantity: 100 }, { code: 'PIN', quantity: 1 }]
    expect(await erp.prices('C1', items)).toEqual([4500, 4000, 0])
    expect(await erp.prices('C2', items)).toEqual([5000, 5000, 12990])
  })

  it('logs in once for everything, and once more when the session expired', async () => {
    const s = setup()
    await Promise.all([s.erp.catalog(), s.erp.customers()])
    expect(s.asked('/Login')).toHaveLength(1)
    s.pass(31 * 60_000)
    expect((await s.erp.create(order('C2', 5000))).number).toBe('9001')
    expect(s.asked('/Login')).toHaveLength(2)
    expect(s.asked('/Login')[0].body).toEqual({ CompanyDB: 'SBO_PRUEBA', UserName: 'crm', Password: '•••' })
  })

  it('a wrong password is a refusal, not a loop, and is not remembered', async () => {
    const s = setup({ password: 'otra' })
    expect(await failure(s.erp.customers())).toMatchObject({ kind: 'rejected' })
    expect(s.sim.log).toHaveLength(1)
    s.seed.password = 'otra'
    expect(await s.erp.customers()).toHaveLength(2)
  })

  it('follows a paging link without ever leaving its own address', async () => {
    const sent: { url: string; cookie?: string }[] = []
    const s = setup({
      seed: ({ items }) => items.push(...Array.from({ length: 250 }, (_, i) => item(`X${i}`))),
      wire: (sap) => async (url, init) => {
        sent.push({ url, cookie: init.headers.Cookie })
        const answer = await sap(url, init)
        const text = await answer.text()
        return new Response(text.replace('"@odata.nextLink":"', '"@odata.nextLink":"https://other.test/b1s/v2/'), { headers: answer.headers })
      },
    })
    expect((await s.erp.catalog()).products).toHaveLength(252)
    expect(sent.every((r) => r.url.startsWith(`${URL_BASE}/b1s/v2/`))).toBe(true)
    expect(sent.at(-1)).toMatchObject({ url: expect.stringContaining('$skip=200'), cookie: 'B1SESSION=sim-1; ROUTEID=.node1' })
  })

  it('checks without writing, and says why not', async () => {
    const s = setup()
    await s.erp.check(order('C1', 4500))
    expect(await failure(s.erp.check(order('C3', 5000)))).toMatchObject({ kind: 'rejected', message: expect.stringContaining('inactivo') })
    // 200 × 4.000 plus tax is 952.000, and 800.000 are left.
    expect(await failure(s.erp.check(order('C1', 4000, 200)))).toMatchObject({ kind: 'rejected', message: expect.stringMatching(/952\.000.*800\.000/) })
    // SAP would charge another price than the one shown.
    expect(await failure(s.erp.check(order('C2', 4500)))).toMatchObject({ kind: 'rejected', message: expect.stringMatching(/50\.000.*45\.000/) })
    // The credit may be gone since it was checked: creating looks again.
    expect(await failure(s.erp.create(order('C1', 4000, 200)))).toMatchObject({ kind: 'rejected', message: expect.stringContaining('de crédito') })
    expect(s.sim.orders).toEqual([])
  })

  it('writes the order with our reference and no price, and stock and credit move', async () => {
    const s = setup({ settings: { warehouse: '02', deliveryDays: 3 } })
    expect(await s.erp.create(order('C1', 4500))).toEqual({ number: '9001' })
    const [sent] = s.sim.log.filter((r) => r.method === 'POST' && r.path === '/Orders')
    expect(sent.body).toEqual({
      CardCode: 'C1', NumAtCard: 'PW-1', Comments: 'Pedido por WhatsApp PW-1', DocDueDate: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
      DocumentLines: [{ ItemCode: 'TOR', Quantity: 10, WarehouseCode: '02' }],
    })
    expect(await s.erp.credit('C1')).toEqual({ used: 200_000 + 53_550, limit: 1_000_000 })
    expect(await s.erp.credit('C2')).toEqual({ used: 0, limit: null })
    expect((await s.erp.catalog()).products[0].stock).toBe(30)
    expect((await s.erp.create(order('C1', 4500, 10, 'PW-2'))).number).toBe('9002')
  })

  it('never writes the same reference twice, even when the answer got lost', async () => {
    const s = setup()
    s.sim.loseNextAnswer()
    expect(await s.erp.create(order('C1', 4500))).toEqual({ number: '9001' })
    expect(await s.erp.create(order('C1', 4500))).toEqual({ number: '9001' })
    expect(s.sim.orders).toHaveLength(1)
  })

  it('two orders at once that only fit one by one: SAP keeps one', async () => {
    const s = setup()
    const both = await Promise.all([failure(s.erp.create(order('C1', 4000, 100, 'PW-1'))), failure(s.erp.create(order('C1', 4000, 100, 'PW-2')))])
    expect(both).toEqual([null, expect.objectContaining({ kind: 'rejected' })])
    expect(s.sim.orders).toHaveLength(1)
  })

  it.each<[string, () => Response | Promise<Response>]>([
    ['a timeout', () => Promise.reject(new Error('timeout'))],
    ['a server error', () => Response.json({ error: { code: '-1', message: 'boom' } }, { status: 500 })],
    ['something unreadable', () => new Response('<html>')],
    ['no number', () => Response.json({}, { status: 201 })],
    ['a draft waiting for approval', () => Response.json({ error: { code: '-2028', message: 'No matching records found (ODBC -2028)' } }, { status: 404 })],
  ])('%s and no such order: nobody knows', async (_, answer) => {
    const s = setup({ wire: (sap) => async (url, init) => (init.method === 'POST' && url.endsWith('/Orders') ? answer() : sap(url, init)) })
    expect(await failure(s.erp.create(order('C1', 4500)))).toMatchObject({ kind: 'unknown' })
    expect(s.asked('/Orders?')).toHaveLength(2)
  })

  it('writes nothing while it cannot tell whether the order is already in', async () => {
    const s = setup({ wire: (sap) => async (url, init) => (url.includes('/Orders?') ? Response.json({}) : sap(url, init)) })
    expect(await failure(s.erp.create(order('C1', 4500)))).toMatchObject({ kind: 'unknown' })
    expect(s.sim.orders).toEqual([])
  })
})

describe('order desk over SAP', () => {
  async function chatWith(code: string, over: Over = {}) {
    const s = setup(over)
    const [{ products, priceList }, customers] = [await s.erp.catalog(), await s.erp.customers()]
    const chat = memoryChat({ customer: customers.find((c) => c.code === code)!, products, priceList, now: s.now })
    const say = () => (s.pass(5000), chat.heard())
    return { ...s, chat, say, desk: createDesk(chat.store, s.erp, { writes: true, now: s.now }) }
  }

  it('gives each customer their own price, and the one of the quantity they want', async () => {
    const s = await chatWith('C1')
    const found = await s.desk.find('tornillos')
    expect(found.products?.map((p) => [p.code, p.netPrice])).toEqual([['TOR', 4500]])
    expect((await s.desk.find('pintura')).text).toContain('sin precio')
    expect((await s.desk.quote([{ code: 'TOR', quantity: 10 }])).order?.netTotal).toBe(45_000)
    expect((await s.desk.quote([{ code: 'TOR', quantity: 100 }])).order?.netTotal).toBe(400_000)
    expect((await s.desk.quote([{ code: 'PIN', quantity: 1 }])).code).toBe('bad_lines')
  })

  it('an order over the credit goes to a person, and nothing is written', async () => {
    const s = await chatWith('C1')
    const r = await s.desk.quote([{ code: 'TOR', quantity: 200 }])
    expect(r.code).toBe('rejected')
    expect(r.text).not.toMatch(/crédito/i)
    expect(s.chat.alerts[0]).toContain('de crédito')
    expect(s.sim.orders).toEqual([])
    expect(s.chat.orders).toMatchObject([{ status: 'rejected', number: null, error: expect.stringContaining('de crédito') }])
  })

  it('yes twice writes one order', async () => {
    const s = await chatWith('C1')
    const { order } = await s.desk.quote([{ code: 'TOR', quantity: 100 }])
    s.say()
    const both = await Promise.all([s.desk.confirm(), s.desk.confirm()])
    expect(both.map((r) => r.code).sort()).toEqual(['already', 'created'])
    expect(s.sim.orders.map((o) => [o.DocNum, o.NumAtCard, o.DocTotal])).toEqual([[9001, order!.reference, 476_000]])
  })

  it('a lost answer finds the order instead of repeating it', async () => {
    const s = await chatWith('C2')
    await s.desk.quote([{ code: 'PIN', quantity: 2 }])
    s.say()
    s.sim.loseNextAnswer()
    const r = await s.desk.confirm()
    expect([r.code, r.order?.number]).toEqual(['created', '9001'])
    expect(s.sim.orders).toHaveLength(1)
  })

  it('an order SAP left for approval is told to the team, and no other is taken', async () => {
    const draft = async () => Response.json({ error: { code: '-2028', message: 'No matching records found (ODBC -2028)' } }, { status: 404 })
    const s = await chatWith('C1', { wire: (sap) => (url, init) => (init.method === 'POST' && url.endsWith('/Orders') ? draft() : sap(url, init)) })
    await s.desk.quote([{ code: 'TOR', quantity: 10 }])
    s.say()
    expect((await s.desk.confirm()).code).toBe('erp_down')
    expect(s.chat.alerts.at(-1)).toContain('borrador')
    expect((await s.desk.quote([{ code: 'TOR', quantity: 10 }])).code).toBe('pending')
  })

  it('a price that moved in SAP since the quote stops the yes', async () => {
    const s = await chatWith('C1')
    await s.desk.quote([{ code: 'TOR', quantity: 10 }])
    s.seed.items[0].prices[2] = 4700
    s.say()
    expect((await s.desk.confirm()).code).toBe('price_changed')
    expect(s.sim.orders).toEqual([])
  })

  it('with SAP down gives no price, and a yes can wait for it', async () => {
    let down = false
    const noWay = new TypeError('fetch failed', { cause: new Error('self-signed certificate') })
    const s = await chatWith('C1', { wire: (sap) => async (url, init) => (down ? Promise.reject(noWay) : sap(url, init)) })
    await s.desk.quote([{ code: 'TOR', quantity: 10 }])
    s.say()
    down = true
    const found = await s.desk.find('tornillo')
    expect([found.code, /\$/.test(found.text)]).toEqual(['erp_down', false])
    expect((await s.desk.confirm()).code).toBe('erp_down')
    expect(s.chat.alerts).toEqual([expect.stringContaining('self-signed certificate'), expect.stringContaining('Ferretería Uno')])
    down = false
    expect((await s.desk.confirm()).code).toBe('created')
  })

  it('SAP going quiet before the order was sent leaves nothing behind, and the chat goes on', async () => {
    let quiet = false
    const s = await chatWith('C1', { wire: (sap) => async (url, init) => (quiet && url.endsWith('_Preview') ? Promise.reject(new Error('timeout')) : sap(url, init)) })
    await s.desk.quote([{ code: 'TOR', quantity: 10 }])
    s.say()
    quiet = true
    expect((await s.desk.confirm()).code).toBe('rejected')
    quiet = false
    expect((await s.desk.quote([{ code: 'TOR', quantity: 10 }])).code).toBe('quoted')
    expect(s.sim.orders).toEqual([])
  })
})
