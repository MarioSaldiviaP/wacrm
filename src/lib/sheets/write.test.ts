import { describe, expect, it } from 'vitest'

import { callToText, saidAt, sheetFrom, withMeeting, writeSheet, type CallToWrite } from './write'

const turns = [
  { role: 'agent' as const, text: 'Hola, soy Sophie. ¿Qué es lo que más se les enreda?', at: 0 },
  { role: 'user' as const, text: 'Bueno, eh, es, es la coordinación y el agendamiento de visitas.', at: 10 },
  { role: 'agent' as const, text: '¿Y quizás la facturación?', at: 20 },
  { role: 'user' as const, text: 'No tanto.', at: 25 },
]
const input: CallToWrite = {
  company: '',
  person: 'Ana Rojas',
  call: { at: '2026-12-24T12:00:00Z', seconds: 30, agent: 'Sophie', turns },
  host: { name: 'Luis Soto', role: 'Ventas' },
}
const draft = {
  empresa: 'Los Aromos',
  titular: 'Lo difícil es coordinar la visita.',
  momentos: [0, 1, 1, 2, 3, 3],
  etapas: [
    { nombre: 'Interesado', cita: 'llegan por redes sociales', duele: true, como: 'responder', mueve: 'Responde al momento.' },
    { nombre: 'Visita', cita: '«la coordinación y el agendamiento»', duele: true, como: 'agendar', mueve: 'Toma día y hora.' },
    { nombre: 'Factura', cita: 'quizás la facturación', duele: false, como: 'inventado', mueve: 'Lo hace el equipo.' },
    { nombre: 'Cierre', cita: '', duele: false, como: 'llamar', mueve: 'Llama a los tres días.' },
  ],
  personas: [{ nombre: 'Marta Díaz', que: 'Pidió visita', hoy: 1, despues: 3 }],
  preguntas: [{ texto: '¿Quién confirma?', opciones: ['Ventas', 'Coordinación'] }],
}

describe('saidAt', () => {
  it('finds their words, whatever the stumbles, and only theirs', () => {
    const at = saidAt(turns, 30, 'coordinación y el agendamiento de visitas')!
    expect(at).toBeGreaterThan(10)
    expect(at).toBeLessThan(20)
    expect(saidAt(turns, 30, 'quizás la facturación')).toBeNull()
    expect(saidAt(turns, 30, 'la coordinación de facturas')).toBeNull()
    // A single word is everywhere and says nothing.
    expect(saidAt(turns, 30, 'visitas')).toBeNull()
  })
})

describe('sheetFrom', () => {
  const sheet = sheetFrom(draft, input)
  it('leaves out what they did not say', () => {
    expect(sheet.stages.map((s) => s.quote)).toEqual([undefined, 'la coordinación y el agendamiento', undefined, undefined])
    // The first one it marked had no quote behind it.
    expect(sheet.stages.some((s) => s.pain)).toBe(false)
  })
  it('says what works today by itself', () => {
    expect(sheet.stages.map((s) => [s.by, s.ready])).toEqual([['whatsapp', true], ['whatsapp', true], ['team', true], ['call', false]])
  })
  it('takes the seconds from the call and the steps from us', () => {
    expect(sheet.moments).toEqual([0, 10, 10, 20, 25, 25])
    expect(sheet.company).toBe('Los Aromos')
    expect(sheet.steps.map((s) => s.state)).toEqual(['done', 'now', 'next', 'next'])
    expect(sheet.steps[2].title).toContain('Luis')
  })
  it('puts the meeting on its day and takes it out', () => {
    const at = '2026-12-31T13:00:00.000Z'
    const set = withMeeting(sheet, at)
    expect(set.steps[2]).toEqual({ title: sheet.steps[2].title, state: 'next', at, minutes: 30 })
    expect(withMeeting(set, null).steps[2].at).toBeUndefined()
    expect(set.steps[3]).toEqual(sheet.steps[3])
  })
})

describe('writeSheet', () => {
  const model = (input: Record<string, unknown>) => ({
    apiKey: 'k',
    model: 'm',
    call: async () => ({ content: [{ type: 'tool_use' as const, id: '1', name: 'guardar_hoja', input }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }) as never,
  })
  it('gives the model the call in numbered turns', async () => {
    expect(callToText(input)).toContain('1 · 10 s · PERSONA: Bueno, es la coordinación y el agendamiento de visitas.')
    expect((await writeSheet(model(draft), input)).headline).toBe(draft.titular)
  })
  it('does not keep half a sheet', async () => {
    await expect(writeSheet(model({ ...draft, etapas: [] }), input)).rejects.toMatchObject({ code: 'sheet_incomplete' })
  })
})
