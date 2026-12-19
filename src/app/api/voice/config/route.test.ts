import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  config: null as Record<string, unknown> | null,
  tag: null as { id: string } | null,
  upsert: vi.fn(),
  listAgents: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => {
  const ctx = async () => ({ accountId: 'acc-a', userId: 'user-a' })
  return {
    requireRole: ctx,
    getCurrentAccount: ctx,
    toErrorResponse: (e: unknown) => {
      throw e
    },
  }
})
vi.mock('@/lib/rate-limit', async (original) => ({
  ...(await original<typeof import('@/lib/rate-limit')>()),
  checkRateLimit: () => ({ success: true }),
}))
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: table === 'tags' ? h.tag : h.config, error: null }),
        upsert: async (row: unknown) => (h.upsert(row), { error: null }),
      }
      return chain
    },
  }),
}))
vi.mock('@/lib/voice/elevenlabs', async (original) => ({
  ...(await original<typeof import('@/lib/voice/elevenlabs')>()),
  listAgents: h.listAgents,
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (v: string) => `enc:${v}` }))

import { VoiceApiError } from '@/lib/voice/elevenlabs'
import { GET, POST } from './route'

const post = (body: unknown) =>
  POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  h.config = null
  h.tag = null
  h.listAgents.mockResolvedValue([])
})

describe('/api/voice/config', () => {
  it('never returns the key or the secret', async () => {
    h.config = { id: 'cfg', api_key: 'enc:KEY', webhook_secret: 'enc:SECRET' }
    const text = await (await GET()).text()
    expect(text).not.toMatch(/KEY|SECRET/)
    expect(JSON.parse(text)).toMatchObject({ has_key: true, has_webhook_secret: true })
  })

  it('stores the key encrypted, and only once ElevenLabs takes it', async () => {
    expect((await post({ api_key: 'k' })).status).toBe(200)
    expect(h.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ account_id: 'acc-a', api_key: 'enc:k' }),
    )
    h.upsert.mockClear()
    h.listAgents.mockRejectedValueOnce(new VoiceApiError(401, 'bad key'))
    expect((await post({ api_key: 'k' })).status).toBe(400)
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it("refuses another account's tag, and calls without agent or number", async () => {
    const tag = '11111111-1111-4111-8111-111111111111'
    expect((await post({ completed_tag_id: tag })).status).toBe(400)
    h.config = { api_key: 'enc:k', agent_id: 'ag', phone_number_id: null }
    expect((await post({ outbound_enabled: true })).status).toBe(400)
    expect(h.upsert).not.toHaveBeenCalled()
  })
})
