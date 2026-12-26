import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const h = vi.hoisted(() => ({ text: vi.fn(), template: vi.fn(), call: vi.fn(), thread: vi.fn() }))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendText: h.text, engineSendTemplate: h.template }))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ resolveConversationByPhone: h.thread }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v }))
vi.mock('@/lib/voice/elevenlabs', async (actual) => ({ ...(await actual<object>()), startOutboundCall: h.call }))

import { VoiceApiError } from '@/lib/voice/elevenlabs'
import { applyVisitCall, officeOf, runVisits, takeStep } from './run'
import type { VisitRow } from './store'
import { FRESH } from './plan'

// Santiago, UTC-3. The visit is on Monday 4 January 2027, at 11:00.
const at = (day: string, clock: string) => Date.parse(`${day}T${clock}:00-03:00`)
const iso = (day: string, clock: string) => new Date(at(day, clock)).toISOString()
const VISIT = iso('2027-01-04', '11:00')

let tables: MemoryTables
let db: SupabaseClient

const visit = (id: string, contact: string, over: Record<string, unknown> = {}) => ({
  ...FRESH, id, account_id: 'acc', contact_id: contact, kind: 'visit', title: 'Depto. 1204', status: 'doing',
  starts_at: VISIT, seller: 'Tomás Arancibia', seller_phone: '+56900000009', confirmed_at: iso('2027-01-02', '12:00'),
  created_at: iso('2027-01-02', '12:00'), ...over,
})
const run = (day: string, clock: string) => {
  vi.setSystemTime(at(day, clock))
  return runVisits(db, at(day, clock))
}
const saved = (id: string) => tables.care_items.find((v) => v.id === id)!
const heard = (text: string, noContact = false) => ({
  data_collection_results: { resultados: { value: text }, no_contactar: { value: noContact } },
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: at('2027-01-02', '12:00') })
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.thread.mockResolvedValue({ conversationId: 'chat-1', contactId: 'c1' })
  h.call.mockResolvedValue('conv_1')
  tables = {
    accounts: [{ id: 'acc', name: 'Propiedades Ejemplo', owner_user_id: 'u1', visits_on: true, demo_world: null }],
    ai_configs: [{ account_id: 'acc', agent_timezone: 'America/Santiago', handoff_agent_id: 'u1', agent_alert_phone: null }],
    voice_configs: [{
      account_id: 'acc', api_key: 'k', webhook_secret: 's', phone_number_id: 'n1', visit_agent_id: 'a1', visit_calls: true, outbound_enabled: true,
    }],
    contacts: [
      { id: 'c1', name: 'Felipe Cárdenas', phone: '56900000001' },
      { id: 'c2', name: 'Carmen Soto', phone: '56900000002' },
    ],
    conversations: [{ id: 'chat-1', account_id: 'acc', contact_id: 'c1', last_inbound_at: iso('2027-01-02', '11:50') }],
    message_templates: [], tags: [], contact_tags: [], voice_calls: [], notifications: [], deals: [],
    care_items: [visit('v1', 'c1')],
  }
  db = createMemoryDb(tables) as unknown as SupabaseClient
})
afterEach(() => vi.useRealTimers())

