import { expect, it } from 'vitest'
import { funnelLayers, funnelShares } from './flow-funnel'

it('measures every stage against the first, and survives an empty funnel', () => {
  const of = (...values: number[]) => funnelShares(values.map((value, i) => ({ key: `${i}`, label: '', value })))
  expect(of(8, 4, 1)).toEqual([1, 0.5, 0.125])
  expect(of(0, 0)).toEqual([0, 0])
  expect(of(2, 5)).toEqual([1, 1])
})

it('is one body, made of what came by each way', () => {
  const part = (key: 'direct' | 'ad' | 'team', ...reached: number[]) => ({ key, media: [key], count: reached[0], reached, here: [], which: [], name: key, icon: () => null })
  const layers = funnelLayers([50, 10, 0], [{ parts: [part('direct', 30, 4, 0), part('ad', 10, 0, 0)] }, { parts: [part('team', 6, 5, 0)] }])
  // Four people nobody knows where they came from are part of it too.
  expect(layers.map((l) => [l.key, l.way])).toEqual([['direct', 0], ['ad', 0], ['team', 1], [null, 2]])
  const wide = (i: number) => layers.map((l) => Math.round((l.edges[i][1] - l.edges[i][0]) * 100) / 100)
  expect(wide(0).map((w) => Math.round((w / wide(0).reduce((a, b) => a + b)) * 50))).toEqual([30, 10, 6, 4])
  // Whoever goes no further ends in a point.
  expect(wide(1)[1]).toBe(0)
  expect(wide(2)).toEqual([0, 0, 0, 0])
  for (const i of [0, 1, 2]) {
    // They pile up in order around the middle, and never step on each other.
    layers.slice(1).forEach((l, k) => expect(l.edges[i][0]).toBeGreaterThanOrEqual(layers[k].edges[i][1]))
    expect(layers[0].edges[i][0] + layers[3].edges[i][1]).toBeCloseTo(100)
  }
  // Taken out of the pile, each one is as thick, and down the middle.
  const [alone] = funnelLayers([10, 0, 0], [{ parts: [part('ad', 10, 0, 0)] }], 50)
  expect(alone.edges[0][1] - alone.edges[0][0]).toBeCloseTo(wide(0)[1])
  expect(alone.edges[0][0] + alone.edges[0][1]).toBeCloseTo(100)
  // Without ways in, it is one layer.
  expect(funnelLayers([8, 2], []).map((l) => l.edges.map(([a, b]) => b - a))).toEqual([[52, 13]])
})
