import { describe, expect, it } from 'vitest'
import { createDemo, readOrder, totals } from './engine'

const now = async () => {}

describe.each(['completa', 'cliente'] as const)('demo %s', (view) => {
  it('covers the list: every order adds up, waits for a person, and goes in once', async () => {
    const demo = createDemo(view, now)
    await demo.cover()
    const by = (s: string) => demo.get().rows.filter((r) => r.status === s)
    expect(by('por_validar')).toHaveLength(6)
    expect(by('no_compra').map((r) => r.reason).sort()).toEqual(['Precio', 'Todavía tiene stock'])
    expect(by('persona').map((r) => r.reason)).toEqual(['Prefiere al vendedor'])
    // No permission, no message.
    expect(by('pendiente').map((r) => [r.permission, r.messages.length])).toEqual([[false, 0]])
    for (const r of by('por_validar')) expect(r.order!.netTotal).toBe(r.order!.lines.reduce((s, l) => s + l.netPrice * l.quantity, 0))

    const [first] = by('por_validar')
    await demo.validate(first.id)
    await demo.validate(first.id)
    const after = demo.get().rows.find((r) => r.id === first.id)!
    expect(after.status).toBe('en_erp')
    expect(after.order!.number).toMatch(/^\d+$/)
    expect(after.messages.filter((m) => m.text.includes(after.order!.number!))).toHaveLength(1)
    expect(totals(demo.get()).orders).toBe(6)
  })

  it('with direct writing on, the yes returns the ERP number and lowers the stock', async () => {
    const demo = createDemo(view, now)
    demo.setWrites(true)
    const id = demo.get().rows[0].id
    const [code, n] = demo.get().rows[0].usual[0]
    const stock = () => demo.get().products.find((p) => p.code === code)!.stock!
    const before = stock()
    await demo.open(id)
    await demo.say(id, 'lo de siempre')
    await demo.say(id, 'sí')
    expect(demo.get().rows[0].messages.at(-1)!.text).toMatch(/ingresado con el número \d+/)
    expect(stock()).toBe(before - n)
  })
})

it('changes an open quote, honours an opt-out and hands over what it does not know', async () => {
  const demo = createDemo('cliente', now)
  const last = (i: number) => demo.get().rows[i].messages.at(-1)!.text
  await demo.say('t1', '10 kilos de salchicha')
  await demo.say('t1', 'agrega 5 de butifarra')
  expect(demo.get().rows[0].order!.lines.map((l) => l.code).sort()).toEqual(['BUT-ORI', 'SAL-01'])
  await demo.say('t1', 'agrega 2 de salchicha')
  expect(demo.get().rows[0].order!.lines.find((l) => l.code === 'SAL-01')!.quantity).toBe(12)
  await demo.say('t1', 'mejor 4 de salchicha')
  expect(demo.get().rows[0].order!.lines.find((l) => l.code === 'SAL-01')!.quantity).toBe(4)
  await demo.say('t1', '¿cuánto vale la longaniza?')
  expect(last(0)).toContain('$5.600')
  await demo.say('t2', 'no me escriban más')
  expect(demo.get().rows[1].permission).toBe(false)
  await demo.say('t3', '¿me dan crédito a 60 días?')
  expect(demo.get().rows[2].status).toBe('persona')
})

it('readOrder', () => {
  expect(readOrder('mándame 10 kilos de salchicha y 2,5 de queso')).toEqual([
    { quantity: 10, what: 'kilos de salchicha' },
    { quantity: 2.5, what: 'de queso' },
  ])
  expect(readOrder('dos cajas de leche')[0].quantity).toBe(2)
  expect(readOrder('hola')).toEqual([])
})
