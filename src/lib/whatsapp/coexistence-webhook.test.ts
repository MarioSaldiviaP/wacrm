import { describe, expect, it, vi } from 'vitest'
import {
  coexistenceMessageText,
  coexistenceTimestampToIso,
  handleCoexistenceWebhookChange,
  historyMessageDirection,
  historyMessageStatus,
  isCoexistenceWebhookField,
  type CoexistenceDeps,
} from './coexistence-webhook'

describe('isCoexistenceWebhookField', () => {
  it('matches only the three phone-side fields', () => {
    expect(isCoexistenceWebhookField('smb_message_echoes')).toBe(true)
    expect(isCoexistenceWebhookField('history')).toBe(true)
    expect(isCoexistenceWebhookField('smb_app_state_sync')).toBe(true)
    expect(isCoexistenceWebhookField('messages')).toBe(false)
    expect(isCoexistenceWebhookField('message_template_status_update')).toBe(false)
  })
})

describe('coexistenceMessageText', () => {
  it('returns the body of a text message', () => {
    expect(coexistenceMessageText({ type: 'text', text: { body: ' Hola ' } })).toBe('Hola')
  })

  it('labels media, keeping the caption', () => {
    expect(coexistenceMessageText({ type: 'image', image: { caption: 'Lista de precios' } })).toBe(
      '[image] Lista de precios',
    )
    expect(coexistenceMessageText({ type: 'video' })).toBe('[video]')
    expect(coexistenceMessageText({ type: 'document', document: { filename: 'cotizacion.pdf' } })).toBe(
      '[document] cotizacion.pdf',
    )
    expect(coexistenceMessageText({ type: 'media_placeholder' })).toBe('[media]')
  })

  it('skips control messages and empty text', () => {
    expect(coexistenceMessageText({ type: 'revoke' })).toBeNull()
    expect(coexistenceMessageText({ type: 'edit' })).toBeNull()
    expect(coexistenceMessageText({ type: 'reaction' })).toBeNull()
    expect(coexistenceMessageText({ type: 'text', text: { body: '  ' } })).toBeNull()
    expect(coexistenceMessageText({})).toBeNull()
  })

  it('labels an unknown type rather than dropping it', () => {
    expect(coexistenceMessageText({ type: 'location' })).toBe('[location]')
  })
})

describe('coexistenceTimestampToIso', () => {
  it('converts Meta seconds', () => {
    expect(coexistenceTimestampToIso('1739321024')).toBe('2025-02-12T00:43:44.000Z')
  })
  it('rejects junk', () => {
    expect(coexistenceTimestampToIso(undefined)).toBeNull()
    expect(coexistenceTimestampToIso('abc')).toBeNull()
    expect(coexistenceTimestampToIso('0')).toBeNull()
  })
})

describe('history direction and status', () => {
  it('uses the thread id (the customer) to decide who sent it', () => {
    expect(historyMessageDirection({ from: '56911112222' }, '56911112222')).toBe('customer')
    expect(historyMessageDirection({ from: '+56 9 1111 2222' }, '56911112222')).toBe('customer')
    expect(historyMessageDirection({ from: '56987888353' }, '56911112222')).toBe('agent')
    expect(historyMessageDirection({}, '56911112222')).toBe('agent')
  })

  it('maps delivery states onto the messages.status vocabulary', () => {
    expect(historyMessageStatus('customer', 'READ')).toBe('delivered')
    expect(historyMessageStatus('agent', 'READ')).toBe('read')
    expect(historyMessageStatus('agent', 'PLAYED')).toBe('read')
    expect(historyMessageStatus('agent', 'delivered')).toBe('delivered')
    expect(historyMessageStatus('agent', 'ERROR')).toBe('failed')
    expect(historyMessageStatus('agent', 'PENDING')).toBe('sent')
    expect(historyMessageStatus('agent', undefined)).toBe('sent')
  })
})

// ---------------------------------------------------------------
// handleCoexistenceWebhookChange — with a recording fake of the
// Supabase client and the injected resolvers.
// ---------------------------------------------------------------

type Call = { table: string; op: string; payload?: unknown; filters: Array<[string, unknown]> }

