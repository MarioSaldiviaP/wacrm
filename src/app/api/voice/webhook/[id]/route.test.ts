import crypto from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const h = vi.hoisted(() => ({ db: null as unknown, addTag: vi.fn() }))

vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/contacts/tag-events', () => ({ addContactTagAndDispatch: h.addTag }))
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => v.replace('enc:', ''),
  encrypt: (v: string) => `enc:${v}`,
}))

import { POST } from './route'

const CONFIG_A = '11111111-1111-4111-8111-111111111111'
const CONFIG_B = '22222222-2222-4222-8222-222222222222'
const PHONE = '+56900000001'

let tables: MemoryTables

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  tables = {
    accounts: [
      { id: 'acc-a', owner_user_id: 'owner-a' },
      { id: 'acc-b', owner_user_id: 'owner-b' },
    ],
    voice_configs: [
      { id: CONFIG_A, account_id: 'acc-a', webhook_secret: 'enc:secret-a', completed_tag_id: 'tag-a' },
      { id: CONFIG_B, account_id: 'acc-b', webhook_secret: 'enc:secret-b', completed_tag_id: 'tag-b' },
    ],
    voice_calls: [],
    contacts: [],
  }
  h.db = createMemoryDb(tables)
})

function event(over: Record<string, unknown> = {}, accepts: unknown = true) {
  return {
    type: 'post_call_transcription',
    data: {
      conversation_id: 'conv_1',
      agent_name: 'Agente',
      has_audio: true,
      transcript: [
        { role: 'agent', message: 'Hola, ¿hablo con Persona Ejemplo?', time_in_call_secs: 0 },
        { role: 'user', message: 'Sí, dígame.', time_in_call_secs: 4 },
        { role: 'agent', message: null, time_in_call_secs: 5 },
      ],
      metadata: {
        start_time_unix_secs: 1_790_000_000,
        call_duration_secs: 92,
        phone_call: { direction: 'outbound', external_number: PHONE },
      },
      analysis: {
        transcript_summary: 'Pidió información.',
        data_collection_results: { acepta_whatsapp: { value: accepts } },
      },
      conversation_initiation_client_data: {
        dynamic_variables: { nombre: 'Persona Ejemplo', empresa: 'Empresa Ejemplo' },
      },
      ...over,
    },
  }
}

function send(
  configId: string,
  payload: unknown,
  { secret = 'secret-a', ageSecs = 0, header }: { secret?: string; ageSecs?: number; header?: string | null } = {},
) {
  const body = JSON.stringify(payload)
  const t = Math.floor(Date.now() / 1000) - ageSecs
  const mac = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
  const signature = header === undefined ? `t=${t},v0=${mac}` : header
  return POST(
    new Request('http://localhost/api/voice/webhook/x', {
      method: 'POST',
      body,
      headers: signature ? { 'ElevenLabs-Signature': signature } : {},
    }),
    { params: Promise.resolve({ id: configId }) },
  )
}

describe('POST /api/voice/webhook/[id]: signature', () => {
  it.each([
    ['no header', { header: null }],
    ['a malformed header', { header: 't=abc,v0=zz' }],
    ['the wrong secret', { secret: 'other' }],
    ["another account's secret", { secret: 'secret-b' }],
    ['an old delivery', { ageSecs: 31 * 60 }],
  ])('refuses %s and writes nothing', async (_name, opts) => {
    const res = await send(CONFIG_A, event(), opts)
    expect(res.status).toBe(401)
    expect(tables.voice_calls).toHaveLength(0)
    expect(tables.contacts).toHaveLength(0)
    expect(h.addTag).not.toHaveBeenCalled()
  })

  it('refuses an unknown webhook and one with no secret', async () => {
    expect((await send('33333333-3333-4333-8333-333333333333', event())).status).toBe(401)
    expect((await send('not-a-uuid', event())).status).toBe(401)
    tables.voice_configs[0].webhook_secret = null
    expect((await send(CONFIG_A, event(), { secret: '' })).status).toBe(401)
  })
})

