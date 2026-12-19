import { describe, expect, it } from 'vitest'
import { messageStation } from './flow'

describe('the dashboard flow', () => {
  it('tells who wrote a message', () => {
    expect(messageStation({ sender_type: 'customer', ai_generated: false })).toBe('received')
    expect(messageStation({ sender_type: 'bot', ai_generated: true })).toBe('answered')
    expect(messageStation({ sender_type: 'agent', ai_generated: false })).toBe('answered')
    expect(messageStation({ sender_type: 'bot', ai_generated: false })).toBe('followUp')
  })
})
