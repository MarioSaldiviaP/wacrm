import { expect, it } from 'vitest'

import type { ClientFile } from './file'
import { talksOf, threadOf } from './thread'

const HOUR = 3_600_000
const START = Date.parse('2026-12-01T12:00:00Z')
const said = (hours: number, sender_type: string, content_text: string | null = `m${hours}`) => ({
  id: `m${hours}`, conversation_id: 'c1', sender_type, content_text, created_at: new Date(START + hours * HOUR).toISOString(),
})
const file = (extra: Partial<ClientFile> = {}): ClientFile => ({
  id: 'p', name: 'Ana', phone: '1', company: null, created_at: new Date(START).toISOString(),
  conversations: [], deals: [], voice_calls: [], customer_care: null, care_items: [], ...extra,
})

it('cuts a chat where it went quiet', () => {
  const talks = talksOf([said(0, 'customer', 'Hola'), said(0.1, 'bot'), said(0.2, 'customer', '¿Hacen despacho a Colina?'), said(30, 'customer', 'Gracias')])
  expect(talks.map((t) => [t.theirs, t.messages, t.text])).toEqual([[true, 3, '¿Hacen despacho a Colina?'], [true, 1, 'Gracias']])
})

it('insisting is one attempt until they answer', () => {
  const talks = talksOf([said(0, 'bot'), said(48, 'bot', 'Última vez'), said(100, 'customer', 'Sí'), said(150, 'agent', 'Te llamo')])
  expect(talks.map((t) => [t.theirs, t.messages, t.text])).toEqual([[false, 2, 'Última vez'], [true, 1, 'Sí'], [false, 1, 'Te llamo']])
  // The day goes with the words: «how was Thursday's visit?» was never written on Wednesday.
  expect(talks.map((t) => t.at)).toEqual([48, 100, 150].map((h) => said(h, 'bot').created_at))
})

it('tells it in order and ends in what comes next', () => {
  const call = { id: 'v1', started_at: new Date(START + 5 * HOUR).toISOString(), answered: true, summary: 's', pain: null, agreement: null, next_step: 'Reunión el jueves', interest: null }
  const knots = threadOf(file({ voice_calls: [call] }), [], talksOf([said(0, 'customer'), said(40, 'bot')]), START + 50 * HOUR)
  expect(knots.map((k) => k.kind)).toEqual(['talk', 'call', 'sent', 'next'])
  expect(knots.at(-1)).toMatchObject({ move: 'agreed', text: 'Reunión el jueves' })
})

it('says so when nothing is agreed, and keeps the first of a long story', () => {
  const rows = Array.from({ length: 12 }, (_, i) => said(i * 24, 'customer'))
  const knots = threadOf(file(), [], talksOf(rows), START + 400 * HOUR)
  expect(knots).toHaveLength(7)
  expect(knots[0].id).toBe('m0')
  expect(knots.at(-1)).toMatchObject({ move: null, text: null })
})
