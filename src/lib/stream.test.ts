import { describe, expect, it } from 'vitest'
import { GATE, HUB, MAX_LINES, needleOf, OUT, paceOf, perLine, processStrands, SAMPLES, STOPPED_MS, type Traveler } from './stream'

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

  describe('with the ways in', () => {
    const [w, h, width] = [1100, 300, 200]
    const all = [...people, who('e', 1), who('gone', OUT, false), who('left', OUT, false)].map((p, i) => ({ ...p, from: i % 2 }))
    const lines = processStrands(all, 3, w, h, { width, gates: [60, 200] })
    const line = (id: string) => lines.find((l) => l.id === id)!
    /** How high a line runs at an x of the box. */
    const at = (id: string, x: number) => {
      const { path } = line(id)
      let i = 0
      while (i < SAMPLES - 2 && path[(i + 1) * 2] < x) i++
      const k = (x - path[i * 2]) / (path[i * 2 + 2] - path[i * 2] || 1)
      return path[i * 2 + 1] + (path[i * 2 + 3] - path[i * 2 + 1]) * k
    }
    const hub = [width * HUB.x, h * HUB.y]

    it('leaves each one from its own gate, and goes through the agent', () => {
      expect(lines).toHaveLength(all.length)
      for (const p of all) {
        const { path } = line(p.id)
        expect(path[0]).toBeCloseTo(width * GATE)
        expect(Math.abs(path[1] - [60, 200][p.from])).toBeLessThan(5)
        // The agent stands on a plate that wide.
        const near = Array.from({ length: SAMPLES }, (_, i) => Math.hypot(path[i * 2] - hub[0], path[i * 2 + 1] - hub[1]))
        expect(Math.min(...near)).toBeLessThan(16)
      }
    })

    it('drops the ones on their way where they fall without them', () => {
      for (const p of people) expect(endOf(line(p.id).path)[0]).toBeCloseTo(endOf(byId[p.id].path)[0] + width, 3)
    })

    it('takes down from the agent whoever left the path', () => {
      for (const id of ['gone', 'left']) {
        const [x, y] = endOf(line(id).path)
        expect(line(id).out).toBe(true)
        expect([x, y]).toEqual([hub[0], h])
        // The current brings them as far as the plate the agent stands on.
        expect(Math.abs(line(id).path[Math.round(line(id).level * (SAMPLES - 1)) * 2 + 1] - hub[1])).toBeLessThan(16)
      }
      // One thread, that opens to both sides.
      expect(line('gone').fan).toBe(-line('left').fan)
      expect(line('gone').fan).toBeLessThan(0)
    })

    it('never crosses the ones that go on, nor leaves the box', () => {
      for (const x of [170, 200, 260, 330, 420, 500]) {
        expect(at('d', x)).toBeLessThan(at('e', x))
        expect(at('e', x)).toBeLessThan(at('c', x))
      }
      for (const l of lines) for (let i = 0; i < SAMPLES; i++) {
        expect(l.path[i * 2 + 1]).toBeGreaterThanOrEqual(0)
        expect(l.path[i * 2 + 1]).toBeLessThanOrEqual(h)
      }
    })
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
