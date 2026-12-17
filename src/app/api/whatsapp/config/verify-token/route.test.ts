import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, minRole: '', denied: false }))

vi.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) },
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async (min: string) => {
    if (h.denied) throw new Error('forbidden')
    h.minRole = min
    return { accountId: 'acct-1', userId: 'user-1', role: 'admin' }
  },
  toErrorResponse: () => ({ body: { error: 'forbidden' }, status: 403 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => createMemoryDb(h.tables as MemoryTables) }))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (v: string) => `enc:${v}` }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => ({ status: 429 }),
  RATE_LIMITS: { whatsappAdmin: {} },
}))

import { POST } from './route'
import { newVerifyToken } from '@/lib/whatsapp/verify-token'
type Res = { body: Record<string, unknown>; status: number }

beforeEach(() => {
  h.denied = false
  h.tables = {
    whatsapp_config: [
      { id: 'w1', account_id: 'acct-1', verify_token: null },
      { id: 'w2', account_id: 'acct-2', verify_token: 'enc:other' },
    ],
  }
})

describe('POST /api/whatsapp/config/verify-token', () => {
  it('admin only; stores the new token encrypted for this account and returns it once', async () => {
    const res = (await POST()) as unknown as Res
    expect(h.minRole).toBe('admin')
    expect(res.status).toBe(200)
    const token = res.body.verify_token as string
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(h.tables.whatsapp_config[0].verify_token).toBe(`enc:${token}`)
    expect(h.tables.whatsapp_config[1].verify_token).toBe('enc:other')
  })

  it('404 when the account has no WhatsApp config', async () => {
    h.tables.whatsapp_config = []
    expect(((await POST()) as unknown as Res).status).toBe(404)
  })

  it('refuses without the role', async () => {
    h.denied = true
    expect(((await POST()) as unknown as Res).status).toBe(403)
    expect(h.tables.whatsapp_config[0].verify_token).toBeNull()
  })

  it('makes a different token every time', () => {
    expect(newVerifyToken()).not.toBe(newVerifyToken())
  })
})
