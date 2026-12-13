import { describe, expect, it } from 'vitest'
import {
  AGENT_TOOLS,
  AGENT_TOOL_NAMES,
  actionDetail,
  buildAgentState,
  isAgentToolName,
  qualifyScore,
  stageForScore,
} from './tools'

describe('agent tool definitions', () => {
  it('defines exactly the tools the names list promises', () => {
    expect(AGENT_TOOLS.map((t) => t.name).sort()).toEqual(
      [...AGENT_TOOL_NAMES].sort(),
    )
  })

  it('recognises tool names and nothing else', () => {
    expect(isAgentToolName('solicitar_demo')).toBe(true)
    expect(isAgentToolName('borrar_todo')).toBe(false)
    expect(isAgentToolName(undefined)).toBe(false)
  })
})

describe('qualifyScore', () => {
  it('adds the points of every answer that is exactly true', () => {
    expect(
      qualifyScore({
        vende_a_empresas: true,
        problema_claro: true,
        pedidos_habituales: true,
        sistema_o_listas: true,
        decide: true,
        quiere_ahora: true,
      }),
    ).toBe(100)
  })

  it('ignores anything that is not the boolean true', () => {
    expect(
      qualifyScore({
        vende_a_empresas: 'true',
        problema_claro: 1,
        decide: false,
        quiere_ahora: null,
      }),
    ).toBe(0)
  })

  it('stages a prospect by score', () => {
    expect(stageForScore(0)).toBe('nuevo')
    expect(stageForScore(39)).toBe('nuevo')
    expect(stageForScore(40)).toBe('tibio')
    expect(stageForScore(69)).toBe('tibio')
    expect(stageForScore(70)).toBe('demo')
  })
})

describe('actionDetail', () => {
  it('joins the lead fields that were given', () => {
    expect(
      actionDetail('guardar_lead', {
        nombre: 'Ana',
        empresa: 'Ferretería Sur',
        correo: '',
        erp: 'Odoo',
      }),
    ).toBe('Ana, Ferretería Sur, Odoo')
  })

  it('falls back to "por definir" for a demo without a day', () => {
    expect(actionDetail('solicitar_demo', {})).toBe('por definir')
    expect(actionDetail('solicitar_demo', { cuando: 'jueves en la tarde' })).toBe(
      'jueves en la tarde',
    )
  })

  it('puts the score in front of the qualification summary', () => {
    expect(
      actionDetail('calificar', {
        vende_a_empresas: true,
        problema_claro: true,
        resumen: 'Distribuidora, 200 pedidos al mes',
      }),
    ).toBe('Puntaje 45/100. Distribuidora, 200 pedidos al mes')
  })

  it('never returns more than 300 characters', () => {
    expect(
      actionDetail('marcar_sin_respuesta', { pregunta: 'x'.repeat(900) }),
    ).toHaveLength(300)
  })

  it('tolerates a model that sends the wrong types', () => {
    expect(actionDetail('pasar_a_humano', { motivo: 42 })).toBe('')
  })
})

describe('buildAgentState', () => {
  it('says so when nothing has been done', () => {
    expect(buildAgentState([])).toBe('Ya registrado en este chat: nada todavía.')
  })

  it('keeps the latest value per action and counts qualifications', () => {
    const state = buildAgentState([
      { tool: 'calificar', detail: 'Puntaje 25/100' },
      { tool: 'solicitar_demo', detail: 'jueves' },
      { tool: 'calificar', detail: 'Puntaje 60/100' },
      { tool: 'solicitar_demo', detail: 'viernes a las 10' },
      { tool: 'guardar_lead', detail: 'Ana, Ferretería Sur' },
    ])
    expect(state).toContain('datos de contacto guardados (Ana, Ferretería Sur)')
    expect(state).toContain('demo anotada para viernes a las 10')
    expect(state).not.toContain('jueves')
    expect(state).toContain('empresa calificada 2 veces')
  })

  it('lists each unanswered question once', () => {
    const state = buildAgentState([
      { tool: 'marcar_sin_respuesta', detail: '¿Integran con Defontana?' },
      { tool: 'marcar_sin_respuesta', detail: '¿Integran con Defontana?' },
      { tool: 'marcar_sin_respuesta', detail: '¿Tienen app?' },
    ])
    expect(state).toContain(
      'dudas ya enviadas al equipo: ¿Integran con Defontana?; ¿Tienen app?',
    )
  })

  it('tells the model not to alert the team twice', () => {
    expect(
      buildAgentState([{ tool: 'pasar_a_humano', detail: 'pide llamada' }]),
    ).toContain('equipo ya avisado para que escriba (pide llamada); no lo vuelvas a avisar')
  })

  it('records an opt-out and a single qualification in the singular', () => {
    const state = buildAgentState([
      { tool: 'calificar', detail: '' },
      { tool: 'registrar_baja', detail: '' },
    ])
    expect(state).toContain('pidió no recibir más mensajes')
    expect(state).toContain('empresa calificada 1 vez')
  })
})
