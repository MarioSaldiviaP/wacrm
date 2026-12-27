import { describe, expect, it } from 'vitest'
import { biggestLeak, clientFunnel, stepHref, type FunnelMessage } from './funnel'

const stages = ([['Nuevo', 'talking'], ['Por reactivar', 'paused'], ['Tibio', 'qualified'], ['Demo', 'booked'], ['Cliente', 'bought'], ['Frío', 'paused']] as const).map(([name, phase]) => ({ id: name, name, phase }))
let minute = 0
const says = (contactId: string, ...who: ('client' | 'us')[]): FunnelMessage[] =>
  who.map((w) => ({ contactId, conversationId: `c-${contactId}`, name: contactId, fromClient: w === 'client', at: new Date(2026, 0, 1, 0, minute++).toISOString() }))

describe('the client funnel', () => {
  it('counts each person once per step, from the first message to the sale', () => {
    const steps = clientFunnel(
      [
        ...says('quiet', 'client'),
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
      ['talking', 4], ['Tibio', 1], ['Demo', 1], ['Cliente', 0],
    ])
    expect(steps[0].here.map((p) => p.name)).toEqual(['talks', 'quiet'])
    expect(steps[0].out.map((p) => p.name)).toEqual(['cold'])
    // Nobody who came in goes missing.
    expect(steps.reduce((sum, s) => sum + s.here.length + s.out.length, 0)).toBe(steps[0].count)
    expect(biggestLeak(steps)).toEqual({ step: 0, lost: 3 })
    expect(steps.every((s) => s.reached.length === s.count)).toBe(true)
    expect(stepHref(steps[0], 7)).toBe('/dashboard/people?step=talking&range=7')
    expect(stepHref(steps[3], 7)).toBe('/customers')
    // Without a pipeline, talking is all there is, and it makes nobody a customer.
    expect(stepHref(clientFunnel([], [], [])[0], 7)).toBe('/dashboard/people?step=talking&range=7')
  })

  it('works without a pipeline and without clients', () => {
    expect(clientFunnel([], [], []).map((s) => s.count)).toEqual([0])
    expect(biggestLeak(clientFunnel([], [], stages))).toBeNull()
  })

  it('takes whoever said no off the way, unless another deal of theirs goes on', () => {
    const lost = { contactId: 'a', stageId: 'Demo', won: false, lost: true }
    const talks = says('a', 'client', 'us', 'client')
    const alone = clientFunnel(talks, [lost], stages)
    expect(alone.map((s) => s.count)).toEqual([1, 0, 0, 0])
    expect(alone.flatMap((s) => s.here)).toEqual([])
    expect(alone[0].out.map((p) => p.id)).toEqual(['a'])
    const again = clientFunnel(talks, [lost, { contactId: 'a', stageId: 'Tibio', won: false }], stages)
    expect(again.map((s) => s.here.length)).toEqual([0, 1, 0, 0])
    expect(again.flatMap((s) => s.out)).toEqual([])
  })

  it('dates each one by the last thing that happened: a message, a call or a change of their deal', () => {
    const at = (day: number) => new Date(Date.UTC(2027, 0, day)).toISOString()
    const deal = { contactId: 'a', stageId: 'Tibio', won: false, at: at(5) }
    const dated = (deals: Parameters<typeof clientFunnel>[1]) =>
      clientFunnel([{ contactId: 'a', conversationId: 'c', name: 'A', fromClient: true, at: at(1) }, { contactId: 'a', conversationId: '', name: '', fromClient: false, at: at(3) }], deals, stages)
        .flatMap((s) => s.here).map((p) => p.at)
    expect(dated([])).toEqual([at(3)])
    expect(dated([deal])).toEqual([at(5)])
  })

  it('says who has a deal on its way, the only thing that can stop', () => {
    const at = (stageId: string, won = false) =>
      clientFunnel(says('a', 'client'), [{ contactId: 'a', stageId, won }], stages).flatMap((s) => [...s.here, ...s.out]).map((p) => !!p.deal)
    expect(clientFunnel(says('a', 'client'), [], stages)[0].here[0].deal).toBeUndefined()
    expect([at('Tibio'), at('Frío'), at('Cliente', true)]).toEqual([[true], [false], [false]])
  })

  it('takes a won deal to where people buy, and no further', () => {
    const won = [{ contactId: 'a', stageId: 'Nuevo', won: true }]
    expect(clientFunnel(says('a', 'client'), won, stages).map((s) => s.count)).toEqual([1, 1, 1, 1])
    expect(clientFunnel(says('a', 'client'), won, [...stages, { id: 'Vuelve', name: 'Vuelve', phase: 'returning' }]).map((s) => s.count)).toEqual([1, 1, 1, 1, 0])
  })

  it('counts being on a list and talking as the conversation, one step', () => {
    const outbound = [{ id: 'Lista', name: 'Lista', phase: 'listed' as const }, ...stages]
    const steps = clientFunnel([...says('a', 'client'), ...says('b', 'client')], [{ contactId: 'a', stageId: 'Nuevo', won: false }, { contactId: 'b', stageId: 'Tibio', won: false }], outbound)
    expect(steps.map((s) => [s.key, s.count])).toEqual([['talking', 2], ['Tibio', 1], ['Demo', 0], ['Cliente', 0]])
  })

  it('has whoever buys already with the customers when they write, unless something new of theirs is on its way', () => {
    const who = ['old', 'quoting', 'gone'].flatMap((id) => says(id, 'client'))
    const deals = [{ contactId: 'quoting', stageId: 'Tibio', won: false }, { contactId: 'gone', stageId: 'Frío', won: false }]
    const steps = clientFunnel(who, deals, stages, new Set(['old', 'quoting', 'gone']))
    expect(steps.map((s) => s.here.map((p) => p.id))).toEqual([[], ['quoting'], [], ['old']])
    expect(steps[0].out.map((p) => p.id)).toEqual(['gone'])
    expect(steps[0].name).toBe('Nuevo')
    // One quote they turned down does not undo the customer.
    const refused = clientFunnel(says('old', 'client'), [{ contactId: 'old', stageId: 'Tibio', won: false, lost: true }], stages, new Set(['old']))
    expect(refused.at(-1)!.here.map((p) => p.id)).toEqual(['old'])
  })

  it('knows the day each one got to each step', () => {
    const moves = [['Nuevo', 'talking', '01'], ['Tibio', 'qualified', '03'], ['Demo', 'booked', '05']].map(([to_stage_id, to_phase, d]) => ({ at: `2027-01-${d}`, to_stage_id, to_phase: to_phase as 'talking' }))
    const steps = clientFunnel(says('a', 'client'), [{ contactId: 'a', stageId: 'Demo', won: false, moves }], stages)
    expect(steps[2].here[0].went).toEqual({ talking: '2027-01-01', Tibio: '2027-01-03', Demo: '2027-01-05' })
  })
})
