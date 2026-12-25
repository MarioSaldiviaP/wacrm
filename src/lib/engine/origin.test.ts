import { describe, expect, it } from 'vitest'

import { bestWay, firstOrigin, originOf, sourcesOf, touchesOf, type Origin, type Reached } from './origin'

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 12)).toISOString()

describe('what brought somebody in', () => {
  it('is the first thing that reached them in the week before they wrote', () => {
    const touches = touchesOf({
      voice_calls: [{ started_at: day(20), scenario: 'Dejó su número en la feria' }],
      automation_logs: [{ created_at: day(21), automation: { name: 'Lista sin respuesta' } }],
      broadcast_recipients: [{ sent_at: day(10), replied_at: day(11), broadcast: { name: 'Vieja' } }],
    })
    // The campaign was two weeks ago, and what comes after they wrote doesn't count.
    expect(originOf([...touches, { key: 'team', at: day(23) }], day(22))).toEqual({ key: 'call', what: 'Dejó su número en la feria' })
    expect(originOf(touches, day(19))).toEqual({ key: 'direct' })
    expect(originOf([{ key: 'direct', at: day(19) }, ...touches], day(22))).toEqual({ key: 'direct' })
  })

  it('is what is known of them whenever something is', () => {
    const touches = (referral_source: Reached['referral_source']) => touchesOf({ referral_source, voice_calls: [{ started_at: day(21) }] })
    expect(originOf(touches({ source_type: 'ad', headline: 'Casa 4D en Concón' }), day(22))).toEqual({ key: 'ad', what: 'Casa 4D en Concón' })
    expect(originOf(touches({ medium: 'linkedin' }), day(22))).toEqual({ key: 'linkedin' })
  })

  it('counts a campaign only for whoever answered it', () => {
    const sent = { sent_at: day(20), broadcast: { name: 'Ruta de la semana' } }
    expect(originOf(touchesOf({ broadcast_recipients: [{ ...sent, replied_at: null }] }), day(21)).key).toBe('direct')
    expect(originOf(touchesOf({ broadcast_recipients: [{ ...sent, replied_at: day(21) }] }), day(21))).toEqual({ key: 'broadcast', what: 'Ruta de la semana' })
  })

  it('gathers them in three systems, and follows the medium put forward on its own', () => {
    const from: Record<string, Origin> = { a: { key: 'instagram', what: 'Casa' }, b: { key: 'instagram' }, c: { key: 'direct' }, d: { key: 'call' }, e: { key: 'direct' } }
    const steps = [
      { reached: ['a', 'b', 'c', 'd', 'e'], here: ['d'] },
      { reached: ['a', 'b', 'c'], here: ['b', 'c'] },
      { reached: ['a'], here: ['a'] },
    ]
    const short = (own?: 'instagram' | 'linkedin') =>
      sourcesOf(steps, (id) => from[id], own).map(({ key, count, reached, here, parts }) => ({ key, count, reached, here, parts: parts.map((p) => `${p.key} ${p.count}`) }))
    expect(short()).toEqual([
      { key: 'inbound', count: 4, reached: [4, 3, 1], here: [0, 2, 1], parts: ['instagram 2', 'direct 2'] },
      { key: 'outbound', count: 1, reached: [1, 0, 0], here: [1, 0, 0], parts: ['call 1'] },
    ])
    expect(short('instagram')).toEqual([
      { key: 'instagram', count: 2, reached: [2, 2, 1], here: [0, 1, 1], parts: ['instagram 2'] },
      { key: 'inbound', count: 2, reached: [2, 1, 0], here: [0, 1, 0], parts: ['direct 2'] },
      { key: 'outbound', count: 1, reached: [1, 0, 0], here: [1, 0, 0], parts: ['call 1'] },
    ])
    // Nobody has come through it yet: there is nothing to follow.
    expect(short('linkedin').map((s) => s.key)).toEqual(['inbound', 'outbound'])
    expect(sourcesOf(steps, (id) => from[id])[0].parts[0].which).toEqual([{ what: 'Casa', count: 1 }])
    expect(sourcesOf([], () => undefined)).toEqual([])
  })

  it('says which way brings the ones who go on', () => {
    const ways = [{ key: 'inbound' as const, reached: [40, 7, 2, 0] }, { key: 'outbound' as const, reached: [6, 4, 3, 0] }]
    expect(bestWay([46, 11, 5, 0], ways)).toEqual({ key: 'outbound', stage: 2, start: 6 / 46, end: 0.6 })
    // Too few got far to say, nobody stands out, or there is nobody.
    expect(bestWay([46, 2, 1], [{ key: 'outbound', reached: [6, 2, 1] }])).toBeNull()
    expect(bestWay([10, 5], [{ key: 'inbound', reached: [10, 5] }])).toBeNull()
    expect(bestWay([], [])).toBeNull()
  })

  it('goes back to the first time they wrote, or to whoever added them', () => {
    const chat = (opened: number, wrote: number | null) => ({ created_at: day(opened), first_inbound_at: wrote ? day(wrote) : null })
    expect(firstOrigin({ conversations: [chat(20, 20)] })).toEqual({ key: 'direct' })
    expect(firstOrigin({ conversations: [chat(19, 20)] })).toEqual({ key: 'team' })
    expect(firstOrigin({ conversations: [chat(23, 23), chat(20, 20)], voice_calls: [{ started_at: day(22) }] })).toEqual({ key: 'direct' })
    expect(firstOrigin({ conversations: [chat(20, null)], voice_calls: [{ started_at: day(22), scenario: 'Feria' }] })).toEqual({ key: 'call', what: 'Feria' })
    expect(firstOrigin({})).toEqual({ key: 'team' })
  })
})
