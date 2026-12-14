import { beforeEach, describe, expect, it, vi } from 'vitest'

// The three routes behind the account switcher (migration 073). The
// rules themselves live in the RPCs; these tests pin the HTTP contract:
// who may call, what is validated before the database is touched, and
// how each RPC refusal is reported.

const ACTIVE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

type RpcResult = { data: unknown; error: { code: string; message: string } | null }

const h = vi.hoisted(() => ({
  role: 'owner' as string,
  rpc: {} as Record<string, RpcResult>,
  calls: [] as { name: string; args: unknown }[],
  requiredRole: null as string | null,
}))

const ctx = () => ({
  userId: 'user-1',
  accountId: ACTIVE,
  role: h.role,
  supabase: {
    rpc: (name: string, args?: unknown) => {
      h.calls.push({ name, args })
      return Promise.resolve(h.rpc[name] ?? { data: null, error: null })
    },
  },
})

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn(async () => ctx()),
  requireRole: vi.fn(async (min: string) => {
    h.requiredRole = min
    if (min === 'owner' && h.role !== 'owner') throw new Error('forbidden')
    return ctx()
  }),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth' }, { status: 403 })),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: { limit: 30, windowMs: 60_000 } },
}))

import { GET as listMine } from './mine/route'
import { POST as switchAccount } from './switch/route'
import { POST as createAccount } from './create/route'

const post = (body: unknown) =>
  new Request('http://localhost/api/account/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

beforeEach(() => {
  h.role = 'owner'
  h.rpc = {}
  h.calls = []
  h.requiredRole = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('GET /api/account/mine', () => {
  it('returns the accounts with numeric counts', async () => {
    h.rpc.list_my_accounts = {
      data: [
        {
          id: ACTIVE,
          name: 'WSP Commerce',
          role: 'owner',
          is_active: true,
          is_owner: true,
          whatsapp_connected: true,
          // bigint columns arrive as strings from PostgREST
          unread_notifications: '2',
          open_conversations: '5',
          waiting_conversations: '1',
          created_at: '2026-12-13T00:00:00Z',
        },
        {
          id: OTHER,
          name: 'Clínica Dental Sur',
          role: 'owner',
          is_active: false,
          is_owner: true,
          whatsapp_connected: false,
          unread_notifications: 0,
          open_conversations: 0,
          waiting_conversations: 0,
        },
      ],
      error: null,
    }
    const res = await listMine()
    expect(res.status).toBe(200)
    const { accounts } = await res.json()
    expect(accounts).toHaveLength(2)
    expect(accounts[0]).toEqual({
      id: ACTIVE,
      name: 'WSP Commerce',
      role: 'owner',
      is_active: true,
      is_owner: true,
      whatsapp_connected: true,
      unread_notifications: 2,
      open_conversations: 5,
      waiting_conversations: 1,
    })
    expect(accounts[1].whatsapp_connected).toBe(false)
  })

  it('reports an RPC failure as a 500 without leaking it', async () => {
    h.rpc.list_my_accounts = { data: null, error: { code: 'XX000', message: 'boom' } }
    const res = await listMine()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
  })
})

describe('POST /api/account/switch', () => {
  it('switches to another account', async () => {
    const res = await switchAccount(post({ account_id: OTHER }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, account_id: OTHER })
    expect(h.calls).toEqual([{ name: 'switch_account', args: { p_account_id: OTHER } }])
  })

  it('does not call the database for the account already open', async () => {
    const res = await switchAccount(post({ account_id: ACTIVE }))
    expect(res.status).toBe(200)
    expect(h.calls).toHaveLength(0)
  })

  it.each([undefined, 42, '', 'not-a-uuid', `${OTHER}; drop table`])(
    'rejects a malformed account id (%s)',
    async (bad) => {
      const res = await switchAccount(post({ account_id: bad }))
      expect(res.status).toBe(400)
      expect(h.calls).toHaveLength(0)
    },
  )

  it('rejects a body that is not JSON', async () => {
    const res = await switchAccount(post('{nope'))
    expect(res.status).toBe(400)
  })

  it("maps 'not your account' to 403", async () => {
    h.rpc.switch_account = { data: null, error: { code: '42501', message: 'no' } }
    expect((await switchAccount(post({ account_id: OTHER }))).status).toBe(403)
  })

  it('tells a guest to leave the shared account first', async () => {
    h.rpc.switch_account = { data: null, error: { code: '22023', message: 'leave' } }
    expect((await switchAccount(post({ account_id: OTHER }))).status).toBe(400)
  })

  it('reports anything else as a 500', async () => {
    h.rpc.switch_account = { data: null, error: { code: 'XX000', message: 'boom' } }
    expect((await switchAccount(post({ account_id: OTHER }))).status).toBe(500)
  })
})

describe('POST /api/account/create', () => {
  it('is owner-only', async () => {
    h.role = 'admin'
    const res = await createAccount(post({ name: 'Nuevo' }))
    expect(h.requiredRole).toBe('owner')
    expect(res.status).toBe(403)
    expect(h.calls).toHaveLength(0)
  })

  it('creates with the trimmed name and stays put by default', async () => {
    h.rpc.create_business_account = { data: OTHER, error: null }
    const res = await createAccount(post({ name: '  Clínica Dental Sur  ' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, account_id: OTHER, switched: false })
    expect(h.calls).toEqual([
      { name: 'create_business_account', args: { p_name: 'Clínica Dental Sur' } },
    ])
  })

  it('creates and switches when asked', async () => {
    h.rpc.create_business_account = { data: OTHER, error: null }
    const res = await createAccount(post({ name: 'Nuevo', switch: true }))
    expect(await res.json()).toEqual({ ok: true, account_id: OTHER, switched: true })
    expect(h.calls.map((c) => c.name)).toEqual(['create_business_account', 'switch_account'])
    expect(h.calls[1].args).toEqual({ p_account_id: OTHER })
  })

  it('still reports success when only the switch failed', async () => {
    h.rpc.create_business_account = { data: OTHER, error: null }
    h.rpc.switch_account = { data: null, error: { code: 'XX000', message: 'boom' } }
    const res = await createAccount(post({ name: 'Nuevo', switch: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, account_id: OTHER, switched: false })
  })

  it.each([undefined, 7, '', '    ', 'x'.repeat(81)])(
    'rejects an unusable name (%s) before touching the database',
    async (name) => {
      const res = await createAccount(post({ name }))
      expect(res.status).toBe(400)
      expect(h.calls).toHaveLength(0)
    },
  )

  it.each([
    ['22023', 400],
    ['42501', 403],
    ['54000', 400],
    ['XX000', 500],
  ])('maps RPC error %s to HTTP %i', async (code, status) => {
    h.rpc.create_business_account = { data: null, error: { code, message: 'x' } }
    expect((await createAccount(post({ name: 'Nuevo' }))).status).toBe(status)
  })
})
