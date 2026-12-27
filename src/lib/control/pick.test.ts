import { describe, expect, it } from 'vitest'
import { asks, whereabouts, laterIn, leansTo, named, orderOf, periodOf, sellerIn, understood, inTheirFile, pickOption, placeOf } from './pick'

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
    expect(orderOf('Llama a Carolina Mella.')).toEqual({ call: true, open: false, what: 'Carolina Mella' })
    for (const text of ['llama a la Ana', 'Llámale a Ana', 'ligue para a Ana', 'call Ana']) expect(orderOf(text), text).toEqual({ call: true, open: false, what: 'Ana' })
    expect(orderOf('muéstrame las llamadas')).toEqual({ call: false, open: false, what: 'llamadas' })
    expect(orderOf('Show me the calls')).toEqual({ call: false, open: false, what: 'calls' })
    expect(orderOf('Abre a Omar')).toEqual({ call: false, open: true, what: 'Omar' })
  })

  it('leaves alone what only looks like an order', () => {
    for (const text of ['Llamadas', 'Verónica', 'Alma', 'ver', 'Losada']) expect(orderOf(text), text).toEqual({ call: false, open: false, what: text })
  })
})

it('knows the words of the pages', () => {
  expect(placeOf('quién está detenido')).toBe('stopped')
  expect(placeOf('pedidos')).toBe('/service?kind=order')
  for (const text of ['facturas vencidas', 'Carolina', 'exporta los pedidos del mes a una planilla']) expect(placeOf(text), text).toBeNull()
})

it('finds whoever is named inside an order, even misspelled', () => {
  const people = [{ name: 'Carolina Mella' }, { name: 'Omar Quezada' }, { name: 'Germán Salinas' }]
  for (const [text, who] of [['carolna', 0], ['mandale la cotizacion a omar', 1], ['q hay con german', 2]] as const) expect(named(text, people), text).toEqual([people[who]])
  expect(named('oscar rifo', [{ name: 'Óscar Riffo' }, { name: 'Óscar Retamal' }])).toEqual([{ name: 'Óscar Riffo' }])
  expect(orderOf('yama a carolina').call).toBe(true)
  expect(orderOf('abre chta de omar')).toEqual({ call: false, open: true, chat: true, what: 'omar' })
  for (const text of ['exporta el inventario', 'amar', 'hola']) expect(named(text, people), text).toEqual([])
  expect(orderOf('abre el chat de german')).toEqual({ call: false, open: true, chat: true, what: 'german' })
  expect(orderOf('chat german')).toEqual({ call: false, open: true, chat: true, what: 'german' })
  expect(orderOf('ficha victor')).toEqual({ call: false, open: true, what: 'victor' })
  expect(placeOf('¿Qué espera Rodrigo?')).toBeNull()
  expect(laterIn('nicole mañana')).toBe('manana')
  expect(laterIn('Nicole Vergara')).toBeNull()
  expect(orderOf('ficha de Ximena')).toEqual({ call: false, open: true, what: 'Ximena' })
})

it('knows the questions it can answer', () => {
  for (const [text, place] of [['¿Quién espera respuesta?', 'waiting'], ['¿Cómo va el pipeline?', 'play'], ['¿Cuánto tengo en juego?', 'play'], ['¿Cuánto vendí?', 'sold'], ['cuanto vendi hoy', 'sold'], ['pedidso', '/service?kind=order'], ['¿Cuánto tengo por recuperar?', '/customers?view=lapsed'], ['¿Cuántos clientes tengo?', 'portfolio'], ['¿Están activas las visitas?', 'visits'], ['clientes activos', 'portfolio'], ['¿De dónde llegan mis clientes?', 'sources'], ['¿Por qué no compran?', 'why'], ['por qué no compraron', 'why'], ['¿Quién no contestó?', 'calls'], ['¿Cuántas llamadas se han hecho?', 'calls'], ['qué hago primero', 'first'], ['¿Cuántos perdidos este mes?', 'lost'], ['¿Cuánto compran al mes?', 'monthly'], ['¿Puedes llamar?', 'canCall'], ['¿Cuántos pedidos hay?', '/service?kind=order'], ['q hay pa hoy', '/service?kind=late']]) expect(placeOf(text), text).toBe(place)
})