describe('messages', () => {
  it('confirms in the open chat, reminds with the template once it closed, and never twice', async () => {
    saved('v1').confirmed_at = null
    expect(await run('2027-01-02', '12:00')).toBe(1)
    expect(h.text).toHaveBeenCalledTimes(1)
    expect(h.text.mock.calls[0][0]).toMatchObject({ conversationId: 'chat-1', contactId: 'c1' })
    expect(h.text.mock.calls[0][0].text).toContain('Felipe')
    expect(await run('2027-01-02', '12:05')).toBe(0)

    tables.message_templates = [{ account_id: 'acc', name: 'visita_recordatorio', language: 'es', status: 'APPROVED' }]
    expect(await run('2027-01-03', '10:59')).toBe(0)
    expect(await run('2027-01-03', '13:00')).toBe(1)
    expect(h.template.mock.calls[0][0]).toMatchObject({ templateName: 'visita_recordatorio', language: 'es' })
    expect(await run('2027-01-03', '13:01')).toBe(0)
    expect(h.text).toHaveBeenCalledTimes(1)
  })

  it('says it to the team when a message cannot go out, and leaves it written', async () => {
    await run('2027-01-03', '13:00')
    expect(h.text).not.toHaveBeenCalled()
    expect(saved('v1')).toMatchObject({ problem: 'remind:no_template', status: 'doing' })
    expect(tables.notifications).toHaveLength(1)
    expect(tables.notifications[0]).toMatchObject({ user_id: 'u1', contact_id: 'c1', conversation_id: 'chat-1' })
    await run('2027-01-03', '14:00')
    expect(tables.notifications).toHaveLength(1)
  })

  it('leaves alone who asked for it, a demo and an account with visits off', async () => {
    tables.tags = [{ id: 't1', account_id: 'acc', name: 'Do not contact' }]
    tables.contact_tags = [{ contact_id: 'c1', tag_id: 't1' }]
    await run('2027-01-03', '13:00')
    expect(saved('v1').problem).toBe('remind:opted_out')
    for (const off of [{ visits_on: false }, { visits_on: true, demo_world: 'corredora' }]) {
      Object.assign(tables.accounts[0], off)
      expect(await run('2027-01-05', '13:00')).toBe(0)
    }
    expect(h.text).not.toHaveBeenCalled()
    expect(h.template).not.toHaveBeenCalled()
  })
})

it('keeps the message of a demo in its chat, and rings nobody', async () => {
  tables.accounts[0].demo_world = 'corredora'
  tables.messages = []
  saved('v1').confirmed_at = null
  const office = await officeOf(db, 'acc')
  for (const step of ['confirm', 'seller'] as const) expect(await takeStep(db, office, [saved('v1') as unknown as VisitRow], step)).toBe(true)
  expect(tables.messages).toHaveLength(1)
  expect(tables.messages[0]).toMatchObject({ conversation_id: 'chat-1', sender_type: 'bot', content_type: 'text' })
  expect(tables.messages[0].content_text).toContain('Tomás Arancibia')
  for (const provider of [h.text, h.template, h.call, h.thread]) expect(provider).not.toHaveBeenCalled()
})

