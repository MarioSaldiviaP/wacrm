import { describe, expect, it } from 'vitest'

import { calendarHref, missingOf, momentAt, MOMENTS, reachOf, readSheet } from './sheet'

describe('readSheet', () => {
  it('draws something out of anything', () => {
    for (const raw of [null, 7, 'x', [], {}, { stages: 'x', call: [], people: [null], steps: [{}], questions: [{ text: 'a', options: ['only one'] }] }]) {
      const s = readSheet(raw)
      expect(s.moments).toHaveLength(MOMENTS.length)
      expect([s.stages, s.people, s.steps, s.questions]).toEqual([[], [], [], []])
    }
  })
  it('knows only the demos there are', () => {
    expect(['corredora', 'otra', undefined].map((world) => readSheet({ world }).world)).toEqual(['corredora', undefined, undefined])
  })
  it('wears only a brand there is', () => {
    expect(['bossmaker-wsp', 'otra', undefined].map((brand) => readSheet({ brand }).brand)).toEqual(['bossmaker-wsp', undefined, undefined])
  })
  it('keeps every number inside what it points to', () => {
    const s = readSheet({
      call: { seconds: 100, turns: [{ role: 'user', text: 'hola', at: 900 }], peaks: [-4, 200, 'x'] },
      moments: [0, 20, 10, 999, null, 50],
      stages: [{ name: 'A', at: 14.26, by: 'nobody' }, { name: 'B' }, { name: '' }],
      people: [{ name: 'Ana', at: 9, then: 0 }, { name: 'Luis', at: 0, then: -3 }],
    })
    expect(s.call.turns[0].at).toBe(100)
    expect(s.call.peaks).toEqual([0, 99, 0])
    expect(s.moments).toEqual([0, 20, 20, 100, 100, 100])
    expect(s.stages.map((x) => [x.name, x.at, x.by, x.ready])).toEqual([['A', 14.3, 'team', false], ['B', undefined, 'team', false]])
    // Nobody goes back.
    expect(s.people.map((p) => [p.at, p.then])).toEqual([[1, 1], [0, 0]])
  })
})

it('says what somebody still has to tell us to be a user', () => {
  const known = { name: 'Ana', job: null, phone: '', email: 'ana@ejemplo.cl' }
  expect(missingOf(known)).toEqual(['job', 'phone'])
  expect(missingOf({ ...known, job: 'Gerenta', phone: '+56 9 0000 0000' })).toEqual([])
})

it('knows the moment of a second', () => {
  expect([0, 14, 15, 80].map((s) => momentAt([0, 15, 58, 94, 112, 187], s))).toEqual([0, 0, 1, 2])
})

it('writes the meeting in the calendar in universal time', () => {
  const url = new URL(calendarHref('Reunión', '2026-12-31T10:00:00-03:00', 30))
  expect(url.searchParams.get('dates')).toBe('20261231T130000Z/20261231T133000Z')
})

it('places a reader as far as they got', () => {
  const did = (...kinds: string[]) => reachOf(kinds.map((kind) => ({ kind })))
  expect([did(), did('pin'), did('pin', 'entered'), did('entered', 'listened'), did('entered', 'demo'), did('entered', 'shared'), did('answered', 'entered'), did('wants', 'pin')]).toEqual([0, 0, 1, 2, 3, 4, 5, 5])
})
