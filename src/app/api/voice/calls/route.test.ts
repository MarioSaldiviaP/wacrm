import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const h = vi.hoisted(() => ({ db: null as unknown, start: vi.fn(), audio: vi.fn(), role: vi.fn() }))

vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/auth/account', () => {
  const ctx = async (min?: string) => ({
    supabase: h.db, accountId: 'acc-a', userId: 'user-a', role: await h.role(min),
  })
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
vi.mock('@/lib/voice/elevenlabs', async (original) => ({
  ...(await original<typeof import('@/lib/voice/elevenlabs')>()),
  startOutboundCall: h.start,
  getCallAudio: h.audio,
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v }))

import { VoiceApiError } from '@/lib/voice/elevenlabs'
import { POST } from './route'
import { PATCH } from './[id]/route'
import { GET as GET_AUDIO } from './[id]/audio/route'

const MINE = '11111111-1111-4111-8111-111111111111'
const THEIRS = '22222222-2222-4222-8222-222222222222'
let tables: MemoryTables

beforeEach(() => {
  vi.clearAllMocks()
  h.role.mockResolvedValue('admin')
  h.start.mockResolvedValue('conv_1')
  h.audio.mockResolvedValue(new Response('mp3', { headers: { 'content-type': 'audio/mpeg' } }))
  tables = {
    voice_configs: [
      { account_id: 'acc-a', api_key: 'key-a', agent_id: 'ag', phone_number_id: 'pn', outbound_enabled: true },
    ],
    contacts: [
      { id: MINE, account_id: 'acc-a', phone: '56900000001', phone_normalized: '56900000001' },
      { id: THEIRS, account_id: 'acc-b', phone: '56900000002', phone_normalized: '56900000002' },
    ],
    voice_calls: [],
  }
  h.db = createMemoryDb(tables)
})

const REQUEST = '33333333-3333-4333-8333-333333333333'
const call = (over: Record<string, unknown> = {}) =>
  POST(
    new Request('http://localhost/api/voice/calls', {
      method: 'POST',
      body: JSON.stringify({
        request_id: REQUEST,
        confirmation: '0001',
        nombre: 'Persona',
        phone: '+56 9 0000 0001',
        empresa: 'Empresa',
        origen: 'el formulario',
        escenario: 'Hotel pequeño.',
        objetivo: 'Agendar una reunión.',
        ...over,
      }),
    }),
  )

