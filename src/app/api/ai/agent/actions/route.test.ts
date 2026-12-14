import { beforeEach, describe, expect, it, vi } from 'vitest'

// What the Activity tab is told about the account's own next step, so
// it can say "evaluation requested" where there are no demos.

const h = vi.hoisted(() => ({
  profile: undefined as unknown,
  configFails: false,
  requiredRole: null as string | null,
}))

function fakeDb() {
  return {
    from(table: string) {
      let head = false
      const chain: Record<string, unknown> = {
        select: (_cols: string, opts?: { head?: boolean }) => {
          head = opts?.head === true
          return chain
        },
        eq: () => chain,
        gte: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () =>
          Promise.resolve(
            table === 'ai_configs' && !h.configFails
              ? { data: h.profile === undefined ? null : { agent_profile: h.profile }, error: null }
              : { data: null, error: { message: 'denied' } },
          ),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve(
            head
              ? { data: null, error: null, count: 2 }
              : {
                  data: [
                    {
                      id: 'a1',
                      tool: 'solicitar_demo',
                      detail: 'jueves 10:00',
                      created_at: '2026-12-14T10:00:00Z',
                      conversation_id: 'c1',
                      contact_id: 'k1',
                      contact: { name: 'Ana', phone: null, company: null },
                    },
                  ],
                  error: null,
                },
          ).then(resolve),
      }
      return chain
    },
  }
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async (min: string) => {
    h.requiredRole = min
    return { supabase: fakeDb(), accountId: 'acct-1', userId: 'user-1', role: 'agent' }
  }),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth' }, { status: 403 })),
}))

import { GET } from './route'

const get = async () => {
  const res = await GET(new Request('http://localhost/api/ai/agent/actions'))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  h.profile = undefined
  h.configFails = false
})

describe('GET /api/ai/agent/actions', () => {
  it('is open to any member of the team', async () => {
    await get()
    expect(h.requiredRole).toBe('agent')
  })

  it('says nothing about the step for an account on the built-in profile', async () => {
    for (const stored of [undefined, null]) {
      h.profile = stored
      const { status, body } = await get()
      expect(status).toBe(200)
      expect(body.step_label).toBeNull()
      expect(body.actions).toHaveLength(1)
      expect(body.counts.solicitar_demo).toBe(2)
    }
  })

  it('names the account’s own next step', async () => {
    h.profile = {
      stepLabel: 'hora de evaluación',
      nextStep: 'Agendar una evaluación',
      sellsTo: 'personas',
      signals: [
        { key: 'senal_1', label: 'A', points: 40 },
        { key: 'senal_2', label: 'B', points: 30 },
        { key: 'senal_3', label: 'C', points: 30 },
      ],
    }
    expect((await get()).body.step_label).toBe('hora de evaluación')
  })

  it('ignores a stored value that is not a usable profile', async () => {
    h.profile = { stepLabel: 'visita', signals: [] }
    expect((await get()).body.step_label).toBeNull()
  })

  it('still lists the activity when the config cannot be read', async () => {
    h.configFails = true
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.step_label).toBeNull()
    expect(body.actions).toHaveLength(1)
  })
})
