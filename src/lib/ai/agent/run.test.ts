import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentApiResponse,
  AgentContentBlock,
  AgentMessage,
  CallAgentArgs,
} from './anthropic'

const h = vi.hoisted(() => ({ call: vi.fn() }))

vi.mock('./anthropic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./anthropic')>()),
  callAnthropicAgent: h.call,
}))

import {
  DEFAULT_AGENT_SCRIPT,
  DEFAULT_TOOL_PROTOCOL,
  agentNow,
  buildAgentSystem,
  runAgentTurn,
  toolProtocolFor,
} from './run'
import { AGENT_MAX_TOKENS, AGENT_MAX_TOOL_ROUNDS } from './defaults'
import { AGENT_TOOLS, TOOL_RESULT, agentToolsFor } from './tools'
import type { AgentSalesProfile } from './profile'

const USER: AgentMessage[] = [
  { role: 'user', content: [{ type: 'text', text: 'hola' }] },
]

const SYSTEM = buildAgentSystem({
  userPrompt: 'Guion de prueba',
  knowledge: [],
  state: 'Ya registrado en este chat: nada todavía.',
  timezone: 'America/Santiago',
  now: new Date('2026-12-14T13:32:00Z'),
})

function response(
  content: AgentContentBlock[],
  stop_reason: string,
  usage: AgentApiResponse['usage'] = { input_tokens: 10, output_tokens: 5 },
): AgentApiResponse {
  return { content, stop_reason, usage }
}

const text = (t: string): AgentContentBlock => ({ type: 'text', text: t })
const toolUse = (
  name: string,
  input: Record<string, unknown> = {},
  id = `tu_${name}`,
): AgentContentBlock => ({ type: 'tool_use', id, name, input })

function run(executeTool = vi.fn(async () => 'ok')) {
  return runAgentTurn({
    apiKey: 'sk-ant-test',
    model: 'claude-test',
    system: SYSTEM,
    messages: USER,
    executeTool,
    timeoutMs: 1000,
  })
}

/** Snapshot of the args of the n-th provider call (messages copied). */
const callArgs = (n: number) => h.call.mock.calls[n][0] as CallAgentArgs

beforeEach(() => {
  h.call.mockReset()
})

describe('buildAgentSystem', () => {
  it('caches the script and keeps what changes in a second block', () => {
    const blocks = buildAgentSystem({
      userPrompt: 'Guion. Usa pasar_a_humano si piden una persona.',
      knowledge: ['Precio: USD 200'],
      state: 'Ya registrado en este chat: nada todavía.',
      timezone: 'America/Santiago',
      now: new Date('2026-12-14T13:32:00Z'),
    })
    expect(blocks).toHaveLength(2)
    expect(blocks[0].cache_control).toEqual({ type: 'ephemeral' })
    expect(blocks[0].text).toBe('Guion. Usa pasar_a_humano si piden una persona.')
    expect(blocks[1].cache_control).toBeUndefined()
    expect(blocks[1].text).toContain('[1] Precio: USD 200')
    expect(blocks[1].text).toContain('Fecha y hora actual (America/Santiago)')
    // The state is the last thing the model reads.
    expect(blocks[1].text.endsWith('Ya registrado en este chat: nada todavía.')).toBe(true)
  })

  it('adds the tool rules only when the script does not have its own', () => {
    const withRules = buildAgentSystem({
      userPrompt: 'Vendemos café.',
      knowledge: [],
      state: 's',
      timezone: 'UTC',
    })
    expect(withRules[0].text).toContain(DEFAULT_TOOL_PROTOCOL)

    const ownRules = buildAgentSystem({
      userPrompt: 'Vendemos café. Llama a solicitar_demo cuando acepten.',
      knowledge: [],
      state: 's',
      timezone: 'UTC',
    })
    expect(ownRules[0].text).not.toContain(DEFAULT_TOOL_PROTOCOL)
  })

  it('falls back to the default script when the account has none', () => {
    const blocks = buildAgentSystem({
      userPrompt: '   ',
      knowledge: [],
      state: 's',
      timezone: 'UTC',
    })
    expect(blocks[0].text.startsWith(DEFAULT_AGENT_SCRIPT)).toBe(true)
  })
})

