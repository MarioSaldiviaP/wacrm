import { describe, expect, it } from 'vitest'
import { messageStation, whereClientsAre, type FlowEvent } from './flow'

const ev = (id: string, contactId: string, station: FlowEvent['station'], at: string): FlowEvent => ({
  id, contactId, station, at, name: contactId, href: '/inbox',
})

describe('the dashboard flow', () => {
  it('tells who wrote a message', () => {
    expect(messageStation({ sender_type: 'customer', ai_generated: false })).toBe('received')
    expect(messageStation({ sender_type: 'bot', ai_generated: true })).toBe('answered')
    expect(messageStation({ sender_type: 'agent', ai_generated: false })).toBe('answered')
    expect(messageStation({ sender_type: 'bot', ai_generated: false })).toBe('followUp')
  })

  it('places each client once, at their newest event, whatever the time zone format', () => {
    const at = whereClientsAre([
      ev('1', 'a', 'received', '2026-12-19T10:00:00Z'),
      ev('2', 'a', 'call', '2026-12-19T12:00:00+00:00'),
      ev('3', 'b', 'received', '2026-12-19T11:00:00Z'),
      ev('4', 'a', 'answered', '2026-12-19T08:30:00-03:00'),
    ])
    expect(at.call.map((e) => e.id)).toEqual(['2'])
    expect(at.received.map((e) => e.id)).toEqual(['3'])
    expect(at.answered).toEqual([])
  })
})
