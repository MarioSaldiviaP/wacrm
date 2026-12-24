import { beforeEach, expect, it, vi } from 'vitest'

import { demoSlugFromEmail, demoStatus } from '@/lib/auth/demo-status'
import { guestDemo } from './guest'

vi.mock('@/lib/demo/open', () => ({
  openDemo: async (_admin: unknown, userId: string, world: string, enter: (id: string) => Promise<void>) => {
    await enter(`demo-of-${userId}-${world}`)
  },
}))

type Row = Record<string, unknown>
const calls: { on: string; what: string; row?: Row; where: Row }[] = []
const users: { id: string; email: string; app_metadata: Row }[] = []

/** Just enough of Supabase: what is asked is written down, and it all goes well. */
const admin = {
  auth: {
    admin: {
      createUser: async (u: Row) => {
        users.push({ id: `u${users.length + 1}`, email: u.email as string, app_metadata: u.app_metadata as Row })
        return { data: { user: users.at(-1) }, error: null }
      },
      updateUserById: async (id: string, u: Row) => {
        const user = users.find((x) => x.id === id)!
        Object.assign(user, { app_metadata: u.app_metadata })
        return { data: { user }, error: null }
      },
      generateLink: async ({ email }: { email: string }) => ({ data: { properties: { hashed_token: `in-as-${email}` } }, error: null }),
    },
  },
  from: (on: string) => {
    const call: (typeof calls)[number] = { on, what: 'select', where: {} }
    calls.push(call)
    const done = { data: on === 'profiles' ? [{ user_id: 'x' }] : null, error: null }
    const q = {
      select: () => q,
      update: (row: Row) => (Object.assign(call, { what: 'update', row }), q),
      delete: () => (Object.assign(call, { what: 'delete' }), q),
      eq: (key: string, value: unknown) => ((call.where[key] = value), q),
      is: (key: string, value: unknown) => ((call.where[key] = value), q),
      maybeSingle: async () => ({ data: { account_id: 'account-of-the-sign-up' }, error: null }),
      then: (ok: (v: typeof done) => unknown) => ok(done),
    }
    return q
  },
} as unknown as Parameters<typeof guestDemo>[0]

const sheet = { slug: 'los-aromos-abcdefghjk' }
const ana = { id: 'p1', name: 'Ana Rojas', email: 'ana@losaromos.cl', demo_user: null }

beforeEach(() => {
  calls.length = 0
  users.length = 0
})

it('gives them a user of their own, never the one their email may have', async () => {
  const token = await guestDemo(admin, sheet, ana, 'corredora')
  expect(token).toBe(`in-as-${users[0].email}`)
  expect(demoSlugFromEmail(users[0].email)).toMatch(/^[a-f0-9]{32}$/)
  // It dies by itself, a few hours later.
  expect(demoStatus(users[0])).toBe('active')
  expect(demoStatus(users[0], Date.now() + 9 * 3_600_000)).toBe('expired')
  expect(users[0].app_metadata).toMatchObject({ demo: { sheet: sheet.slug } })
})

it('seats them in the demo and nowhere else', async () => {
  await guestDemo(admin, sheet, ana, 'corredora')
  expect(calls.find((c) => c.on === 'profiles' && c.what === 'update')).toMatchObject({
    row: { account_id: 'demo-of-u1-corredora', account_role: 'agent', email: ana.email },
    where: { user_id: 'u1' },
  })
  // What the sign-up left behind goes, as long as it isn't a demo.
  expect(calls.find((c) => c.what === 'delete')).toMatchObject({ on: 'accounts', where: { id: 'account-of-the-sign-up', owner_user_id: 'u1', demo_world: null } })
})

it('is the same user every time', async () => {
  await guestDemo(admin, sheet, ana, 'corredora')
  expect(calls.find((c) => c.on === 'sheet_people')).toMatchObject({ row: { demo_user: 'u1' }, where: { id: ana.id } })
  await guestDemo(admin, sheet, { ...ana, demo_user: 'u1' }, 'ferreteria')
  expect(users).toHaveLength(1)
})
