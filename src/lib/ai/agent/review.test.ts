import { describe, expect, it } from 'vitest'
import { reviewReply, unsourcedFigures } from './review'

describe('reviewReply', () => {
  it('lets a good reply through', () => {
    expect(reviewReply('Hola Ana, ¿cómo estás? ¿Qué ERP usan hoy?', ['Hola, gracias por escribir'], '')).toEqual({ fix: [], block: false })
  })

  it('catches a price nobody gave the agent, however it is written', () => {
    expect(unsourcedFigures('Son US$ 1.500 al mes', 'El plan cuesta 1500 USD')).toEqual([])
    expect(unsourcedFigures('Son $1.500.', 'vale 1,500')).toEqual([])
    expect(unsourcedFigures('Te dejo un 20% y queda en USD 80', 'Plan: USD 100')).toEqual(['20%', 'USD 80'])
    expect(unsourcedFigures('Anoto 20 cajas del A', '')).toEqual([])
  })

  it('catches a repeated message and a questionnaire', () => {
    const said = '¿Me mandas 5 productos de los que más vendes?'
    expect(reviewReply('Me mandas 5 productos de los que más vendes', [said], '').fix).toHaveLength(1)
    expect(reviewReply('¿Qué venden? ¿Cuántos son? ¿Qué ERP usan?', [], '').fix).toHaveLength(1)
  })

  it('holds back what shows our insides', () => {
    for (const bad of ['Hola {{1}}', 'Hola [Nombre]', 'Voy a usar guardar_lead', 'Según la ficha interna']) {
      expect(reviewReply(bad, [], '').block, bad).toBe(true)
    }
  })
})