function fakeDeps(opts: { config?: boolean; insertedIds?: string[]; lastMessageAt?: string | null } = {}) {
  const calls: Call[] = []
  const admin = {
    from(table: string) {
      const call: Call = { table, op: '', filters: [] }
      calls.push(call)
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.upsert = (payload: unknown) => {
        call.op = 'upsert'
        call.payload = payload
        return builder
      }
      builder.update = (payload: unknown) => {
        call.op = 'update'
        call.payload = payload
        return builder
      }
      builder.eq = (column: string, value: unknown) => {
        call.filters.push([column, value])
        return builder
      }
      builder.select = chain
      builder.then = (resolve: (v: unknown) => unknown) =>
        resolve({
          data: call.op === 'upsert' ? (opts.insertedIds ?? ['m1']).map((id) => ({ id })) : null,
          error: null,
        })
      return builder
    },
  }
  const findOrCreateContact = vi.fn(async () => ({ contact: { id: 'contact-1' } }))
  const findOrCreateConversation = vi.fn(async () => ({
    conversation: { id: 'conv-1', last_message_at: opts.lastMessageAt ?? null },
    created: false,
  }))
  const resolveConfig = vi.fn(async () =>
    opts.config === false ? null : { id: 'cfg-1', account_id: 'acct-1', user_id: 'user-1' },
  )
  const deps = {
    admin,
    resolveConfig,
    findOrCreateContact,
    findOrCreateConversation,
  } as unknown as CoexistenceDeps
  return { deps, calls, findOrCreateContact, findOrCreateConversation, resolveConfig }
}

const metadata = { display_phone_number: '56987888353', phone_number_id: 'PN1' }

