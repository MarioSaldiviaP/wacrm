import { describe, expect, it } from 'vitest'

import { INDUSTRIES } from './industries'
import { playOrders } from './live'
import { demoErp } from './world'
import { WORLDS } from './worlds'

const live = INDUSTRIES.filter((i) => 'live' in i)

describe('orders that come in while a demo is watched', () => {
  it('is offered where there is one to play', () => {
    expect(live.map((i) => i.id)).toEqual(INDUSTRIES.filter((i) => WORLDS[i.id].live).map((i) => i.id))
  })

  it('shows one that gets in by itself and one that a person has to see', async () => {
    const { beats } = await playOrders(WORLDS.ferreteria)
    const said = beats.filter((b) => b.who === 'b')
    expect(said.map((b) => b.order?.status)).toEqual([undefined, 'quoted', 'created', 'rejected'])
    // There are 90 rolls of the 100 asked for.
    expect(said[0].text).toContain('me quedan 90 rollos')
    // From 50 rolls on they pay less than on the list.
    expect(said[1].text).toContain('90 rollos de cinta reflectante 50 m, a $10.900')
    expect(said[1].text).toContain('Total $1.145.700 más IVA, con tu precio por cantidad')
    expect(said[2].text).toContain(said[2].order!.number!)
    expect(said[2].order!.reference).toBe(said[1].order!.reference)
    // 410.550 with tax, and 220.000 left. The customer isn't told that.
    expect(said[3].order!.error).toMatch(/410\.550.*220\.000/)
    expect(said[3].text).not.toMatch(/\$|crédito/)
    expect(beats.filter((b) => b.alert)).toEqual([said[3]])
    expect(said[3].alert!.body).toContain(said[3].order!.error!)
  })

  it.each(live.map((i) => i.id))('%s: the panel says what SAP says once the orders are in', async (id) => {
    const world = WORLDS[id]
    const { beats, erp } = await playOrders(world)
    const placed = beats.flatMap((b) => (b.order?.status === 'created' ? [b.order] : [])).reverse()
    expect(placed.length).toBeGreaterThan(0)
    const { products } = await erp.catalog()
    for (const phone of new Set(beats.map((b) => b.phone))) {
      const panel = demoErp(world, phone, placed)!
      expect(await erp.credit(panel.code)).toEqual(panel.credit)
      for (const item of panel.usual) expect(products.find((p) => p.code === item.code)!.stock).toBe(item.stock)
    }
    const { phone } = beats.find((b) => b.order === placed[0])!
    expect(demoErp(world, phone, placed)).toMatchObject({ document: `Orden ${placed[0].number}`, total: Math.round(placed[0].netTotal * 1.19) })
  })
})
