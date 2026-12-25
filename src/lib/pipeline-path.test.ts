import { expect, it } from 'vitest'
import { lastTouch, pathFunnel, stoppedIds } from './pipeline-path'

const stages = ['Nuevo', 'Por reactivar', 'Tibio', 'Demo', 'Cliente', 'Frío', 'Descartado'].map((name) => ({ id: name, name }))
const at = (stage_id: string, status = 'open') => ({ stage_id, status, value: 10 })

it('never counts cold or discarded deals as customers', () => {
  const deals = [at('Nuevo'), at('Por reactivar'), at('Tibio'), at('Demo'), at('Frío'), at('Descartado'), at('Demo', 'lost')]
  expect(pathFunnel(stages, deals).map((s) => [s.name, s.count])).toEqual([
    ['Nuevo', 6], ['Tibio', 2], ['Demo', 1], ['Cliente', 0],
  ])
})

it('counts a won deal in every stage, wherever it sits', () => {
  expect(pathFunnel(stages, [at('Demo', 'won')]).map((s) => s.count)).toEqual([1, 1, 1, 1])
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
