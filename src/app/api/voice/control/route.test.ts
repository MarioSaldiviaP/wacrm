import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  config: null as Record<string, unknown> | null,
  role: vi.fn(),
  update: vi.fn(),
  createTool: vi.fn(async (_key: string, tool: { name: string }) => `tool-${tool.name}`),
  createAgent: vi.fn<(key: string, agent: unknown) => Promise<string>>(async () => 'agent-new'),
  getSignedUrl: vi.fn(async () => 'wss://signed'),
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => (h.role(role), { accountId: 'acc-a', userId: 'user-a' }),
  toErrorResponse: (e: unknown) => { throw e },
}))
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({ from: () => ({ update: (row: unknown) => ({ eq: async (_: string, id: string) => (h.update(row, id), { error: null }) }) }) }),
}))
vi.mock('@/lib/voice/config', () => ({
  loadVoiceConfig: async () => h.config,
  voiceApiKey: (c: { api_key?: string } | null) => c?.api_key ?? null,
}))
vi.mock('@/lib/voice/elevenlabs', () => ({ createTool: h.createTool, createAgent: h.createAgent, getSignedUrl: h.getSignedUrl }))

import { GET, POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  h.config = { api_key: 'k', control_agent_id: null, note_voice_id: 'v1' }
})

describe('voice control', () => {
  it('gives an address only to who can act, and only once there is an agent', async () => {
    expect((await GET()).status).toBe(409)
    h.config!.control_agent_id = 'agent-1'
    expect(await (await GET()).json()).toEqual({ url: 'wss://signed' })
    expect(h.getSignedUrl).toHaveBeenCalledWith('k', 'agent-1')
    expect(h.role).toHaveBeenCalledWith('agent')
  })

  it('creates one private, capped agent for its own account', async () => {
    expect((await POST()).status).toBe(200)
    expect(h.role).toHaveBeenCalledWith('admin')
    const agent = h.createAgent.mock.calls[0][1] as ReturnType<typeof import('@/lib/voice/control-agent').controlAgent>
    expect(agent.platform_settings.auth.enable_auth).toBe(true)
    expect(agent.platform_settings.call_limits.daily_limit).toBeGreaterThan(0)
    expect(agent.conversation_config.agent.prompt.tool_ids).toEqual(['tool-get_briefing', 'tool-show_screen', 'tool-find_customer'])
    expect(agent.conversation_config.tts.voice_id).toBe('v1')
    expect(h.update).toHaveBeenCalledWith({ control_agent_id: 'agent-new' }, 'acc-a')
  })

  it('does not create a second one, nor one without a key', async () => {
    h.config!.control_agent_id = 'agent-1'
    expect((await POST()).status).toBe(200)
    h.config = null
    expect((await POST()).status).toBe(400)
    expect(h.createTool).not.toHaveBeenCalled()
  })
})
