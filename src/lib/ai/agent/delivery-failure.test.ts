import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ flagUnanswered: vi.fn(), loadAiConfig: vi.fn() }))
vi.mock('./execute', () => ({ flagUnanswered: h.flagUnanswered }))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('@/lib/contacts/demo-chat', () => ({ isDemoContact: async () => false }))

import { alertFailedAgentReply } from './delivery-failure'

function db(rows: Record<string, unknown>) {
  return {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      }
      return chain
    },
  } as unknown as SupabaseClient
}
const ARGS = { accountId: 'acct-1', conversationId: 'conv-1', wamid: 'wamid.1' }

beforeEach(() => {
  vi.clearAllMocks()
  h.loadAiConfig.mockResolvedValue({ handoffAgentId: 'u-1', agentAlertPhone: null })
})

describe('alertFailedAgentReply', () => {
  it('alerts the team when Meta could not deliver an agent reply', async () => {
    await alertFailedAgentReply(
      db({ messages: { id: 'm1' }, conversations: { contact_id: 'c-1' } }),
      ARGS,
    )
    expect(h.flagUnanswered).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c-1', handoffAgentId: 'u-1' }),
    )
  })

  it('stays quiet when the message was not written by the agent', async () => {
    await alertFailedAgentReply(db({ conversations: { contact_id: 'c-1' } }), ARGS)
    expect(h.flagUnanswered).not.toHaveBeenCalled()
  })

  it('never throws into the webhook', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.loadAiConfig.mockRejectedValue(new Error('down'))
    await expect(
      alertFailedAgentReply(
        db({ messages: { id: 'm1' }, conversations: { contact_id: 'c-1' } }),
        ARGS,
      ),
    ).resolves.toBeUndefined()
  })
})
