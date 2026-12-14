import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_BAD_REQUEST,
  callAnthropicAgent,
  resetAgentEffortCache,
} from './anthropic'
import { AGENT_ANTHROPIC_VERSION } from './defaults'
import { AGENT_TOOLS } from './tools'
import { AiError } from '../types'

const ARGS = {
  apiKey: 'sk-ant-test',
  model: 'claude-test',
  system: [{ type: 'text' as const, text: 'guion' }],
  messages: [
    { role: 'user' as const, content: [{ type: 'text' as const, text: 'hola' }] },
  ],
  tools: AGENT_TOOLS,
  maxTokens: 4000,
  timeoutMs: 1000,
}

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
const fail = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const GOOD = {
  content: [{ type: 'text', text: 'hola' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 2 },
}

let fetchMock: ReturnType<typeof vi.fn>
const sentBody = (n: number) =>
  JSON.parse(fetchMock.mock.calls[n][1].body as string) as Record<string, unknown>

beforeEach(() => {
  resetAgentEffortCache()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('callAnthropicAgent', () => {
  it('sends tools, system blocks and the effort setting', async () => {
    fetchMock.mockResolvedValueOnce(ok(GOOD))

    const res = await callAnthropicAgent(ARGS)

    expect(res).toEqual(GOOD)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init.headers).toMatchObject({
      'x-api-key': 'sk-ant-test',
      'anthropic-version': AGENT_ANTHROPIC_VERSION,
    })
    const body = sentBody(0)
    expect(body.model).toBe('claude-test')
    expect(body.max_tokens).toBe(4000)
    expect(body.output_config).toEqual({ effort: 'medium' })
    expect(body.system).toEqual(ARGS.system)
    expect((body.tools as unknown[]).length).toBe(AGENT_TOOLS.length)
  })

  it('retries without effort for a model that rejects it, and remembers', async () => {
    fetchMock
      .mockResolvedValueOnce(fail(400, 'output_config: Extra inputs are not permitted'))
      .mockResolvedValueOnce(ok(GOOD))
      .mockResolvedValueOnce(ok(GOOD))

    await callAnthropicAgent(ARGS)
    expect(sentBody(0).output_config).toBeDefined()
    expect(sentBody(1).output_config).toBeUndefined()

    // The next call for the same model skips the doomed first attempt.
    await callAnthropicAgent(ARGS)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(sentBody(2).output_config).toBeUndefined()
  })

  it('does not retry a 400 that is about something else', async () => {
    fetchMock.mockResolvedValueOnce(
      fail(400, 'messages.1.content.0: Invalid signature in thinking block'),
    )
    await expect(callAnthropicAgent(ARGS)).rejects.toMatchObject({
      code: AGENT_BAD_REQUEST,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('tells a rejected request apart from an outage', async () => {
    fetchMock.mockResolvedValueOnce(fail(400, 'Could not process image'))
    const rejected = await callAnthropicAgent(ARGS).catch((e) => e)
    expect(rejected).toBeInstanceOf(AiError)
    expect((rejected as AiError).code).toBe(AGENT_BAD_REQUEST)
    expect((rejected as AiError).message).toContain('Could not process image')

    fetchMock.mockResolvedValueOnce(fail(529, 'overloaded'))
    const outage = await callAnthropicAgent(ARGS).catch((e) => e)
    expect((outage as AiError).code).toBe('provider_error')
  })

  it('maps a rejected key to invalid_key', async () => {
    fetchMock.mockResolvedValueOnce(fail(401, 'invalid x-api-key'))
    const err = await callAnthropicAgent(ARGS).catch((e) => e)
    expect(err).toBeInstanceOf(AiError)
    expect(err.code).toBe('invalid_key')
  })

  it('maps a network failure to a typed error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(callAnthropicAgent(ARGS)).rejects.toMatchObject({
      code: 'network_error',
    })
  })

  it('rejects a response without content blocks', async () => {
    fetchMock.mockResolvedValueOnce(ok({ stop_reason: 'end_turn' }))
    await expect(callAnthropicAgent(ARGS)).rejects.toMatchObject({
      code: 'empty_response',
    })
  })
})
