import { describe, expect, it } from 'vitest'
import { type CallFigures, callReach, callStats, speakingTurns } from './stats'

const call = (p: Partial<CallFigures>): CallFigures => ({
  status: 'done',
  answered: true,
  interest: null,
  next_step: null,
  outcome: null,
  duration_secs: 60,
  cost_usd: '0.10',
  ...p,
})

describe('callStats', () => {
  it('leaves a ringing call out of the answer rate and sums text costs', () => {
    const silent = { answered: false, duration_secs: null, cost_usd: null }
    const s = callStats([
      call({ interest: 'high', next_step: 'x' }),
      call({ next_step: 'x', outcome: 'meeting' }),
      call({ ...silent, status: 'failed' }),
      call({ ...silent, status: 'started', answered: null }),
    ])
    expect(s).toMatchObject({ total: 4, ended: 3, answered: 2, interested: 1, minutes: 2, followUps: 1 })
    expect(s.costUsd).toBeCloseTo(0.2)
  })
})

describe('what the calls page draws', () => {
  it('drops each call at the furthest place it got to', () => {
    expect([
      call({ answered: false }),
      call({}),
      call({ interest: 'low' }),
      call({ interest: 'medium' }),
      call({ interest: 'high', accepts_whatsapp: true }),
    ].map(callReach)).toEqual([0, 1, 1, 2, 3])
  })

  it('gives every turn the time until the next one', () => {
    const turns = [{ role: 'agent', text: 'a', at: 0 }, { role: 'user', text: 'b', at: 5 }] as Parameters<typeof speakingTurns>[0]
    expect(speakingTurns(turns, 20).map((x) => x.seconds)).toEqual([5, 15])
    expect(speakingTurns(turns, null).map((x) => x.seconds)).toEqual([5, 1])
  })
})
