import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const h = vi.hoisted(() => ({ db: null as unknown, role: vi.fn(), text: vi.fn(), thread: vi.fn(), get: vi.fn(), create: vi.fn() }))
vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/auth/account', () => {
  const ctx = async (min?: string) => ({ accountId: 'acc', userId: 'u1', role: await h.role(min) })
  return { requireRole: ctx, getCurrentAccount: ctx, toErrorResponse: (e: unknown) => { throw e } }
})
vi.mock('@/lib/automations/meta-send', () => ({ engineSendText: h.text, engineSendTemplate: vi.fn() }))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ resolveConversationByPhone: h.thread }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v }))
vi.mock('@/lib/voice/elevenlabs', async (actual) => ({ ...(await actual<object>()), getAgent: h.get, createAgent: h.create }))

import { PATCH, POST } from './route'
import { GET, POST as SETTINGS } from './settings/route'

const FELIPE = '11111111-1111-4111-8111-111111111111'
const STRANGER = '22222222-2222-4222-8222-222222222222'
const NOW = Date.parse('2027-01-02T12:00:00-03:00')
let tables: MemoryTables

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.thread.mockResolvedValue({ conversationId: 'chat-1', contactId: FELIPE })
  h.get.mockResolvedValue({
    conversation_config: { agent: { prompt: { llm: 'claude-sonnet-5-5', prompt: 'secret script' } }, tts: { voice_id: 'v1', speed: 1, agent_output_audio_format: 'x' } },
  })
  h.create.mockResolvedValue('agent-visits')
  tables = {
    accounts: [{ id: 'acc', name: 'Propiedades Ejemplo', owner_user_id: 'u1', visits_on: true, demo_world: null }],
    ai_configs: [{ account_id: 'acc', agent_timezone: 'America/Santiago', handoff_agent_id: 'u1' }],
    voice_configs: [{ account_id: 'acc', api_key: 'k', webhook_secret: 's', agent_id: 'ag', phone_number_id: 'n1', outbound_enabled: true, visit_calls: false }],
    contacts: [{ id: FELIPE, account_id: 'acc', name: 'Felipe', phone: '56900000001' }, { id: STRANGER, account_id: 'other' }],
    conversations: [{ id: 'chat-1', account_id: 'acc', contact_id: FELIPE, last_inbound_at: new Date(NOW - 60_000).toISOString() }],
    pipeline_stages: ['Interesado', 'Visita confirmada', 'Visita realizada', 'Cliente'].map((name, position) => ({ id: `s${position}`, name, position, pipeline_id: 'p' })),
    deals: [{ id: 'd1', account_id: 'acc', contact_id: FELIPE, pipeline_id: 'p', stage_id: 's0', status: 'open' }],
    care_items: [], tags: [], message_templates: [], notifications: [], voice_calls: [],
  }
  h.db = createMemoryDb(tables)
})
afterEach(() => vi.useRealTimers())

const send = (route: (r: Request) => Promise<Response>, body: unknown) =>
  route(new Request('http://localhost/api/visits', { method: 'POST', body: JSON.stringify(body) }))
const booking = { contact_id: FELIPE, title: 'Depto. 1204', day: '2027-01-04', clock: '11:00', seller: 'Tomás', seller_phone: '+56 9 0000 0009' }

describe('POST /api/visits', () => {
  it('confirms the visit, moves the deal and writes to the customer', async () => {
    expect((await send(POST, booking)).status).toBe(200)
    expect(h.role).toHaveBeenCalledWith('agent')
    expect(tables.care_items).toHaveLength(1)
    expect(tables.care_items[0]).toMatchObject({
      status: 'doing', starts_at: '2027-01-04T14:00:00.000Z', seller: 'Tomás', seller_phone: '+56900000009', problem: null,
    })
    expect(tables.deals[0].stage_id).toBe('s1')
    expect(h.text).toHaveBeenCalledTimes(1)
  })

  it('says a change of hour, not the same one twice', async () => {
    await send(POST, booking)
    await send(POST, { ...booking, seller: 'Marcela', seller_phone: '' })
    expect(h.text).toHaveBeenCalledTimes(1)
    await send(POST, { ...booking, clock: '12:00' })
    expect(h.text).toHaveBeenCalledTimes(2)
    expect(tables.care_items).toHaveLength(1)
  })

  it('takes down one that already happened without confirming it', async () => {
    expect((await send(POST, { ...booking, day: '2026-12-30' })).status).toBe(200)
    expect(h.text).not.toHaveBeenCalled()
    expect((await send(POST, { ...booking, day: '2026-12-01' })).status).toBe(400)
  })

  it.each([
    ['a day that does not exist', { day: '2027-02-30' }],
    ['no hour', { clock: '' }],
    ['a phone without its country', { seller_phone: '900000009' }],
    ['a phone of nobody', { seller: '' }],
  ])('refuses %s', async (_name, over) => {
    expect((await send(POST, { ...booking, ...over })).status).toBe(400)
    expect(tables.care_items).toHaveLength(0)
  })

  it("never writes on another account's person", async () => {
    expect((await send(POST, { ...booking, contact_id: STRANGER })).status).toBe(404)
  })
})

describe('PATCH /api/visits', () => {
  it('writes the result down, with the reason in the deal, and can correct it', async () => {
    const id = '33333333-3333-4333-8333-333333333333'
    tables.care_items = [{ id, account_id: 'acc', contact_id: FELIPE, kind: 'visit', status: 'doing', starts_at: '2027-01-01T14:00:00.000Z' }]
    await send(PATCH, { id, outcome: 'declined', reason: 'cocina muy chica' })
    expect(tables.care_items[0]).toMatchObject({ status: 'done', outcome: 'declined', outcome_note: 'Cocina muy chica', outcome_by: 'team' })
    expect(tables.deals[0]).toMatchObject({ stage_id: 's2', lost_reason: 'Cocina muy chica', status: 'open' })
    await send(PATCH, { id, outcome: 'interested' })
    expect(tables.care_items[0].outcome).toBe('interested')
    expect((await send(PATCH, { id, outcome: 'sold' })).status).toBe(400)
    tables.care_items[0].account_id = 'other'
    expect((await send(PATCH, { id, outcome: 'declined' })).status).toBe(404)
  })
})

describe('/api/visits/settings', () => {
  it('turns calls on once, with the voice of the agent that already calls', async () => {
    expect((await send(SETTINGS, { calls: true })).status).toBe(200)
    expect(h.role).toHaveBeenCalledWith('admin')
    const [, agent] = h.create.mock.calls[0]
    expect(agent.conversation_config.tts).toEqual({ model_id: 'eleven_v4_turbo', voice_id: 'v1', speed: 1 })
    expect(agent.conversation_config.agent.prompt.llm).toBe('claude-sonnet-5-5')
    expect(JSON.stringify(agent)).not.toContain('secret script')
    expect(await (await GET()).json()).toMatchObject({ on: true, calls: true, zone: 'America/Santiago' })
    await send(SETTINGS, { calls: false })
    expect(await (await GET()).json()).toMatchObject({ calls: false })
    await send(SETTINGS, { calls: true })
    expect(h.create).toHaveBeenCalledTimes(1)
  })

  it('does not turn them on when the answer of a call could not come back', async () => {
    tables.voice_configs[0].webhook_secret = null
    expect((await send(SETTINGS, { calls: true })).status).toBe(400)
    expect(tables.voice_configs[0].visit_calls).toBe(false)
  })
})
