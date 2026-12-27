import { describe, expect, it } from 'vitest'
import { orderOf, pickOption } from './pick'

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

describe('orderOf', () => {
  it('keeps what is asked for and whether it is a call', () => {
    expect(orderOf('Llama a Carolina Mella.')).toEqual({ call: true, what: 'Carolina Mella' })
    for (const text of ['llama a la Ana', 'Llámale a Ana', 'ligue para a Ana', 'call Ana']) expect(orderOf(text), text).toEqual({ call: true, what: 'Ana' })
    expect(orderOf('muéstrame las llamadas')).toEqual({ call: false, what: 'llamadas' })
    expect(orderOf('Show me the calls')).toEqual({ call: false, what: 'calls' })
    expect(orderOf('Abre a Omar')).toEqual({ call: false, what: 'Omar' })
  })

  it('leaves alone what only looks like an order', () => {
    for (const text of ['Llamadas', 'Verónica', 'Alma', 'ver', 'Losada']) expect(orderOf(text), text).toEqual({ call: false, what: text })
  })
})