it('knows what is wanted of somebody with the verb misspelled', () => {
  for (const [text, what] of [['llma a carolina', 'call'], ['fcha de ximena', 'file'], ['kiero ver a lorena', 'file'], ['conversasion con hector', 'chat'], ['yamame a rodrigo', 'call'], ['kiero hablar con german', 'chat'], ['abrme el wasap de nicole', 'chat'], ['cobrale a omar', null], ['cotizale a omar 20 cajas', null], ['mandale la cotizacion a omar', null]] as const) expect(leansTo(text), text).toBe(what)
})

it('knows what a file does not answer, and whose customers are asked for', () => {
  for (const text of ['¿Cuánto debe Carolina?', '¿Qué compró Carolina?', '¿Cuándo llega Carolina?']) expect(inTheirFile(text, 'Carolina Mella'), text).toBe(false)
  for (const text of ['¿Qué espera Carolina?', 'ke le falta a carolina', 'ke kiere carolina', '¿Cómo va carolna?', 'q hay con Carolina Mella']) expect(inTheirFile(text, 'Carolina Mella'), text).toBe(true)
  expect(sellerIn('clientes de Mauricio', ['Andrea Figueroa', 'Mauricio Leiva'])).toBe('Mauricio Leiva')
  expect(placeOf('¿Quién compra más?')).toBe('top')
})

it('counts the period that was asked for', () => {
  const now = new Date(2026, 11, 27, 15)
  expect(periodOf('cuanto vendi ayer', now)).toEqual({ when: 'yesterday', from: new Date(2026, 11, 26), to: new Date(2026, 11, 27) })
  expect(periodOf('la semana pasada', now)).toEqual({ when: 'lastWeek', from: new Date(2026, 11, 14), to: new Date(2026, 11, 21) })
  expect(periodOf('esta semana', now).from).toEqual(new Date(2026, 11, 21))
  expect(periodOf('cuánto vendí', now).when).toBe('month')
})

it('answers only what it understands whole', () => {
  const answers = (text: string) => !!placeOf(text) && understood(text, placeOf(text)!)
  for (const text of ['¿Quién espera respuesta?', '¿Cómo va el pipeline?', '¿Cuánto tengo en juego?', '¿Cuánto vendí?', 'cuanto vendi la semana pasada', '¿Cuántos clientes tengo?', '¿Cuántas personas escribieron hoy?',
    '¿Cuántos pedidos hay para hoy?', '¿Cuántas entregas hay para mañana?', '¿Por qué no compran?', '¿Quién compra más?', '¿Cuánto compran al mes?', '¿Qué hago primero?', '¿De dónde llegan mis clientes?',
    '¿Cuántas llamadas se han hecho?', '¿Quién no contestó?', '¿Cuántos negocios perdidos este mes?', '¿Están activas las visitas?', '¿Quién está detenido?', '¿Cuánto tengo por recuperar?', 'q hay pa hoy']) expect(answers(text), text).toBe(true)
  for (const text of ['¿Cuántos pedidos entregó Andrea?', '¿Cuántas llamadas hubo ayer?', '¿Cuánto vendí en Temuco?', '¿Cuánto demoran los pedidos?', '¿Cuántos reclamos hubo en noviembre?']) expect(answers(text), text).toBe(false)
})

it('tells where something of somebody stands from a figure of it', () => {
  for (const text of ['dnde esta el pedido de hector', '¿Dónde está el pedido de Héctor?', '¿Cómo va el pedido de Héctor?', 'kuando llega lo de german', 'q le debo a carolina', '¿Qué le debemos a Omar?']) expect(asks(text) && whereabouts(text), text).toBe(true)
  for (const text of ['¿Cuánto costó el pedido de Héctor?', '¿Qué me debe Carolina?', '¿Cuánto le debo a Carolina?']) expect(whereabouts(text), text).toBe(false)
})
