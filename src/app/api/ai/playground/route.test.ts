import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSalesProfile } from '@/lib/ai/agent/profile'
import { AGENT_TOOLS, TOOL_RESULT, toolResultsFor } from '@/lib/ai/agent/tools'

// The Playground must rehearse the agent the customer will meet: the
// same tools, rules and scoring the live number uses for this account.

const h = vi.hoisted(() => ({
  config: null as Record<string, unknown> | null,
  runAgentTurn: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async () => ({
    supabase: {},
    accountId: 'acct-1',
    userId: 'user-1',
    role: 'agent',
  })),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth' }, { status: 403 })),
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'limited' }, { status: 429 }),
  RATE_LIMITS: { aiDraft: {} },
}))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: vi.fn(async () => h.config) }))
vi.mock('@/lib/ai/knowledge', () => ({ retrieveKnowledge: vi.fn(async () => []) }))
vi.mock('@/lib/ai/generate', () => ({ generateReply: vi.fn() }))
vi.mock('@/lib/ai/agent/run', async (original) => ({
  ...(await original<typeof import('@/lib/ai/agent/run')>()),
  runAgentTurn: h.runAgentTurn,
}))

import { POST } from './route'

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

const BASE = {
  provider: 'anthropic',
  model: 'claude-test',
  apiKey: 'sk-ant-test',
  systemPrompt: 'Guion de prueba',
  agentMode: true,
  agentTimezone: 'America/Santiago',
}

const post = async (body: Record<string, unknown>) => {
  const res = await POST(
    new Request('http://localhost/api/ai/playground', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: await res.json() }
}

const MESSAGES = [{ role: 'user', content: 'Hola, me duele una muela' }]

beforeEach(() => {
  h.config = { ...BASE }
  h.runAgentTurn.mockReset()
  h.runAgentTurn.mockResolvedValue({ reply: 'Hola', silent: false, problem: null, tools: [] })
})

describe('POST /api/ai/playground in sales-agent mode', () => {
  it('rehearses the built-in agent for an account without a profile', async () => {
    let result = ''
    h.runAgentTurn.mockImplementation(async (args) => {
      result = await args.executeTool('calificar', {
        vende_a_empresas: true,
        problema_claro: true,
        pedidos_habituales: true,
        decide: true,
        resumen: 'Distribuidora',
      })
      return { reply: 'ok', silent: false, problem: null, tools: [] }
    })
    const { status, body } = await post({
      messages: MESSAGES,
      actions: [{ tool: 'solicitar_demo', detail: 'jueves' }],
    })

    expect(status).toBe(200)
    const args = h.runAgentTurn.mock.calls[0][0]
    expect(args.tools).toBe(AGENT_TOOLS)
    expect(args.system[0].text).toContain('apenas pida o acepte una demo o reunión')
    expect(args.system[1].text).toContain('reunión anotada para jueves')
    expect(result).toBe(TOOL_RESULT.qualifiedHot)
    expect(body.step_label).toBeNull()
    expect(body.actions).toEqual([{ tool: 'calificar', detail: 'Puntaje 75/100. Distribuidora' }])
  })

  it('rehearses the account’s own qualification when it has one', async () => {
    h.config = { ...BASE, agentProfile: CLINIC }
    let result = ''
    h.runAgentTurn.mockImplementation(async (args) => {
      result = await args.executeTool('calificar', {
        senal_1: true,
        senal_2: true,
        resumen: 'Muela rota',
      })
      return { reply: 'ok', silent: false, problem: null, tools: [] }
    })
    const { body } = await post({
      messages: MESSAGES,
      actions: [{ tool: 'solicitar_demo', detail: 'jueves' }],
    })

    const args = h.runAgentTurn.mock.calls[0][0]
    const calificar = args.tools.find((t: { name: string }) => t.name === 'calificar')
    expect(Object.keys(calificar.input_schema.properties).slice(0, 3)).toEqual([
      'senal_1',
      'senal_2',
      'senal_3',
    ])
    expect(args.system[0].text).toContain('acepte el siguiente paso (hora de evaluación)')
    expect(args.system[1].text).toContain('siguiente paso anotado (hora de evaluación) para jueves')
    expect(result).toBe(toolResultsFor(CLINIC).qualifiedHot)
    expect(body.step_label).toBe('hora de evaluación')
    expect(body.actions).toEqual([{ tool: 'calificar', detail: 'Puntaje 70/100. Muela rota' }])
  })
})
