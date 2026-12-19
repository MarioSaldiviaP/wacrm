import { expect, it } from 'vitest'
import { pathFunnel } from './pipeline-path'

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
