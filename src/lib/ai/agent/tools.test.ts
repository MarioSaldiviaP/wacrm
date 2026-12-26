import { describe, expect, it } from 'vitest'
import {
  AGENT_TOOLS,
  AGENT_TOOL_NAMES,
  QUALIFY_POINTS,
  TOOL_RESULT,
  actionDetail,
  agentToolsFor,
  buildAgentState,
  isAgentToolName,
  qualifyScore,
  stageForScore,
  toolResultsFor,
  isMeeting,
  saysWhen,
} from './tools'
import type { AgentSalesProfile } from './profile'

describe('a day and an hour', () => {
  it.each([
    'jueves 10:00', 'El jueves a las 10', 'mañana a las 4 de la tarde', 'martes 29 de diciembre, 15:30 hrs', 'lunes 15 hrs', 'el 15 a las diez',
    'viernes al mediodía', '15/01 a las 9', '2026-12-31 11:00', 'hoy 5 pm', 'miércoles a las 9 a.m.', 'Thursday at 3', 'January 15, 10 am', 'quinta-feira às 15h',
    'amanhã 14h30', '목요일 오후 3시', 'mañana en la mañana, a las 11', 'pasado mañana a la una',
  ])('has both: %s', (text) => expect(saysWhen(text)).toBe(true))

  it.each([
    'por definir', '', null, 'jueves', 'jueves en la tarde', 'a las 10', 'en la mañana, a las 10', 'el lunes después de las 15:00', 'el lunes entre las 10 y las 11',
    'jueves a partir de las 9', 'esta semana', 'en 24 horas', 'el lunes en 2 horas de reunión', 'tomorrow morning', 'Monday after 3', '300 pedidos al mes', 'segunda a las 10',
  ])('lacks one: %s', (text) => expect(saysWhen(text)).toBe(false))

  it('is a meeting only when they will see or call each other', () => {
    expect(isMeeting('Reunión el jueves a las 10:00 en su oficina')).toBe(true)
    expect(isMeeting('Que lo llamen el lunes a las 9:30')).toBe(true)
    expect(isMeeting('Enviar la cotización el lunes a las 10')).toBe(false)
    expect(isMeeting('Reunión la próxima semana')).toBe(false)
  })
})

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
    expect(state).toContain('reunión anotada para viernes a las 10')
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

// ------------------------------------------------------------
// An account with its own sales profile
// ------------------------------------------------------------

const CLINIC: AgentSalesProfile = {
  stepLabel: 'hora de evaluación',
  nextStep: 'Agendar una evaluación inicial',
  sellsTo: 'personas',
  signals: [
    { key: 'senal_1', label: 'Tiene dolor o una urgencia ahora', points: 35 },
    { key: 'senal_2', label: 'Vive o trabaja en Temuco', points: 25 },
    { key: 'senal_3', label: 'Puede venir esta semana', points: 25 },
    { key: 'senal_4', label: 'Decide el tratamiento', points: 15 },
  ],
}
const WHOLESALER: AgentSalesProfile = { ...CLINIC, sellsTo: 'empresas', stepLabel: 'cotización' }

const tool = (profile: AgentSalesProfile | null, name: string) =>
  agentToolsFor(profile).find((t) => t.name === name)!
const props = (profile: AgentSalesProfile | null, name: string) =>
  tool(profile, name).input_schema.properties as Record<string, { type: string; description?: string }>

describe('the built-in profile', () => {
  it('is the very same tool list, so nothing changes for an account without a profile', () => {
    expect(agentToolsFor(null)).toBe(AGENT_TOOLS)
    expect(agentToolsFor(undefined)).toBe(AGENT_TOOLS)
    expect(toolResultsFor(null)).toBe(TOOL_RESULT)
  })

  it('scores, describes and summarises exactly as without the argument', () => {
    const answers = { vende_a_empresas: true, decide: true, senal_1: true, resumen: 'x' }
    expect(qualifyScore(answers, null)).toBe(qualifyScore(answers))
    expect(qualifyScore(answers)).toBe(40)
    expect(actionDetail('calificar', answers, null)).toBe(actionDetail('calificar', answers))
    const actions = [
      { tool: 'solicitar_demo' as const, detail: 'jueves' },
      { tool: 'calificar' as const, detail: 'Puntaje 40/100' },
    ]
    expect(buildAgentState(actions, null)).toBe(buildAgentState(actions))
  })

  it('has points that add up to 100', () => {
    expect(Object.values(QUALIFY_POINTS).reduce((a, b) => a + b, 0)).toBe(100)
  })
})

