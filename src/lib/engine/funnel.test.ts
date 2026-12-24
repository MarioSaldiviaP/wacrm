import { describe, expect, it } from 'vitest'
import { biggestLeak, clientFunnel, stepHref, type FunnelMessage } from './funnel'

const stages = ['Nuevo', 'Por reactivar', 'Tibio', 'Demo', 'Cliente', 'Frío'].map((name) => ({ id: name, name }))
let minute = 0
const says = (contactId: string, ...who: ('client' | 'us')[]): FunnelMessage[] =>
  who.map((w) => ({ contactId, conversationId: `c-${contactId}`, name: contactId, fromClient: w === 'client', at: new Date(2026, 0, 1, 0, minute++).toISOString() }))

describe('the client funnel', () => {
  it('counts each person once per step, from the first message to the sale', () => {
    const steps = clientFunnel(
      [
        ...says('quiet', 'client'),
        ...says('answered', 'client', 'us', 'us'),
        ...says('talks', 'client', 'us', 'client', 'us', 'client'),
        ...says('cold', 'client', 'us', 'client'),
        ...says('demo', 'client', 'us'),
        ...says('campaign', 'us'),
      ],
      [
        { contactId: 'demo', stageId: 'Demo', won: false },
        { contactId: 'cold', stageId: 'Frío', won: false },
        { contactId: 'campaign', stageId: 'Cliente', won: true },
      ],
      stages,
    )
    expect(steps.map((s) => [s.key, s.count])).toEqual([
      ['wrote', 5], ['answered', 4], ['talking', 3], ['Tibio', 1], ['Demo', 1], ['Cliente', 0],
    ])
    expect(steps[2].here.map((p) => p.name)).toEqual(['talks'])
    expect(biggestLeak(steps)).toEqual({ step: 2, lost: 2 })
    expect(steps.every((s) => s.reached.length === s.count)).toBe(true)
    expect(stepHref(steps, 0, 7)).toBe('/dashboard/people?step=wrote&range=7')
    expect(stepHref(steps, 5, 7)).toBe('/customers')
    expect(stepHref(clientFunnel([], [], []), 2, 7)).toBe('/dashboard/people?step=talking&range=7')
  })

  it('works without a pipeline and without clients', () => {
    expect(clientFunnel([], [], []).map((s) => s.count)).toEqual([0, 0, 0])
    expect(biggestLeak(clientFunnel([], [], stages))).toBeNull()
  })

  it('takes whoever said no off the way, unless another deal of theirs goes on', () => {
    const lost = { contactId: 'a', stageId: 'Demo', won: false, lost: true }
    const talks = says('a', 'client', 'us', 'client')
    const alone = clientFunnel(talks, [lost], stages)
    expect(alone.map((s) => s.count)).toEqual([1, 1, 1, 0, 0, 0])
    expect(alone.flatMap((s) => s.here)).toEqual([])
    const again = clientFunnel(talks, [lost, { contactId: 'a', stageId: 'Tibio', won: false }], stages)
    expect(again.map((s) => s.here.length)).toEqual([0, 0, 0, 1, 0, 0])
  })

  it('takes a won deal to the end', () => {
    expect(clientFunnel(says('a', 'client'), [{ contactId: 'a', stageId: 'Nuevo', won: true }], stages).map((s) => s.count)).toEqual([1, 1, 1, 1, 1, 1])
  })
})
