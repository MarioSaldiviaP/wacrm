import { expect, it } from 'vitest'
import { bodyOf, funnelShares } from './flow-funnel'

it('measures every stage against the first, and survives an empty funnel', () => {
  expect(funnelShares([8, 4, 1])).toEqual([1, 0.5, 0.125])
  expect(funnelShares([0, 0])).toEqual([0, 0])
  expect(funnelShares([2, 5])).toEqual([1, 1])
})

it('is one body from end to end, the same shape whatever its figures', () => {
  // Down to half at the second stage, and that wide to the end.
  expect(bodyOf([20, 10])).toBe('M0 30C50 30 50 40 100 40C150 40 150 40 200 40V60C150 60 150 60 100 60C50 60 50 70 0 70Z')
  // Only its figures change, so one flows into the other.
  expect(bodyOf([1, 2, 3]).replace(/[\d.]+/g, '')).toBe(bodyOf([30, 20, 0.7]).replace(/[\d.]+/g, ''))
})
