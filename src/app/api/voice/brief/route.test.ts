import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ role: vi.fn(), config: vi.fn(), generate: vi.fn() }))

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: () => {},
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.role,
  toErrorResponse: (e: unknown) => {
    throw e
  },
}))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.config }))
vi.mock('@/lib/ai/generate', () => ({ generateReply: h.generate }))

import { POST } from './route'

const post = (text: string) =>
  POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ text }) }))

beforeEach(() => {
  h.role.mockResolvedValue({ accountId: 'acc-a', userId: 'user-a' })
  h.config.mockResolvedValue({ provider: 'anthropic', model: 'm' })
  h.generate.mockResolvedValue({ text: '{"nombre":"Ricardo","origen":"una feria"}', usage: null })
})

describe('POST /api/voice/brief', () => {
  it('returns the card without the origin the model made up', async () => {
    const { brief } = await (await post('Llama a Ricardo')).json()
    expect(brief).toMatchObject({ nombre: 'Ricardo', origen: '' })
    expect(h.role).toHaveBeenCalledWith('admin')
  })

  it('spends nothing with no text or no AI configured', async () => {
    expect((await post(' ')).status).toBe(400)
    h.config.mockResolvedValue(null)
    expect((await post('Llama a Ricardo')).status).toBe(400)
    expect(h.generate).not.toHaveBeenCalled()
  })
})
