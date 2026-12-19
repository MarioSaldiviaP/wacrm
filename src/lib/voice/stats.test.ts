import { describe, expect, it } from 'vitest'
import { type CallFigures, callStats, callsPerDay, speakingTurns } from './stats'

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
  it('counts calls by local day, today last', () => {
    const now = new Date(2026, 11, 19, 10)
    const on = (day: number, hour: number) =>
      ({ started_at: new Date(2026, 11, day, hour).toISOString() }) as Parameters<typeof callsPerDay>[0][number]
    expect(callsPerDay([on(19, 0), on(19, 9), on(17, 23), on(1, 9)], 3, now)).toEqual([1, 0, 2])
  })

  it('gives every turn the time until the next one', () => {
    const turns = [{ role: 'agent', text: 'a', at: 0 }, { role: 'user', text: 'b', at: 5 }] as Parameters<typeof speakingTurns>[0]
    expect(speakingTurns(turns, 20).map((x) => x.seconds)).toEqual([5, 15])
    expect(speakingTurns(turns, null).map((x) => x.seconds)).toEqual([5, 1])
  })
})
