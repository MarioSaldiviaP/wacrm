import { describe, expect, it, vi } from 'vitest'
import { CATALOG_MAX_AGE_MS, createDesk, QUOTE_MAX_AGE_MS } from './desk'
import { memoryChat, memoryErp } from './memory'
import { ErpError, type ErpCustomer, type ErpProduct } from './types'

const CUSTOMER: ErpCustomer = { code: 'C1', name: 'Almacén Uno', taxId: null, phone: '912345678', priceLists: ['01P'] }

function setup(over: { customer?: ErpCustomer | null; writes?: boolean; syncedAgo?: number } = {}) {
  let clock = Date.parse('2026-12-22T12:00:00Z')
  const products: ErpProduct[] = [
    { code: 'LON', name: 'LONGANIZA Tradicional', unit: 'kg', netPrice: 5490, stock: 40 },
    { code: 'JAM', name: 'Jamón Sándwich', unit: 'kg', netPrice: 6200, stock: null },
  ]
  const chat = memoryChat({
    customer: over.customer === undefined ? CUSTOMER : over.customer,
    products,
    priceList: '01P',
    now: () => clock,
    syncedAt: () => new Date(clock - (over.syncedAgo ?? 0)).toISOString(),
  })
  const erp = memoryErp(products)
  const create = vi.spyOn(erp, 'create')
  const desk = createDesk(chat.store, erp, { writes: over.writes ?? true, now: () => clock })
  const say = () => ((clock += 5000), chat.heard())
  return { desk, chat, erp, create, products, say, pass: (ms: number) => (clock += ms) }
}
const ITEMS = [{ code: 'LON', quantity: 10 }, { code: 'JAM', quantity: 2.5 }]

describe('order desk', () => {
  it('finds without accents or plurals, and quotes with the ERP price', async () => {
    const s = setup()
    expect((await s.desk.find('longanizas')).products?.[0].code).toBe('LON')
    expect((await s.desk.find('jamon')).products?.[0].code).toBe('JAM')
    const q = await s.desk.quote(ITEMS)
    expect(q.order?.netTotal).toBe(5490 * 10 + 6200 * 2.5)
    expect(q.text).toContain('$70.400')
  })

  it('writes one order, once, only after the customer answered', async () => {
    const s = setup()
    await s.desk.quote(ITEMS)
    expect((await s.desk.confirm()).code).toBe('not_confirmed')
    s.say()
    const both = await Promise.all([s.desk.confirm(), s.desk.confirm()])
    expect(both.map((r) => r.code).sort()).toEqual(['already', 'created'])
    expect((await s.desk.confirm()).code).toBe('already')
    expect(s.create).toHaveBeenCalledTimes(1)
  })

  it('with writing off, leaves the order for a person and never calls the ERP', async () => {
    const s = setup({ writes: false })
    await s.desk.quote(ITEMS)
    s.say()
    expect((await s.desk.confirm()).code).toBe('received')
    expect((await s.desk.confirm()).code).toBe('already')
    expect(s.create).not.toHaveBeenCalled()
    expect(s.chat.alerts[0]).toContain('por validar')
  })

  it('no answer from the ERP: the order is never repeated', async () => {
    const s = setup()
    s.create.mockRejectedValueOnce(new ErpError('unknown', 'timeout'))
    await s.desk.quote(ITEMS)
    s.say()
    expect((await s.desk.confirm()).code).toBe('erp_down')
    s.say()
    expect((await s.desk.confirm()).code).toBe('pending')
    expect((await s.desk.quote(ITEMS)).code).toBe('pending')
    expect(s.create).toHaveBeenCalledTimes(1)
  })

  it('a refusal can be quoted again', async () => {
    const s = setup()
    s.create.mockRejectedValueOnce(new ErpError('rejected', 'cliente bloqueado'))
    await s.desk.quote(ITEMS)
    s.say()
    const r = await s.desk.confirm()
    expect(r.code).toBe('rejected')
    expect(r.text).not.toContain('bloqueado')
    expect((await s.desk.quote(ITEMS)).code).toBe('quoted')
  })

  it('a price that moved, an old quote or an old catalogue stop the order', async () => {
    const moved = setup()
    await moved.desk.quote(ITEMS)
    moved.products[0].netPrice = 5990
    moved.say()
    expect((await moved.desk.confirm()).code).toBe('price_changed')

    const old = setup()
    await old.desk.quote(ITEMS)
    old.pass(QUOTE_MAX_AGE_MS + 1)
    old.say()
    expect((await old.desk.confirm()).code).toBe('expired')

    expect((await setup({ syncedAgo: CATALOG_MAX_AGE_MS + 1 }).desk.find('jamon')).code).toBe('stale')
  })

  it('gives no price to a stranger or to a customer on another list', async () => {
    const stranger = await setup({ customer: null }).desk.find('longaniza')
    expect(stranger.code).toBe('no_customer')
    expect(stranger.text).not.toMatch(/\$/)
    expect((await setup({ customer: { ...CUSTOMER, priceLists: ['02P'] } }).desk.quote(ITEMS)).code).toBe('other_list')
  })

  it('refuses bad quantities, unknown codes and more than the stock', async () => {
    const { desk } = setup()
    for (const quantity of [0, -1, NaN, Infinity]) expect((await desk.quote([{ code: 'LON', quantity }])).code).toBe('bad_lines')
    expect((await desk.quote([{ code: 'NOPE', quantity: 1 }])).code).toBe('bad_lines')
    expect((await desk.quote([])).code).toBe('bad_lines')
    // The same product twice counts together.
    expect((await desk.quote([{ code: 'LON', quantity: 25 }, { code: 'LON', quantity: 25 }])).code).toBe('no_stock')
  })
})