describe('agentToolsFor an account with its own profile', () => {
  it('keeps the same six tools, by name and in order', () => {
    expect(agentToolsFor(CLINIC).map((t) => t.name)).toEqual(AGENT_TOOLS.map((t) => t.name))
  })

  it('leaves the built-in definitions untouched', () => {
    const before = JSON.stringify(AGENT_TOOLS)
    agentToolsFor(CLINIC)
    agentToolsFor(WHOLESALER)
    expect(JSON.stringify(AGENT_TOOLS)).toBe(before)
  })

  it('asks the model for the account signals, as yes/no answers', () => {
    const p = props(CLINIC, 'calificar')
    expect(Object.keys(p)).toEqual([
      'senal_1',
      'senal_2',
      'senal_3',
      'senal_4',
      'nombre',
      'empresa',
      'resumen',
      'motivo_no_compra',
    ])
    expect(p.senal_1).toEqual({ type: 'boolean', description: 'Tiene dolor o una urgencia ahora' })
    expect(tool(CLINIC, 'calificar').input_schema.required).toEqual([
      'senal_1',
      'senal_2',
      'senal_3',
      'senal_4',
      'resumen',
    ])
    // None of the built-in company questions are left.
    for (const key of Object.keys(QUALIFY_POINTS)) expect(p).not.toHaveProperty(key)
  })

  it('never shows the model what a signal is worth', () => {
    expect(JSON.stringify(agentToolsFor(CLINIC))).not.toMatch(/"points"|35|puntos/)
  })

  it('does not make a person name a company or an ERP', () => {
    expect(tool(CLINIC, 'guardar_lead').input_schema.required).toEqual(['nombre'])
    expect(props(CLINIC, 'guardar_lead')).not.toHaveProperty('erp')
    expect(props(CLINIC, 'guardar_lead')).toHaveProperty('empresa')
    expect(tool(CLINIC, 'guardar_lead').description).not.toMatch(/ERP/)
  })

  it('still asks for the company when the account sells to companies', () => {
    expect(tool(WHOLESALER, 'guardar_lead').input_schema.required).toEqual(['nombre', 'empresa'])
  })

  it('names the account’s own next step instead of a demo', () => {
    const t = tool(CLINIC, 'solicitar_demo')
    expect(t.description).toContain('hora de evaluación (Agendar una evaluación inicial)')
    expect(t.description).not.toMatch(/demo/i)
    // Same fields: the CRM side reads `cuando` whatever the step is.
    expect(t.input_schema).toBe(AGENT_TOOLS.find((x) => x.name === 'solicitar_demo')!.input_schema)
  })

  it('does not repeat the step when it has a single name', () => {
    const t = agentToolsFor({ ...CLINIC, nextStep: CLINIC.stepLabel }).find(
      (x) => x.name === 'solicitar_demo',
    )!
    expect(t.description).toContain('el siguiente paso: hora de evaluación. No agenda')
  })

  it('leaves the tools that have nothing to do with the profile as they are', () => {
    for (const name of ['pasar_a_humano', 'marcar_sin_respuesta', 'registrar_baja']) {
      expect(tool(CLINIC, name)).toBe(AGENT_TOOLS.find((t) => t.name === name))
    }
  })
})

describe('scoring against the account signals', () => {
  it('adds the account points, and only for an explicit true', () => {
    expect(qualifyScore({ senal_1: true, senal_3: true }, CLINIC)).toBe(60)
    expect(qualifyScore({ senal_1: 'true', senal_2: 1, senal_4: true }, CLINIC)).toBe(15)
    expect(
      qualifyScore({ senal_1: true, senal_2: true, senal_3: true, senal_4: true }, CLINIC),
    ).toBe(100)
  })

  it('ignores the built-in questions and unknown fields', () => {
    expect(
      qualifyScore({ vende_a_empresas: true, quiere_ahora: true, senal_9: true }, CLINIC),
    ).toBe(0)
  })

  it('never goes over 100, even on a profile whose points do', () => {
    const heavy = { ...CLINIC, signals: CLINIC.signals.map((s) => ({ ...s, points: 60 })) }
    expect(qualifyScore({ senal_1: true, senal_2: true, senal_3: true }, heavy)).toBe(100)
  })

  it('puts the account score in the activity line', () => {
    expect(
      actionDetail('calificar', { senal_1: true, senal_2: true, resumen: 'Muela rota' }, CLINIC),
    ).toBe('Puntaje 60/100. Muela rota')
  })

  it('reaches the stage for a proposal at the same 70 points', () => {
    expect(stageForScore(qualifyScore({ senal_1: true, senal_2: true, senal_4: true }, CLINIC))).toBe(
      'demo',
    )
    expect(stageForScore(qualifyScore({ senal_1: true, senal_2: true }, CLINIC))).toBe('tibio')
  })
})

describe('what the model is told with an account profile', () => {
  it('speaks of the next step and of a prospect, not of demos and companies', () => {
    const state = buildAgentState(
      [
        { tool: 'solicitar_demo', detail: 'jueves 10:00' },
        { tool: 'calificar', detail: 'Puntaje 60/100' },
      ],
      CLINIC,
    )
    expect(state).toContain(
      'siguiente paso anotado (hora de evaluación) para jueves 10:00, el equipo confirma la hora',
    )
    expect(state).toContain('prospecto calificado 1 vez')
    expect(state).not.toMatch(/demo|empresa/)
  })

  it('answers the tools without mentioning a demo', () => {
    const results = toolResultsFor(CLINIC)
    expect(Object.keys(results)).toEqual(Object.keys(TOOL_RESULT))
    expect(Object.values(results).join(' ')).not.toMatch(/demo/i)
    expect(results.qualifiedHot).toContain('próximo paso')
    // Everything that never mentioned a demo is word for word the same.
    for (const key of Object.keys(TOOL_RESULT) as (keyof typeof TOOL_RESULT)[]) {
      if (!/demo/i.test(TOOL_RESULT[key])) expect(results[key]).toBe(TOOL_RESULT[key])
    }
  })
})