describe('POST /api/voice/webhook/[id]: a finished call', () => {
  it('creates the contact, saves the call and adds the tag', async () => {
    const res = await send(CONFIG_A, event())
    expect(res.status).toBe(200)
    expect(tables.contacts).toHaveLength(1)
    expect(tables.contacts[0]).toMatchObject({ account_id: 'acc-a', name: 'Persona Ejemplo' })
    expect(tables.voice_calls).toHaveLength(1)
    expect(tables.voice_calls[0]).toMatchObject({
      account_id: 'acc-a',
      contact_id: tables.contacts[0].id,
      status: 'done',
      duration_secs: 92,
      summary: 'Pidió información.',
      accepts_whatsapp: true,
      has_audio: true,
    })
    expect(tables.voice_calls[0].transcript).toHaveLength(2)
    expect(h.addTag).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-a',
        contactId: tables.contacts[0].id,
        tagId: 'tag-a',
      }),
    )
  })

  it('opens the WhatsApp thread the follow-up needs, once, and only on a yes', async () => {
    tables.whatsapp_config = [{ id: 'wa-a', account_id: 'acc-a' }]
    tables.conversations = []
    // `phone_normalized` is a generated column; the stand-in has none.
    tables.contacts = [{ id: 'c-1', account_id: 'acc-a', phone: '56900000001', phone_normalized: '56900000001' }]
    await send(CONFIG_A, event({ conversation_id: 'conv_no' }, false))
    expect(tables.conversations).toHaveLength(0)
    h.addTag.mockImplementationOnce(async () => expect(tables.conversations).toHaveLength(1))
    await send(CONFIG_A, event())
    await send(CONFIG_A, event({ conversation_id: 'conv_2' }))
    expect(h.addTag).toHaveBeenCalled()
    expect(tables.conversations).toHaveLength(1)
    expect(tables.conversations[0]).toMatchObject({ account_id: 'acc-a', contact_id: 'c-1' })
  })

  it('does its work once when the same call is delivered again', async () => {
    await send(CONFIG_A, event())
    const again = await send(CONFIG_A, event())
    expect(await again.json()).toMatchObject({ result: 'duplicate' })
    expect(tables.voice_calls).toHaveLength(1)
    expect(tables.contacts).toHaveLength(1)
    expect(h.addTag).toHaveBeenCalledTimes(1)
  })

  it('finishes a delivery that failed half way', async () => {
    h.addTag.mockRejectedValueOnce(new Error('down'))
    expect((await send(CONFIG_A, event())).status).toBe(500)
    expect((await send(CONFIG_A, event())).status).toBe(200)
    expect(tables.voice_calls).toHaveLength(1)
    expect(h.addTag).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['said no', false],
    ['was not asked', undefined],
  ])('adds no tag when the person %s', async (_name, accepts) => {
    await send(CONFIG_A, event({}, accepts ?? null))
    expect(tables.voice_calls).toHaveLength(1)
    expect(h.addTag).not.toHaveBeenCalled()
  })

  it('adds no tag when nobody spoke', async () => {
    await send(CONFIG_A, event({ transcript: [{ role: 'agent', message: 'Hola' }] }))
    expect(h.addTag).not.toHaveBeenCalled()
  })

  it('does not name an incoming caller after the sample variables', async () => {
    const metadata = { phone_call: { direction: 'inbound', external_number: PHONE } }
    await send(CONFIG_A, event({ metadata }))
    expect(tables.contacts).toHaveLength(1)
    expect(tables.contacts[0].name).not.toBe('Persona Ejemplo')
  })

  it('completes the row the "Call" button created', async () => {
    tables.voice_calls.push({
      id: 'call-1', account_id: 'acc-a', contact_id: 'contact-1',
      conversation_id: 'conv_1', status: 'started', processed_at: null,
    })
    await send(CONFIG_A, event())
    expect(tables.contacts).toHaveLength(0)
    expect(tables.voice_calls).toHaveLength(1)
    expect(tables.voice_calls[0]).toMatchObject({ contact_id: 'contact-1', status: 'done' })
  })
})

