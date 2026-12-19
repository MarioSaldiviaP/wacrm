import { expect, it } from 'vitest'
import { funnelShares } from './flow-funnel'

it('measures every stage against the first, and survives an empty funnel', () => {
  const of = (...values: number[]) => funnelShares(values.map((value, i) => ({ key: `${i}`, label: '', value })))
  expect(of(8, 4, 1)).toEqual([1, 0.5, 0.125])
  expect(of(0, 0)).toEqual([0, 0])
  expect(of(2, 5)).toEqual([1, 1])
})
