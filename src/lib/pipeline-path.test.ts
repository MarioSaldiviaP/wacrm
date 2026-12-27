import { describe, expect, it } from 'vitest'
import { arrivals, customerIds, daysIn, dealPhase, lastTouch, pathFunnel, reachOf, shownIn, stoppedIds, taking, type Move, type Phase } from './pipeline-path'

const stages = ([['Nuevo', 'talking'], ['Por reactivar', 'paused'], ['Tibio', 'qualified'], ['Demo', 'booked'], ['Cliente', 'bought'], ['Frío', 'paused'], ['Descartado', 'lost']] as const).map(([name, phase]) => ({ id: name, name, phase }))
const at = (stage_id: string, status = 'open') => ({ stage_id, status, value: 10 })

it('never counts cold or discarded deals as customers', () => {
  const deals = [at('Nuevo'), at('Por reactivar'), at('Tibio'), at('Demo'), at('Frío'), at('Descartado'), at('Demo', 'lost')]
  expect(pathFunnel(stages, deals).map((s) => [s.name, s.count])).toEqual([
    ['Nuevo', 7], ['Tibio', 2], ['Demo', 1], ['Cliente', 0],
  ])
  // Whoever said no came in, and is worth nothing.
  expect(pathFunnel(stages, [at('Demo', 'lost')])[0]).toMatchObject({ count: 1, value: 0 })
})

it('counts a won deal in every stage, wherever it sits', () => {
  expect(pathFunnel(stages, [at('Demo', 'won')]).map((s) => s.count)).toEqual([1, 1, 1, 1])
})

it('shows whoever bought with the customers, until somebody takes them back', () => {
  expect(shownIn(stages, at('Demo', 'won'))).toBe('Cliente')
  // Not sold, set aside after buying, or in a column this pipeline doesn't have: where they are.
  expect([at('Demo'), at('Demo', 'lost'), at('Frío', 'won'), at('Otra', 'won')].map((d) => shownIn(stages, d))).toEqual(['Demo', 'Demo', 'Frío', 'Otra'])
  expect(taking(stages, { status: 'won' }, 'Tibio')).toEqual({ stage_id: 'Tibio', status: 'open' })
  expect(taking(stages, { status: 'won' }, 'Frío')).toEqual({ stage_id: 'Frío' })
  expect(taking(stages, { status: 'open' }, 'Tibio')).toEqual({ stage_id: 'Tibio' })
})

it('calls stopped only whoever nobody changed, wrote to or called in a week', () => {
  const now = Date.parse('2026-12-25T12:00:00Z')
  const old = '2026-12-10T12:00:00Z'
  const deal = (id: string, stage_id = 'Tibio', more = {}) => ({ id, stage_id, status: 'open', created_at: old, updated_at: old, ...more })
  const talked = { contact: { conversations: [{ last_message_at: null }, { last_message_at: '2026-12-24T12:00:00Z' }] } }
  const called = { contact: { conversations: [], voice_calls: [{ started_at: '2026-12-23T12:00:00Z' }] } }
  const deals = [
    deal('alone'), deal('talked', 'Tibio', talked), deal('called', 'Tibio', called), deal('moved', 'Tibio', { updated_at: '2026-12-22T12:00:00Z' }),
    deal('won', 'Tibio', { status: 'won' }), deal('customer', 'Cliente'), deal('cold', 'Frío'),
  ]
  expect([...stoppedIds(deals, stages.map((s, position) => ({ ...s, position })), now)]).toEqual(['alone'])
  expect(lastTouch(deals[1])).toBe(Date.parse('2026-12-24T12:00:00Z'))
})

it('says who is behind each stage, those still in it first', () => {
  const deals = [{ ...at('Demo'), contact_id: 'ana' }, { ...at('Tibio'), contact_id: 'leo' }, { ...at('Nuevo'), contact_id: 'eva' }, at('Tibio')]
  expect(pathFunnel(stages, deals).map((s) => s.people)).toEqual([['eva', 'leo', 'ana'], ['leo', 'ana'], ['ana'], []])
})