describe('handleCoexistenceWebhookChange', () => {
  it('does nothing for a number no account owns', async () => {
    const f = fakeDeps({ config: false })
    await handleCoexistenceWebhookChange(
      {
        field: 'smb_message_echoes',
        value: { metadata, message_echoes: [{ id: 'w1', to: '56911112222', type: 'text', text: { body: 'x' } }] },
      },
      f.deps,
    )
    expect(f.calls).toHaveLength(0)
    expect(f.findOrCreateContact).not.toHaveBeenCalled()
  })

  it('stores a phone-side message as an agent message on the customer thread', async () => {
    const f = fakeDeps()
    await handleCoexistenceWebhookChange(
      {
        field: 'smb_message_echoes',
        value: {
          metadata,
          message_echoes: [
            {
              from: '56987888353',
              to: '56911112222',
              id: 'wamid.ECHO1',
              timestamp: '1739321024',
              type: 'text',
              text: { body: 'Te llamo en 5 minutos' },
            },
          ],
        },
      },
      f.deps,
    )
    expect(f.resolveConfig).toHaveBeenCalledWith('PN1')
    expect(f.findOrCreateContact).toHaveBeenCalledWith(
      'acct-1',
      'user-1',
      expect.objectContaining({ phone: '56911112222', waUserId: null }),
    )
    const insert = f.calls.find((c) => c.table === 'messages')!
    expect(insert.op).toBe('upsert')
    expect(insert.payload).toMatchObject({
      conversation_id: 'conv-1',
      sender_type: 'agent',
      content_type: 'text',
      content_text: 'Te llamo en 5 minutos',
      message_id: 'wamid.ECHO1',
      status: 'sent',
      created_at: '2025-02-12T00:43:44.000Z',
    })
    const conv = f.calls.find((c) => c.table === 'conversations')!
    expect(conv.payload).toMatchObject({ last_message_text: 'Te llamo en 5 minutos' })
    expect(conv.filters).toContainEqual(['account_id', 'acct-1'])
    expect(f.calls.some((c) => c.table === 'flow_runs' && c.op === 'update')).toBe(true)
  })

  it('treats a replayed echo as a no-op after the insert', async () => {
    const f = fakeDeps({ insertedIds: [] })
    await handleCoexistenceWebhookChange(
      {
        field: 'smb_message_echoes',
        value: { metadata, message_echoes: [{ id: 'w1', to: '56911112222', type: 'text', text: { body: 'x' } }] },
      },
      f.deps,
    )
    expect(f.calls.map((c) => c.table)).toEqual(['messages'])
  })

  it('ignores revokes and edits', async () => {
    const f = fakeDeps()
    await handleCoexistenceWebhookChange(
      {
        field: 'smb_message_echoes',
        value: { metadata, message_echoes: [{ id: 'w1', to: '56911112222', type: 'revoke' }] },
      },
      f.deps,
    )
    expect(f.calls).toHaveLength(0)
  })

  it('imports a history thread with the right direction and never as unread', async () => {
    const f = fakeDeps()
    await handleCoexistenceWebhookChange(
      {
        field: 'history',
        value: {
          metadata,
          history: [
            {
              metadata: { phase: 0, chunk_order: 1, progress: 55 },
              threads: [
                {
                  id: '56911112222',
                  messages: [
                    { from: '56911112222', id: 'h1', timestamp: '1739321000', type: 'text', text: { body: 'Hola' } },
                    {
                      from: '56987888353',
                      id: 'h2',
                      timestamp: '1739321024',
                      type: 'text',
                      text: { body: 'Hola, ¿qué vendes?' },
                      history_context: { status: 'READ' },
                    },
                    { from: '56911112222', id: 'h3', timestamp: '1739321010', type: 'media_placeholder' },
                    { from: '56911112222', id: 'h4', timestamp: 'bad', type: 'text', text: { body: 'x' } },
                  ],
                },
              ],
            },
          ],
        },
      },
      f.deps,
    )
    const insert = f.calls.find((c) => c.table === 'messages')!
    const rows = insert.payload as Array<Record<string, unknown>>
    expect(rows.map((r) => [r.message_id, r.sender_type, r.status, r.content_text])).toEqual([
      ['h1', 'customer', 'delivered', 'Hola'],
      ['h2', 'agent', 'read', 'Hola, ¿qué vendes?'],
      ['h3', 'customer', 'delivered', '[media]'],
    ])
    expect(rows.every((r) => r.conversation_id === 'conv-1')).toBe(true)
    const conv = f.calls.find((c) => c.table === 'conversations')!
    expect(conv.payload).toMatchObject({
      last_message_text: 'Hola, ¿qué vendes?',
      last_message_at: '2025-02-12T00:43:44.000Z',
    })
    expect(conv.payload).not.toHaveProperty('unread_count')
  })

  it('does not move the conversation summary backwards', async () => {
    const f = fakeDeps({ lastMessageAt: '2026-12-01T10:00:00+00:00' })
    await handleCoexistenceWebhookChange(
      {
        field: 'history',
        value: {
          metadata,
          history: [
            {
              threads: [
                {
                  id: '56911112222',
                  messages: [
                    { from: '56911112222', id: 'h1', timestamp: '1739321000', type: 'text', text: { body: 'Hola' } },
                  ],
                },
              ],
            },
          ],
        },
      },
      f.deps,
    )
    expect(f.calls.map((c) => c.table)).toEqual(['messages'])
  })

  it('skips a declined history share', async () => {
    const f = fakeDeps()
    await handleCoexistenceWebhookChange(
      {
        field: 'history',
        value: { metadata, history: [{ errors: [{ code: 2593109, message: 'History sharing is turned off' }] }] },
      },
      f.deps,
    )
    expect(f.calls).toHaveLength(0)
    expect(f.findOrCreateContact).not.toHaveBeenCalled()
  })

  it('creates contacts from the phone address book and never deletes', async () => {
    const f = fakeDeps()
    await handleCoexistenceWebhookChange(
      {
        field: 'smb_app_state_sync',
        value: {
          metadata,
          state_sync: [
            { type: 'contact', action: 'add', contact: { full_name: 'Pablo Morales', phone_number: '16505551234' } },
            { type: 'contact', action: 'remove', contact: { phone_number: '16505550000' } },
            { type: 'contact', action: 'add', contact: { full_name: 'Sin número' } },
          ],
        },
      },
      f.deps,
    )
    expect(f.findOrCreateContact).toHaveBeenCalledTimes(1)
    expect(f.findOrCreateContact).toHaveBeenCalledWith(
      'acct-1',
      'user-1',
      expect.objectContaining({ phone: '16505551234', name: 'Pablo Morales' }),
    )
    expect(f.calls).toHaveLength(0)
  })
})
