import { expect, it } from 'vitest'
import type { AutomationStep } from '@/types'
import { railStops } from './rail'

const step = (position: number, step_type: string, step_config: object, parent_step_id: string | null = null) =>
  ({ id: `${position}`, position, step_type, step_config, parent_step_id }) as unknown as AutomationStep

it('joins each action with the wait before it, in order and without branches', () => {
  const stops = railStops([
    step(2, 'wait', { amount: 1, unit: 'days' }),
    step(1, 'send_message', { text: 'Hola' }),
    step(0, 'wait', { amount: 3, unit: 'hours', from: 'start' }),
    step(0, 'add_tag', {}, 'x'),
  ])
  expect(stops.map((s) => [s.step.step_type, s.wait, s.detail])).toEqual([
    ['send_message', { amount: 3, unit: 'hours', fromStart: true }, 'Hola'],
    ['wait', { amount: 1, unit: 'days', fromStart: false }, undefined],
  ])
})