describe('POST /api/voice/webhook/[id]: the demonstration', () => {
  const started = (over: Record<string, unknown> = {}) =>
    tables.voice_calls.push({
      id: 'call-1', account_id: 'acc-a', contact_id: 'contact-1',
      conversation_id: 'conv_1', status: 'started', processed_at: null, ...over,
    })
  const analysis = (fields: Record<string, unknown>) => ({
    data_collection_results: Object.fromEntries(
      Object.entries(fields).map(([k, value]) => [k, { value }]),
    ),
  })

  it('keeps version, cost and what the agent collected', async () => {
    started()
    const metadata = { cost_fiat: 0.34, phone_call: { call_result: 'answered' } }
    await send(CONFIG_A, event({
      version_id: 'v1', metadata, analysis: analysis({ interes: 'Alto', dolor: 'Responde tarde' }),
    }))
    expect(tables.voice_calls[0]).toMatchObject({
      agent_version: 'v1', cost_usd: 0.34, answered: true, interest: 'high', pain: 'Responde tarde',
    })
  })

  it('leaves empty what nobody said and never overwrites the team', async () => {
    started({ pain: 'Escrito por el equipo' })
    await send(CONFIG_A, event({ analysis: analysis({ interes: 'quizás', dolor: 'Otro' }) }))
    expect(tables.voice_calls[0].pain).toBe('Escrito por el equipo')
    expect(tables.voice_calls[0]).toMatchObject({ cost_usd: null, agent_version: null })
    expect(tables.voice_calls[0].interest ?? null).toBeNull()
    expect(tables.voice_calls[0].next_step ?? null).toBeNull()
  })

  it('does not count a voicemail as answered', async () => {
    started()
    const metadata = { features_usage: { voicemail_detection: { used: true } } }
    await send(CONFIG_A, event({ metadata }))
    expect(tables.voice_calls[0].answered).toBe(false)
  })
})

describe('POST /api/voice/webhook/[id]: how far the person got', () => {
  const left = (fields: Record<string, unknown>, over: Record<string, unknown> = {}) => event({
    analysis: { transcript_summary: 'Tiene una tienda.', data_collection_results: Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value }])) }, ...over,
  })
  const stageOf = (deal: Record<string, unknown>) => tables.pipeline_stages.find((s) => s.id === deal.stage_id)?.phase

  it('leaves them in the pipeline, with why and what comes next, and tells the team once', async () => {
    tables.profiles = [{ user_id: 'owner-a', account_id: 'acc-a', account_role: 'owner' }]
    const booked = left({ interes: 'Alto', dolor: 'Responde tarde', proximo_paso: 'Reunión el jueves a las 10:00' })
    // A delivery that fails half way comes again, and so does one that didn't.
    h.addTag.mockRejectedValueOnce(new Error('down'))
    const accepts = left({ interes: 'Alto', dolor: 'Responde tarde', proximo_paso: 'Reunión el jueves a las 10:00', acepta_whatsapp: true })
    expect((await send(CONFIG_A, accepts)).status).toBe(500)
    await send(CONFIG_A, booked)
    await send(CONFIG_A, booked)
    expect(tables.deals).toHaveLength(1)
    expect(tables.deals[0]).toMatchObject({
      account_id: 'acc-a', contact_id: tables.contacts[0].id, title: 'Empresa Ejemplo', status: 'open',
      notes: '🤖 Call: Responde tarde\n🤖 Next step: Reunión el jueves a las 10:00',
    })
    expect(stageOf(tables.deals[0])).toBe('booked')
    expect(tables.notifications).toHaveLength(1)
    expect(tables.notifications[0]).toMatchObject({ type: 'ai_agent_demo', contact_id: tables.contacts[0].id })
  })

  it('counts what the team wrote before the call ended', async () => {
    tables.voice_calls.push({ id: 'k', account_id: 'acc-a', contact_id: 'c1', conversation_id: 'conv_1', status: 'started', pain: 'Pierde pedidos', interest: 'medium' })
    await send(CONFIG_A, left({ interes: 'Ninguno' }))
    expect(stageOf(tables.deals[0])).toBe('qualified')
    expect(tables.deals[0].notes).toBe('🤖 Call: Pierde pedidos')
  })

  it('files nobody who did not pick up', async () => {
    await send(CONFIG_A, left({}, { transcript: [{ role: 'agent', message: 'Hola' }] }))
    expect(tables.deals ?? []).toHaveLength(0)
  })
})

