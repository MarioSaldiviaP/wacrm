import { describe, expect, it } from 'vitest'
import { pickOption } from './pick'

const LABELS = ['Clientes que esperan', 'Buscar un cliente', 'Secuencias', 'Sí, apágala', 'No']

describe('pickOption', () => {
  it('takes the number or the words of one option', () => {
    expect(pickOption('3', LABELS)).toBe(2)
    expect(pickOption('secuencias', LABELS)).toBe(2)
    expect(pickOption(' SI, apagala ', LABELS)).toBe(3)
    expect(pickOption('no', LABELS)).toBe(4)
  })

  it('never guesses', () => {
    for (const typed of ['', '0', '9', 'client', 'si', 'Camila', 'uencias']) {
      expect(pickOption(typed, LABELS), typed).toBeNull()
    }
  })
})
