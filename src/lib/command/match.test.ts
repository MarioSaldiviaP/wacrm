import { describe, expect, it } from 'vitest'
import { digitIndex, likeTerm, matches } from './match'

describe('command menu', () => {
  it('matches without accents, case or word order', () => {
    expect(matches('configuracion', 'Configuración')).toBe(true)
    expect(matches('araya felipe', 'Felipe Araya · Ferretería')).toBe(true)
    expect(matches('felipe soto', 'Felipe Araya')).toBe(false)
    expect(matches('  ', 'anything')).toBe(true)
  })
  it('maps Alt+digit to a place in the menu', () => {
    expect(digitIndex('Digit1')).toBe(0)
    expect(digitIndex('Digit0')).toBe(9)
    expect(digitIndex('KeyK')).toBeNull()
  })
  it('keeps the search term inside its filter', () => {
    expect(likeTerm('a,b)%_ c')).toBe('%a b c%')
  })
})