describe('POST /api/voice/webhook/[id]: a call about a visit', () => {
  const asked = (callee: string | null) => {
    tables.voice_calls.push({ id: 'k1', account_id: 'acc-a', contact_id: callee ? null : 'c1', callee, conversation_id: 'conv_1', status: 'started' })
    tables.contacts.push({ id: 'c1', account_id: 'acc-a', name: 'Felipe Ejemplo', phone: '56900000005' })
    tables.care_items = [{
      id: 'v1', account_id: 'acc-a', contact_id: 'c1', kind: 'visit', status: 'doing', call_id: 'k1', starts_at: '2027-01-04T14:00:00.000Z', seller: callee,
    }]
  }
  const said = { data_collection_results: { resultados: { value: 'Felipe Ejemplo | thinking | Precio | Lo va a conversar' } } }

  it('writes down what the salesperson said, and never files them as a customer', async () => {
    asked('Vendedor Ejemplo')
    expect((await send(CONFIG_A, event({ analysis: said }))).status).toBe(200)
    expect(tables.contacts).toHaveLength(1)
    expect(tables.voice_calls[0]).toMatchObject({ contact_id: null, status: 'done' })
    expect(tables.care_items[0]).toMatchObject({ outcome: 'thinking', outcome_note: 'Precio: Lo va a conversar', outcome_by: 'seller' })
    expect(tables.deals ?? []).toHaveLength(0)
  })

  it('a customer who did not pick up is an answer too', async () => {
    asked(null)
    await send(CONFIG_A, { type: 'call_initiation_failure', data: { conversation_id: 'conv_1', failure_reason: 'no-answer' } })
    expect(tables.care_items[0]).toMatchObject({ status: 'done', outcome: 'no_answer' })
  })
})

describe('POST /api/voice/webhook/[id]: other events', () => {
  it("marks a call nobody answered, but never another account's", async () => {
    tables.voice_calls.push(
      { id: 'a', account_id: 'acc-a', conversation_id: 'conv_1', status: 'started' },
      { id: 'b', account_id: 'acc-b', conversation_id: 'conv_1', status: 'started' },
    )
    await send(CONFIG_A, {
      type: 'call_initiation_failure',
      data: { conversation_id: 'conv_1', failure_reason: 'no-answer' },
    })
    expect(tables.voice_calls[0]).toMatchObject({ status: 'failed', failure_reason: 'no-answer' })
    expect(tables.voice_calls[1]).toMatchObject({ status: 'started' })
  })

  it('answers 200 to events it does not use', async () => {
    const res = await send(CONFIG_A, { type: 'post_call_audio', data: { conversation_id: 'c' } })
    expect(res.status).toBe(200)
    expect(tables.voice_calls).toHaveLength(0)
  })

  it('keeps two accounts apart for the same phone and call id', async () => {
    await send(CONFIG_A, event())
    await send(CONFIG_B, event(), { secret: 'secret-b' })
    expect(tables.contacts.map((c) => c.account_id)).toEqual(['acc-a', 'acc-b'])
    expect(tables.voice_calls.map((c) => c.account_id)).toEqual(['acc-a', 'acc-b'])
    expect(h.addTag.mock.calls.map(([a]) => a.tagId)).toEqual(['tag-a', 'tag-b'])
  })
})
