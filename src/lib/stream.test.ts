import { describe, expect, it } from 'vitest'
import { MAX_LINES, MIX, needleOf, paceOf, perLine, processStrands, SAMPLES, STOPPED_MS, type Traveler } from './stream'

const who = (id: string, at: number, moving = true): Traveler => ({ id, name: id, at, moving, pace: 0.5 })
const endOf = (path: Float32Array) => [path[(SAMPLES - 1) * 2], path[(SAMPLES - 1) * 2 + 1]]

describe('processStrands', () => {
  const people = [who('a', 0), who('b', 0), who('c', 1), who('d', 2, false)]
  const strands = processStrands(people, 3, 900, 200)
  const byId = Object.fromEntries(strands.map((s) => [s.id, s]))

  it('drops everybody inside the column of their stage, in the order given', () => {
    const x = Object.fromEntries(strands.map((s) => [s.id, endOf(s.path)[0]]))
    expect(x.a).toBeLessThan(x.b)
    expect(x.b).toBeLessThan(300)
    expect(x.c).toBeGreaterThan(300)
    expect(x.c).toBeLessThan(600)
    expect(x.d).toBeGreaterThan(600)
    expect(new Set(strands.map((s) => endOf(s.path)[1])).size).toBe(1)
  })

  it('runs who goes further above, so no line crosses another', () => {
    const start = (id: string) => byId[id].path[1]
    expect(start('d')).toBeLessThan(start('c'))
    expect(start('c')).toBeLessThan(start('b'))
    expect(start('b')).toBeLessThan(start('a'))
  })

  it('keeps many people inside the box, each line standing for several', () => {
    const many = Array.from({ length: 1000 }, (_, i) => who(String(i), i % 3))
    const lines = processStrands(many, 3, 900, 200)
    expect(perLine(1000)).toBe(Math.ceil(1000 / MAX_LINES))
    expect(lines.length).toBeLessThanOrEqual(MAX_LINES)
    for (const l of lines) for (let i = 0; i < SAMPLES; i++) {
      expect(l.path[i * 2]).toBeLessThanOrEqual(900)
      expect(l.path[i * 2 + 1]).toBeGreaterThanOrEqual(0)
      expect(l.path[i * 2 + 1]).toBeLessThanOrEqual(200)
    }
  })

  it('leaves each way in from its own gate, and joins the current past them', () => {
    const from = [1, 0, 1, 0]
    const lines = processStrands(people.map((p, i) => ({ ...p, from: from[i] })), 3, 1100, 200, { width: 200, gates: 2 })
    for (const l of lines) {
      const gate = from[people.findIndex((p) => p.id === l.id)]
      expect(l.path[0]).toBe(200 - MIX)
      expect(Math.abs(l.path[1] - (gate ? 150 : 50))).toBeLessThan(5)
      // Past the ways in, everything is as without them.
      expect(endOf(l.path)[0]).toBeCloseTo(endOf(byId[l.id].path)[0] + 200, 3)
      expect(l.level).toBeGreaterThan(0)
      expect(l.level).toBeLessThan(1)
    }
    // Of one gate, who goes further leaves above.
    const y = (id: string) => lines.find((l) => l.id === id)!.path[1]
    expect(y('d')).toBeLessThan(y('b'))
    expect(y('c')).toBeLessThan(y('a'))
  })

  it('has nothing to draw without people or room', () => {
    expect(processStrands([], 3, 900, 200)).toEqual([])
    expect(processStrands(people, 3, 0, 200)).toEqual([])
    expect(processStrands([who('x', 9)], 3, 900, 200)).toEqual([])
  })
})

it('says where most people stopped', () => {
  expect(needleOf([who('a', 0, false), who('b', 2, false), who('c', 2, false), who('d', 1)])).toEqual({ at: 2, stopped: 2 })
  expect(needleOf([who('a', 0)])).toBeNull()
})

it('slows down to a stop in a week', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')
  expect(paceOf('2026-12-24T12:00:00Z', now)).toBe(1)
  expect(paceOf(new Date(now - STOPPED_MS / 2).toISOString(), now)).toBeCloseTo(0.5)
  expect(paceOf('2026-11-01T00:00:00Z', now)).toBe(0)
  expect(paceOf(null, now)).toBe(0)
})