describe('POST /api/voice/calls', () => {
  it('dials the known contact, leaves every variable set and records the demo', async () => {
    const res = await call()
    expect(await res.json()).toEqual({ ok: true, contact_id: MINE })
    expect(h.role).toHaveBeenCalledWith('admin')
    expect(h.start).toHaveBeenCalledWith('key-a', {
      agentId: 'ag',
      phoneNumberId: 'pn',
      toNumber: '+56900000001',
      variables: {
        nombre: 'Persona',
        empresa: 'Empresa',
        origen: 'el formulario',
        rubro: 'Hotel pequeño.\nAgendar una reunión.',
        fecha_registro: '',
        whatsapp: '+56900000001',
      },
    })
    expect(tables.voice_calls).toHaveLength(1)
    expect(tables.voice_calls[0]).toMatchObject({
      conversation_id: 'conv_1',
      status: 'started',
      started_by: 'user-a',
      scenario: 'Hotel pequeño.',
      objective: 'Agendar una reunión.',
    })
  })

  it("creates its own contact for a phone only another account has", async () => {
    await call({ phone: '+56900000002', confirmation: '0002' })
    expect(tables.contacts).toHaveLength(3)
    expect(tables.contacts[2]).toMatchObject({ account_id: 'acc-a', phone: '56900000002' })
    expect(tables.voice_calls[0].contact_id).toBe(tables.contacts[2].id)
  })

  it.each([
    ['calls are off', 403, () => (tables.voice_configs[0].outbound_enabled = false), {}],
    ['the account has no voice', 403, () => (tables.voice_configs = []), {}],
    ['the origin is missing', 400, () => {}, { origen: ' ' }],
    ['the number has no country code', 400, () => {}, { phone: '900000001' }],
    ['it was not confirmed', 400, () => {}, { confirmation: undefined }],
    ['the confirmation is for another number', 400, () => {}, { confirmation: '0002' }],
    ['the request has no id', 400, () => {}, { request_id: '' }],
  ])('never dials when %s', async (_name, status, arrange, over) => {
    arrange()
    expect((await call(over)).status).toBe(status)
    expect(h.start).not.toHaveBeenCalled()
    expect(tables.voice_calls).toHaveLength(0)
  })

  it('never dials for someone who is not an admin', async () => {
    h.role.mockRejectedValueOnce(new Error('forbidden'))
    await expect(call()).rejects.toThrow('forbidden')
    expect(h.start).not.toHaveBeenCalled()
  })

  it('does not ring the same person twice in a row', async () => {
    await call()
    expect((await call({ request_id: MINE })).status).toBe(409)
    expect(h.start).toHaveBeenCalledTimes(1)
  })

  it('dials once when two identical requests race past the check', async () => {
    const real = h.db as ReturnType<typeof createMemoryDb>
    h.db = {
      ...real,
      from: (table: string) => {
        const q = real.from(table)
        // What the (account_id, conversation_id) constraint answers.
        if (table === 'voice_calls') q.insert = async () => ({ error: { code: '23505', message: 'dup' } })
        return q
      },
    }
    expect((await call()).status).toBe(409)
    expect(h.start).not.toHaveBeenCalled()
  })

  it('frees the contact after a refusal, and holds it when the call may have gone out', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.start.mockRejectedValueOnce(new VoiceApiError(422, 'no'))
    expect((await call()).status).toBe(502)
    expect(tables.voice_calls[0].status).toBe('failed')

    h.start.mockRejectedValueOnce(new Error('timeout'))
    expect((await call({ request_id: MINE })).status).toBe(502)
    expect(tables.voice_calls[1].status).toBe('started')
    expect((await call({ request_id: THEIRS })).status).toBe(409)
    expect(h.start).toHaveBeenCalledTimes(2)
  })
})

describe('PATCH /api/voice/calls/[id]', () => {
  const patch = (id: string, body: unknown) =>
    PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    })

  beforeEach(() => {
    tables.voice_calls.push({ id: MINE, account_id: 'acc-a' }, { id: THEIRS, account_id: 'acc-b' })
  })

  it('saves the record, with blanks as empty', async () => {
    expect((await patch(MINE, { outcome: 'meeting', pain: ' ', answered: true })).status).toBe(200)
    expect(tables.voice_calls[0]).toMatchObject({ outcome: 'meeting', pain: null, answered: true })
  })

  it("refuses another account's call, unknown values and foreign columns", async () => {
    expect((await patch(THEIRS, { outcome: 'won' })).status).toBe(404)
    expect((await patch(MINE, { outcome: 'great' })).status).toBe(400)
    expect((await patch(MINE, { case_public: true, account_id: 'acc-b' })).status).toBe(400)
    expect(tables.voice_calls[1]).toEqual({ id: THEIRS, account_id: 'acc-b' })
  })

  it("takes the customer's authorization from an admin only", async () => {
    const body = { case_authorization: 'Por correo, 18 de diciembre' }
    h.role.mockResolvedValueOnce('agent')
    expect((await patch(MINE, body)).status).toBe(403)
    expect((await patch(MINE, body)).status).toBe(200)
  })
})

describe('GET /api/voice/calls/[id]/audio', () => {
  const audio = (id: string) =>
    GET_AUDIO(new Request('http://localhost/x'), { params: Promise.resolve({ id }) })

  it("plays the account's recording and never another account's", async () => {
    tables.voice_calls.push(
      { id: MINE, account_id: 'acc-a', conversation_id: 'conv_a', has_audio: true },
      { id: THEIRS, account_id: 'acc-b', conversation_id: 'conv_b', has_audio: true },
    )
    const ok = await audio(MINE)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('audio/mpeg')
    expect((await audio(THEIRS)).status).toBe(404)
    expect(h.audio.mock.calls).toEqual([['key-a', 'conv_a']])
  })
})
