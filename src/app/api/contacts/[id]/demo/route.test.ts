import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const A = 'acct-1'
const CONTACT = '11111111-1111-4111-8111-111111111111'
const FOREIGN = '22222222-2222-4222-8222-222222222222'

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failing: new Set<string>(),
  role: 'agent' as string,
  adminInserts: 0,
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
    h.role = min
    return {
      accountId: A,
      userId: 'user-1',
      role: 'agent',
      supabase: createMemoryDb(h.tables as MemoryTables, { failing: h.failing }),
    }
  },
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))
// The service-role client: used for one thing, creating the app's own tag.
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    const db = createMemoryDb(h.tables as MemoryTables)
    return {
      from: (table: string) => {
        const b = db.from(table) as Record<string, (...a: unknown[]) => unknown>
        const insert = b.insert
        b.insert = (...a: unknown[]) => {
          h.adminInserts += 1
          if (table !== 'tags') throw new Error(`the admin client must not write ${table}`)
          return insert(...a)
        }
        return b
      },
    }
  },
}))

import { POST } from './route'

function call(id: string, body: unknown) {
  return POST(
    new Request(`http://t/api/contacts/${id}/demo`, { method: 'POST', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  h.failing = new Set()
  h.adminInserts = 0
  h.denied = false
  h.tables = {
    contacts: [
      { id: CONTACT, account_id: A, name: 'Benjita' },
      { id: FOREIGN, account_id: 'other', name: 'Ajeno' },
    ],
    tags: [{ id: 't-baja', account_id: A, name: 'No contactar' }],
    contact_tags: [{ id: 'ct0', contact_id: CONTACT, tag_id: 't-baja' }],
    deals: [
      { id: 'd-open', account_id: A, contact_id: CONTACT, status: 'open' },
      { id: 'd-won', account_id: A, contact_id: CONTACT, status: 'won' },
      { id: 'd-else', account_id: A, contact_id: 'someone-else', status: 'open' },
      { id: 'd-foreign', account_id: 'other', contact_id: CONTACT, status: 'open' },
    ],
    conversations: [{ id: 'conv-1', account_id: A, contact_id: CONTACT, status: 'open' }],
    messages: [{ id: 'm1', conversation_id: 'conv-1' }],
  }
})

describe('POST /api/contacts/[id]/demo', () => {
  it('files the contact as a demo: tag on, open deals out of the pipeline, chat untouched', async () => {
    const res = await call(CONTACT, { demo: true })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, demo: true, removed_deals: 1 })

    const demoTag = h.tables.tags.find((t) => t.name === 'Test demo' || t.name === 'Demo de prueba')!
    expect(demoTag).toMatchObject({ account_id: A, user_id: 'user-1' })
    expect(h.tables.contact_tags.map((r) => [r.contact_id, r.tag_id])).toEqual([
      [CONTACT, 't-baja'],
      [CONTACT, demoTag.id],
    ])
    // Only this contact's OPEN deals of THIS account leave.
    expect(h.tables.deals.map((d) => d.id)).toEqual(['d-won', 'd-else', 'd-foreign'])
    expect(h.tables.conversations).toHaveLength(1)
    expect(h.tables.messages).toHaveLength(1)
    expect(h.role).toBe('agent')
  })

  it('creates the tag once and reuses it afterwards', async () => {
    await call(CONTACT, { demo: true })
    expect(h.adminInserts).toBe(1)
    h.tables.contacts.push({ id: '33333333-3333-4333-8333-333333333333', account_id: A })
    const res = await call('33333333-3333-4333-8333-333333333333', { demo: true })
    expect(res.status).toBe(200)
    expect(h.adminInserts).toBe(1)
    expect(h.tables.tags.filter((t) => t.account_id === A)).toHaveLength(2)
  })

  it('takes it back out: the tag goes, other tags stay, no deal comes back', async () => {
    await call(CONTACT, { demo: true })
    const res = await call(CONTACT, { demo: false })
    expect(res.body).toMatchObject({ ok: true, demo: false })
    expect(h.tables.contact_tags.map((r) => r.tag_id)).toEqual(['t-baja'])
    expect(h.tables.deals.map((d) => d.id)).toEqual(['d-won', 'd-else', 'd-foreign'])
  })

  it('taking out a chat that was never a demo changes nothing', async () => {
    const res = await call(CONTACT, { demo: false })
    expect(res.status).toBe(200)
    expect(h.tables.contact_tags).toHaveLength(1)
    expect(h.tables.deals).toHaveLength(4)
    expect(h.adminInserts).toBe(0)
  })

  it('refuses a contact of another account, and writes nothing', async () => {
    const res = await call(FOREIGN, { demo: true })
    expect(res.status).toBe(404)
    expect(h.tables.contact_tags).toHaveLength(1)
    expect(h.tables.deals).toHaveLength(4)
    expect(h.adminInserts).toBe(0)
  })

  it('refuses a request it cannot read', async () => {
    for (const [id, body] of [
      ['not-a-uuid', { demo: true }],
      [CONTACT, {}],
      [CONTACT, { demo: 'yes' }],
      [CONTACT, null],
    ] as const) {
      const res = await call(id, body)
      expect(res.status).toBe(400)
    }
    expect(h.tables.deals).toHaveLength(4)
  })

  it('needs a signed-in member of the account', async () => {
    h.denied = true
    const res = await call(CONTACT, { demo: true })
    expect(res.status).toBe(403)
    expect(h.tables.deals).toHaveLength(4)
  })

  it('says so when the deals could not be removed, with the tag already on', async () => {
    h.failing = new Set(['deals'])
    const res = await call(CONTACT, { demo: true })
    expect(res.status).toBe(500)
    expect(res.body.demo).toBe(true)
    expect(h.tables.contact_tags).toHaveLength(2)
  })
})
