import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  minRole: '' as string,
  denied: false,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async (min: string) => {
    if (h.denied) throw new Error('forbidden')
    h.minRole = min
    return { accountId: 'acct-1', userId: 'user-1', role: 'agent' }
  },
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => createMemoryDb(h.tables as MemoryTables),
}))

import { POST } from './route'

const call = (id: string) =>
  POST(new Request('http://x', { method: 'POST' }), { params: Promise.resolve({ id }) }) as unknown as Promise<{
    body: Record<string, unknown>
    status: number
  }>

beforeEach(() => {
  h.denied = false
  h.tables = {
    broadcasts: [
      { id: 'bc-1', account_id: 'acct-1', status: 'scheduled', scheduled_at: '2026-12-15T13:00:00Z' },
      { id: 'bc-2', account_id: 'acct-1', status: 'sending', scheduled_at: '2026-12-15T13:00:00Z' },
      { id: 'bc-3', account_id: 'acct-2', status: 'scheduled', scheduled_at: '2026-12-15T13:00:00Z' },
    ],
    broadcast_recipients: [
      { id: 'r1', broadcast_id: 'bc-1', status: 'pending' },
      { id: 'r2', broadcast_id: 'bc-2', status: 'pending' },
      { id: 'r3', broadcast_id: 'bc-3', status: 'pending' },
    ],
  }
})

describe('POST /api/whatsapp/broadcast/[id]/cancel', () => {
  it('needs the agent role and cancels a scheduled broadcast', async () => {
    const res = await call('bc-1')
    expect(h.minRole).toBe('agent')
    expect(res.status).toBe(200)
    expect(h.tables.broadcasts[0].status).toBe('draft')
    expect(h.tables.broadcast_recipients.map((r) => r.id)).toEqual(['r2', 'r3'])
  })

  it('answers 409 once it has started, and never touches it', async () => {
    const res = await call('bc-2')
    expect(res.status).toBe(409)
    expect(h.tables.broadcasts[1].status).toBe('sending')
    expect(h.tables.broadcast_recipients).toHaveLength(3)
  })

  it('cannot cancel another account’s broadcast', async () => {
    const res = await call('bc-3')
    expect(res.status).toBe(409)
    expect(h.tables.broadcasts[2].status).toBe('scheduled')
  })

  it('maps an auth failure', async () => {
    h.denied = true
    const res = await call('bc-1')
    expect(res.status).toBe(403)
    expect(h.tables.broadcasts[0].status).toBe('scheduled')
  })
})