it('has customers wherever they buy, and at the end of a path that never says where', () => {
  const path = (...phases: (Phase | null)[]) => phases.map((phase, i) => ({ id: String(i), phase }))
  expect([...customerIds(path('talking', 'bought', 'returning'))]).toEqual(['1', '2'])
  // What comes after buying, and nobody said what it is.
  expect([...customerIds(path('talking', 'bought', null))]).toEqual(['1'])
  expect([...customerIds(path(null, 'qualified', null))]).toEqual(['2'])
  expect([...customerIds(path('talking'))]).toEqual([])
  // Everybody knows what the last one is, and it is not buying: whoever does walked it whole.
  const short = path('talking', 'qualified', 'quoted')
  expect([...customerIds(short)]).toEqual([])
  expect(['open', 'won'].map((status) => reachOf(short, { stage_id: '1', status }))).toEqual([1, 2])
  expect(pathFunnel(short.map((s) => ({ ...s, name: s.id })), [at('1', 'won')]).map((s) => [s.count, s.customers])).toEqual([[1, false], [1, false], [1, false]])
})

it('takes how a deal was closed over the column it was left in', () => {
  expect(dealPhase('open', { phase: 'booked' })).toBe('booked')
  expect(dealPhase('won', { phase: 'booked' })).toBe('bought')
  expect(dealPhase('won', { phase: 'returning' })).toBe('returning')
  expect(dealPhase('lost', { phase: 'bought' })).toBe('lost')
  expect(dealPhase('open', undefined)).toBeNull()
})

describe('what the moves of a deal tell', () => {
  const path = stages.filter((s) => s.phase !== 'paused' && s.phase !== 'lost')
  const move = (day: number, to_stage_id: string, to_phase: Phase): Move => ({ at: new Date(Date.UTC(2027, 0, day)).toISOString(), to_stage_id, to_phase })

  it('takes a deal closed as won to where people buy, wherever it was left', () => {
    expect(reachOf(path, { stage_id: 'Demo', status: 'open' })).toBe(2)
    expect(reachOf(path, { stage_id: 'Demo', status: 'won' })).toBe(3)
    expect(reachOf([...path, { id: 'Vuelve', phase: 'returning' }], { stage_id: 'Nuevo', status: 'won' })).toBe(3)
    expect(reachOf(path, { stage_id: 'Frío' })).toBe(-1)
  })

  it('says when they got to each stage, the last time they did', () => {
    const came = arrivals(path, [move(1, 'Nuevo', 'talking'), move(2, 'Tibio', 'qualified'), move(5, 'Frío', 'paused'), move(9, 'Tibio', 'qualified'), move(12, 'Tibio', 'bought')])
    // Closed as won in "Tibio": that date is the customer's, and it doesn't step on the other one.
    expect([...came].map(([place, m]) => [path[place].name, m.at.slice(8, 10)])).toEqual([['Nuevo', '01'], ['Tibio', '09'], ['Cliente', '12']])
    // Their card follows days later: they had bought already.
    expect(arrivals(path, [move(12, 'Tibio', 'bought'), move(20, 'Cliente', 'bought')]).get(3)?.at.slice(8, 10)).toBe('12')
  })

  it('measures how long people take to leave each stage, and says nothing where nobody has', () => {
    const quick = [move(1, 'Nuevo', 'talking'), move(2, 'Tibio', 'qualified')]
    const usual = [move(1, 'Nuevo', 'talking'), move(4, 'Tibio', 'qualified'), move(6, 'Frío', 'paused')]
    const slow = [move(1, 'Nuevo', 'talking'), move(31, 'Frío', 'paused')]
    expect(daysIn(path, [quick, usual, slow, []])).toEqual([3, 2, null, null])
  })
})
