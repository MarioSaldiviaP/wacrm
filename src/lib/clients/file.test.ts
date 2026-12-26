import { describe, expect, it } from 'vitest'
import { mergeDealNotes } from '@/lib/ai/agent/notes'
import en from '../../../messages/en.json'
import es from '../../../messages/es.json'
import ko from '../../../messages/ko.json'
import pt from '../../../messages/pt.json'
import { arrivedAt, clientState, customerValue, isCustomerDeal, nextMove, story, type ClientFile, type Stage } from './file'

const stages = ([['Nuevo', 'talking'], ['Demo', 'booked'], ['Cliente', 'bought'], ['Frío', 'paused']] as const).map(([name, phase], position): Stage => ({ id: name, name, phase, position, pipeline_id: 'p' }))
const NOW = Date.parse('2026-12-23T12:00:00Z')
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()
const deal = (stage_id: string, status = 'open', value = 10) => ({
  id: `d-${stage_id}-${status}`, title: 'Venta', value, currency: 'USD', status, stage_id, pipeline_id: 'p', created_at: ago(5), updated_at: ago(2), closed_at: null,
})
const file = (patch: Partial<ClientFile> = {}): ClientFile => ({
  id: 'c', name: 'Ana', phone: null, company: null, created_at: ago(9), conversations: [], deals: [], voice_calls: [], customer_care: null, care_items: [], ...patch,
})
const chat = (inbound: number, reply: number | null) => ({
  id: 'k', status: 'open', created_at: ago(9), last_message_text: 'Hola', last_message_at: ago(Math.min(inbound, reply ?? inbound)), last_inbound_at: ago(inbound), last_reply_at: reply == null ? null : ago(reply),
})

describe('who is a customer', () => {
  it('is a won deal or one in the last stage that leads to a sale', () => {
    expect(['Nuevo', 'Demo', 'Cliente', 'Frío'].map((s) => isCustomerDeal(deal(s), stages))).toEqual([false, false, true, false])
    expect(isCustomerDeal(deal('Nuevo', 'won'), stages)).toBe(true)
    expect(isCustomerDeal(deal('Cliente', 'lost'), stages)).toBe(false)
  })
  it('never takes a pipeline of one stage as all customers', () => {
    expect(isCustomerDeal(deal('Nuevo'), stages.slice(0, 1))).toBe(false)
  })
  it('adds up only what was sold', () => {
    expect(customerValue(file({ deals: [deal('Cliente', 'open', 30), deal('Demo', 'open', 99)] }), stages)).toBe(30)
  })
})

it('says what each person needs now', () => {
  expect(clientState(file({ conversations: [chat(1, 2)] }), NOW)).toBe('waiting')
  expect(clientState(file({ conversations: [chat(1, null)] }), NOW)).toBe('waiting')
  expect(clientState(file({ conversations: [chat(3, 2)] }), NOW)).toBe('ok')
  expect(clientState(file({ conversations: [chat(50, 45)] }), NOW)).toBe('quiet')
})

it('follows how they buy when it is known', () => {
  const care = (last: number) => ({ seller: null, zone: null, last_order_at: ago(last).slice(0, 10), order_every_days: 7, monthly_value: '500', no_buy_reason: null })
  const old = [chat(50, 45)]
  expect(clientState(file({ conversations: old, customer_care: care(3) }), NOW)).toBe('ok')
  expect(clientState(file({ conversations: old, customer_care: care(20) }), NOW)).toBe('lapsed')
  expect(story(file({ customer_care: care(20) }), stages).map((m) => m.kind)).toEqual(['bought'])
  expect(story(file({ customer_care: care(3) }), stages).map((m) => m.kind)).toEqual(['bought', 'first'])
  expect(customerValue(file({ customer_care: care(3), deals: [deal('Cliente', 'open', 30)] }), stages)).toBe(500)
})

it('says they visited the day they did, not the day somebody told', () => {
  const visit = (starts_at: string | null, kind = 'visit') => ({ kind, starts_at }) as ClientFile['care_items'][number]
  const items = [visit(ago(20)), visit(ago(5)), visit(ago(-3)), visit(null), visit(ago(3), 'task')]
  const heard = { at: ago(2) }
  expect(arrivedAt({ name: 'Visitó' }, heard, items)).toBe(ago(5))
  // Agreeing on a visit has a day of its own, and nobody wrote down which visit a card was dragged for.
  expect(arrivedAt({ name: 'Visita agendada' }, heard, items)).toBe(ago(2))
  expect(arrivedAt({ name: 'Visitó' }, heard, [])).toBe(ago(2))
})

it('tells the story newest first', () => {
  expect(story(file({ conversations: [chat(3, 1)], deals: [deal('Cliente')] }), stages).map((m) => m.kind)).toEqual(['message', 'customer', 'first'])
})

describe('what comes next', () => {
  const call = { id: 'v', started_at: ago(1), answered: true, summary: null, pain: null, agreement: null, next_step: 'Mandar la ficha', interest: null }
  const agreed = (phase: 'booked' | 'quoted', notes: string) => nextMove(file({ deals: [{ ...deal('Demo'), notes, stage: { phase } }], voice_calls: [call] }), NOW)

  it('is what the assistant agreed, by chat or by phone, until there is a price', () => {
    const notes = mergeDealNotes('Paga a 60 días', { summary: 'Score 80/100', next: 'Confirm demo: Thursday 10:00' })
    expect(agreed('booked', notes)).toEqual({ kind: 'agreed', text: 'Confirm demo: Thursday 10:00' })
    expect(agreed('quoted', notes)).toEqual({ kind: 'agreed', text: 'Mandar la ficha' })
    expect(agreed('booked', 'Paga a 60 días')?.text).toBe('Mandar la ficha')
  })
  it.each([es, en, pt, ko])('reads it in the language it was written in', ({ AgentEngine }) => {
    expect(agreed('booked', `🤖 ${AgentEngine.nextAction}: jueves 10:00`)?.text).toBe('jueves 10:00')
  })
})

it('has them arrive with the first thing known of them, whenever they were loaded', () => {
  const call = { id: 'v', started_at: ago(12), answered: true, summary: null, pain: null, agreement: null, next_step: null, interest: null }
  expect(story(file({ voice_calls: [call] }), stages).at(-1)).toMatchObject({ kind: 'first', at: ago(12) })
})