describe('agentNow', () => {
  it('formats the date in the account zone', () => {
    // 13:32 UTC is 10:32 in Santiago in December (UTC-3).
    expect(agentNow('America/Santiago', new Date('2026-12-14T13:32:00Z'))).toMatch(
      /lunes, 14 de diciembre de 2026.*10:32/,
    )
  })

  it('survives a zone the runtime does not know', () => {
    expect(agentNow('Mars/Olympus', new Date('2026-12-14T13:32:00Z'))).toContain(
      '(UTC)',
    )
  })
})

describe('runAgentTurn', () => {
  it('returns the model text when no tool is called', async () => {
    h.call.mockResolvedValueOnce(response([text(' ¡Hola! ¿Le vendes a empresas? ')], 'end_turn'))
    const result = await run()
    expect(result).toMatchObject({
      reply: '¡Hola! ¿Le vendes a empresas?',
      silent: false,
      problem: null,
      tools: [],
    })
    expect(result.usage).toEqual({
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
    })
  })

  it('runs a tool, feeds the result back and answers', async () => {
    const assistantTurn = [
      { type: 'thinking', thinking: '…', signature: 'sig' },
      toolUse('solicitar_demo', { cuando: 'jueves' }),
    ]
    h.call
      .mockResolvedValueOnce(response(assistantTurn, 'tool_use'))
      .mockResolvedValueOnce(response([text('Anoto el jueves.')], 'end_turn'))
    const executeTool = vi.fn(async () => TOOL_RESULT.demoRequested)

    const result = await run(executeTool)

    expect(executeTool).toHaveBeenCalledWith('solicitar_demo', { cuando: 'jueves' })
    expect(result.reply).toBe('Anoto el jueves.')
    expect(result.tools).toEqual(['solicitar_demo'])

    // Second call carries the whole assistant turn — thinking block
    // included, untouched — followed by the tool result.
    const second = callArgs(1).messages
    expect(second).toHaveLength(3)
    expect(second[1]).toEqual({ role: 'assistant', content: assistantTurn })
    expect(second[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tu_solicitar_demo',
          content: TOOL_RESULT.demoRequested,
        },
      ],
    })
  })

  it('sends the very same system prompt on every call of a turn', async () => {
    // Regression: the model's thinking is signed against the prompt it
    // was produced under. A system text that changed between tool
    // rounds made the API reject the second call ("Invalid signature in
    // thinking block") and the customer got no answer.
    h.call
      .mockResolvedValueOnce(response([toolUse('calificar', { resumen: 'x' })], 'tool_use'))
      .mockResolvedValueOnce(response([toolUse('guardar_lead', {})], 'tool_use'))
      .mockResolvedValueOnce(response([text('Listo.')], 'end_turn'))

    await run()

    expect(h.call).toHaveBeenCalledTimes(3)
    expect(callArgs(1).system).toBe(callArgs(0).system)
    expect(callArgs(2).system).toBe(callArgs(0).system)
    expect(JSON.stringify(callArgs(2).system)).toBe(JSON.stringify(SYSTEM))
  })

  it('does not mutate the transcript it was given', async () => {
    h.call
      .mockResolvedValueOnce(response([toolUse('calificar')], 'tool_use'))
      .mockResolvedValueOnce(response([text('ok')], 'end_turn'))
    await run()
    expect(USER).toHaveLength(1)
  })

  it('stays silent when the model answers with the sentinel', async () => {
    h.call.mockResolvedValueOnce(response([text('NO_RESPONDER')], 'end_turn'))
    const result = await run()
    expect(result).toMatchObject({ reply: '', silent: true, problem: null })
  })

  it('retries once with twice the room when the reply is cut off', async () => {
    h.call
      .mockResolvedValueOnce(response([text('Hola, te cuen')], 'max_tokens'))
      .mockResolvedValueOnce(response([text('Hola, te cuento.')], 'end_turn'))
    const result = await run()
    expect(callArgs(0).maxTokens).toBe(AGENT_MAX_TOKENS)
    expect(callArgs(1).maxTokens).toBe(AGENT_MAX_TOKENS * 2)
    expect(result.reply).toBe('Hola, te cuento.')
    // Both calls are paid for, so both are counted.
    expect(result.usage?.promptTokens).toBe(20)
  })

  it('never sends half a message', async () => {
    h.call
      .mockResolvedValueOnce(response([text('Hola, te cuen')], 'max_tokens'))
      .mockResolvedValueOnce(response([text('Hola, te cuento que')], 'max_tokens'))
    const result = await run()
    expect(result).toMatchObject({ reply: '', problem: 'truncated' })
  })

  it('reports a refusal instead of sending it', async () => {
    h.call.mockResolvedValueOnce(response([text('No puedo ayudar con eso')], 'refusal'))
    const result = await run()
    expect(result).toMatchObject({ reply: '', problem: 'refusal', silent: false })
  })

  it('uses the text written next to a tool call when nothing follows it', async () => {
    h.call
      .mockResolvedValueOnce(
        response([text('Listo, lo dejo anotado.'), toolUse('guardar_lead')], 'tool_use'),
      )
      .mockResolvedValueOnce(response([], 'end_turn'))
    const result = await run()
    expect(result.reply).toBe('Listo, lo dejo anotado.')
    expect(result.problem).toBeNull()
  })

  it('flags an empty turn as a problem, not as silence', async () => {
    h.call.mockResolvedValueOnce(response([], 'end_turn'))
    const result = await run()
    expect(result).toMatchObject({ reply: '', silent: false, problem: 'empty' })
  })

  it('keeps going when a tool fails', async () => {
    h.call
      .mockResolvedValueOnce(response([toolUse('guardar_lead')], 'tool_use'))
      .mockResolvedValueOnce(response([text('Seguimos.')], 'end_turn'))
    const executeTool = vi.fn(async () => {
      throw new Error('db down')
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await run(executeTool)

    expect(result.reply).toBe('Seguimos.')
    const toolResult = callArgs(1).messages[2].content[0]
    expect(toolResult).toMatchObject({ content: TOOL_RESULT.failed })
    errorSpy.mockRestore()
  })

  it('answers an unknown tool without running anything', async () => {
    h.call
      .mockResolvedValueOnce(response([toolUse('borrar_todo')], 'tool_use'))
      .mockResolvedValueOnce(response([text('ok')], 'end_turn'))
    const executeTool = vi.fn(async () => 'x')
    const result = await run(executeTool)
    expect(executeTool).not.toHaveBeenCalled()
    expect(result.tools).toEqual([])
    expect(callArgs(1).messages[2].content[0]).toMatchObject({
      content: TOOL_RESULT.unknown,
    })
  })

  it('stops after the round limit even if the model keeps calling tools', async () => {
    h.call.mockResolvedValue(
      response([text('Un momento.'), toolUse('calificar')], 'tool_use'),
    )
    const result = await run()
    expect(h.call).toHaveBeenCalledTimes(AGENT_MAX_TOOL_ROUNDS)
    expect(result.reply).toBe('Un momento.')
  })

  it('stops asking for more rounds once the turn is out of time', async () => {
    h.call.mockResolvedValue(
      response([text('Anotado.'), toolUse('calificar')], 'tool_use'),
    )
    let now = 0
    const result = await runAgentTurn({
      apiKey: 'k',
      model: 'm',
      system: SYSTEM,
      messages: USER,
      executeTool: async () => {
        now += 60_000 // the tool round "took" a minute
        return 'ok'
      },
      timeoutMs: 1000,
      nowMs: () => now,
    })
    expect(h.call).toHaveBeenCalledTimes(1)
    expect(result.reply).toBe('Anotado.')
  })

  it('counts cached tokens as prompt tokens', async () => {
    h.call.mockResolvedValueOnce(
      response([text('hola')], 'end_turn', {
        input_tokens: 12,
        output_tokens: 30,
        cache_read_input_tokens: 4000,
        cache_creation_input_tokens: 100,
      }),
    )
    const result = await run()
    expect(result.usage).toEqual({
      promptTokens: 4112,
      completionTokens: 30,
      totalTokens: 4142,
    })
  })

  it('lets a provider failure reach the caller', async () => {
    h.call.mockRejectedValueOnce(new Error('boom'))
    await expect(run()).rejects.toThrow('boom')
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
    { key: 'senal_1', label: 'Tiene dolor ahora', points: 40 },
    { key: 'senal_2', label: 'Vive en Temuco', points: 30 },
    { key: 'senal_3', label: 'Puede venir esta semana', points: 30 },
  ],
}

describe('toolProtocolFor', () => {
  it('is the built-in protocol, word for word, without a profile', () => {
    expect(toolProtocolFor(null)).toBe(DEFAULT_TOOL_PROTOCOL)
    expect(toolProtocolFor(undefined)).toBe(DEFAULT_TOOL_PROTOCOL)
  })

  it('rewrites exactly the three lines that speak of companies and demos', () => {
    const base = DEFAULT_TOOL_PROTOCOL.split('\n')
    const own = toolProtocolFor(CLINIC).split('\n')
    expect(own).toHaveLength(base.length)
    const changed = base.flatMap((line, i) => (line === own[i] ? [] : [i]))
    // If the built-in wording is ever edited, the replacements stop
    // matching and this is where it shows.
    expect(changed.map((i) => base[i].split(':')[0])).toEqual([
      '- guardar_lead',
      '- calificar',
      '- solicitar_demo',
    ])
    expect(changed.map((i) => own[i].split(':')[0])).toEqual([
      '- guardar_lead',
      '- calificar',
      '- solicitar_demo',
    ])
  })

  it('names the account step and stops asking a person for a company', () => {
    const own = toolProtocolFor(CLINIC)
    expect(own).toContain('acepte el siguiente paso (hora de evaluación)')
    expect(own).toContain('cuando tengas el nombre de la persona (y su empresa, si la tiene)')
    expect(own).not.toMatch(/una demo o reunión|algo nuevo de su empresa/)
  })

  it('keeps asking for the company when the account sells to companies', () => {
    expect(toolProtocolFor({ ...CLINIC, sellsTo: 'empresas' })).toContain(
      '- guardar_lead: cuando tengas nombre y empresa,',
    )
  })
})

describe('buildAgentSystem with an account profile', () => {
  const args = {
    userPrompt: 'Guion de la clínica',
    knowledge: [],
    state: 'Ya registrado en este chat: nada todavía.',
    timezone: 'America/Santiago',
    now: new Date('2026-12-14T13:32:00Z'),
  }

  it('is unchanged when the profile is absent or null', () => {
    expect(buildAgentSystem({ ...args, profile: null })).toEqual(buildAgentSystem(args))
  })

  it('appends the account protocol to a script that has no tool rules', () => {
    const [cached] = buildAgentSystem({ ...args, profile: CLINIC })
    expect(cached.text).toBe(`Guion de la clínica\n\n${toolProtocolFor(CLINIC)}`)
  })

  it('leaves a script with its own tool rules alone', () => {
    const script = 'Usa solicitar_demo cuando pida una visita.'
    const [cached] = buildAgentSystem({ ...args, userPrompt: script, profile: CLINIC })
    expect(cached.text).toBe(script)
  })
})

describe('runAgentTurn tools', () => {
  it('sends the built-in tools unless it is given others', async () => {
    h.call.mockResolvedValue(response([text('hola')], 'end_turn'))
    await run()
    expect(callArgs(0).tools).toBe(AGENT_TOOLS)
  })

  it('sends the account tools on every round of the turn', async () => {
    const tools = agentToolsFor(CLINIC)
    h.call
      .mockResolvedValueOnce(response([toolUse('calificar', { senal_1: true })], 'tool_use'))
      .mockResolvedValueOnce(response([text('listo')], 'end_turn'))
    await runAgentTurn({
      apiKey: 'sk-ant-test',
      model: 'claude-test',
      system: SYSTEM,
      messages: USER,
      tools,
      executeTool: async () => 'ok',
      timeoutMs: 1000,
    })
    expect(callArgs(0).tools).toBe(tools)
    expect(callArgs(1).tools).toBe(tools)
  })
})

describe('where the person came from', () => {
  const args = { userPrompt: 'Guion', knowledge: [], state: 'Nada.', timezone: 'UTC', now: new Date(0) }

  it('tells the model what the ad was about, outside the cached block', () => {
    const [cached, dynamic] = buildAgentSystem({
      ...args,
      referralSource: { source_type: 'ad', headline: 'Que el pedido llegue solo a tu ERP' },
    })
    expect(dynamic.text).toContain('un anuncio: «Que el pedido llegue solo a tu ERP»')
    expect(cached.text).not.toContain('ERP')
  })

  it('changes nothing for someone who wrote on their own', () => {
    expect(buildAgentSystem({ ...args, referralSource: null })).toEqual(buildAgentSystem(args))
  })
})