describe('calls', () => {
  // Thursday, three days later. Nobody wrote down how either visit went.
  const waiting = { reminded_at: VISIT, asked_at: iso('2027-01-05', '11:00') }
  beforeEach(() => {
    tables.care_items = [visit('v1', 'c1', waiting), visit('v2', 'c2', waiting)]
  })

  it('calls the salesperson once for all their visits and writes down each result', async () => {
    expect(await run('2027-01-07', '10:59')).toBe(0)
    expect(await run('2027-01-07', '11:00')).toBe(1)
    expect(h.call).toHaveBeenCalledTimes(1)
    const [, args] = h.call.mock.calls[0]
    expect(args).toMatchObject({ agentId: 'a1', phoneNumberId: 'n1', toNumber: '+56900000009' })
    expect(args.variables.saludo).toContain('Tomás')
    expect(args.variables.saludo).toContain('2 visits')
    expect(args.variables.visitas).toMatch(/Felipe Cárdenas[\s\S]*Carmen Soto/)
    const [call] = tables.voice_calls
    expect(call).toMatchObject({ contact_id: null, callee: 'Tomás Arancibia', conversation_id: 'conv_1', status: 'started' })
    expect([saved('v1').call_id, saved('v2').call_id]).toEqual([call.id, call.id])
    expect(await run('2027-01-07', '11:01')).toBe(0)

    await applyVisitCall(db, 'acc', { id: call.id as string, callee: 'Tomás Arancibia' },
      heard('Felipe | interested | - | Quiere volver con su pareja\nCarmen Soto | declined | Cocina chica | No le gustó la cocina'), true)
    expect(saved('v1')).toMatchObject({ status: 'done', outcome: 'interested', outcome_by: 'seller' })
    expect(saved('v2')).toMatchObject({ outcome: 'declined', outcome_note: 'Cocina chica: No le gustó la cocina' })
    expect(tables.notifications.map((n) => n.type)).toEqual(['ai_agent_hot_lead', 'ai_agent_handoff'])
  })

  it('calls the customer the next day when the salesperson did not say, one at a time', async () => {
    await run('2027-01-07', '11:00')
    const [call] = tables.voice_calls
    Object.assign(call, { status: 'failed' })
    await applyVisitCall(db, 'acc', { id: call.id as string, callee: 'Tomás Arancibia' }, null, false)
    expect(saved('v1').outcome).toBeNull()

    expect(await run('2027-01-08', '11:00')).toBe(1)
    expect(h.call).toHaveBeenCalledTimes(2)
    expect(h.call.mock.calls[1][1].toNumber).toBe('+56900000001')
    const second = tables.voice_calls[1]
    expect(second).toMatchObject({ contact_id: 'c1', callee: null })
    // The line is busy, so the other customer waits.
    expect(await run('2027-01-08', '11:01')).toBe(0)

    await applyVisitCall(db, 'acc', { id: second.id as string, callee: null }, null, false)
    expect(saved('v1')).toMatchObject({ status: 'done', outcome: 'no_answer', outcome_by: null })
  })

  it('does not call a customer who wrote after the visit, nor asks again one who asked not to', async () => {
    tables.care_items = [visit('v1', 'c1', { ...waiting, seller_called_at: iso('2027-01-07', '11:00') })]
    tables.conversations[0].last_inbound_at = iso('2027-01-05', '12:00')
    await run('2027-01-08', '11:00')
    expect(h.call).not.toHaveBeenCalled()
    expect(saved('v1').problem).toBe('customer:wrote')

    tables.care_items = [visit('v3', 'c1', { call_id: 'k9' })]
    const optOut = vi.fn(() => ({ error: null }))
    const from = db.from.bind(db)
    db.from = ((table: string) => (table === 'contact_tags' ? { upsert: optOut } : from(table))) as typeof db.from
    await applyVisitCall(db, 'acc', { id: 'k9', callee: null }, heard('', true), true)
    expect(optOut).toHaveBeenCalled()
  })

  it('knows a call was about a visit though somebody wrote down meanwhile how it went', async () => {
    tables.care_items = [visit('v1', 'c1', { call_id: 'k9', status: 'done', outcome: 'interested', outcome_by: 'seller' })]
    expect(await applyVisitCall(db, 'acc', { id: 'k9', callee: null }, heard('Felipe | declined | - | No quiso'), true)).toBe(true)
    expect(saved('v1')).toMatchObject({ outcome: 'interested', outcome_by: 'seller' })
    expect(await applyVisitCall(db, 'acc', { id: 'otra', callee: null }, null, true)).toBe(false)
  })

  it('asks a person when it cannot call: calls off, no phone, or refused', async () => {
    Object.assign(tables.voice_configs[0], { visit_calls: false })
    await run('2027-01-07', '11:00')
    expect(saved('v1').problem).toBe('seller:calls_off')

    Object.assign(tables.voice_configs[0], { visit_calls: true })
    tables.care_items = [visit('v1', 'c1', { ...waiting, seller_phone: null })]
    await run('2027-01-07', '11:00')
    expect(saved('v1').problem).toBe('seller:no_phone')

    h.call.mockRejectedValueOnce(new VoiceApiError(422, 'no credits'))
    tables.care_items = [visit('v1', 'c1', waiting)]
    await run('2027-01-07', '11:00')
    expect(saved('v1').problem).toBe('seller:not_called')
    expect(tables.voice_calls.at(-1)).toMatchObject({ status: 'failed' })
  })

  it('closes a call whose answer never came back', async () => {
    tables.care_items = [visit('v1', 'c1', { ...waiting, seller_called_at: iso('2027-01-07', '11:00'), customer_called_at: iso('2027-01-08', '11:00') })]
    await run('2027-01-09', '10:59')
    expect(saved('v1').outcome).toBeNull()
    await run('2027-01-09', '11:01')
    expect(saved('v1')).toMatchObject({ outcome: 'no_answer', status: 'done' })
  })
})
