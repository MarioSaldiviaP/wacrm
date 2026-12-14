import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { authorizeCron, resetCronSecretCache } from './auth'

const DB_SECRET = 'd'.repeat(64)
const ENV_SECRET = 'env-secret-for-an-external-pinger'

function request(secret?: string): Request {
  return new Request('https://app.example/api/automations/cron', {
    headers: secret === undefined ? {} : { 'x-cron-secret': secret },
  })
}

/** A database whose `app_cron_secret` answers with `row` (or an error). */
function database(row: { secret: unknown } | null, error: { message: string } | null = null) {
  const calls = { count: 0, tables: [] as string[] }
  const db = () =>
    ({
      from: (table: string) => {
        calls.count++
        calls.tables.push(table)
        const b = {
          select: () => b,
          limit: () => b,
          maybeSingle: async () => ({ data: error ? null : row, error }),
        }
        return b
      },
    }) as unknown as SupabaseClient
  return { db, calls }
}

beforeEach(() => {
  resetCronSecretCache()
  vi.stubEnv('AUTOMATION_CRON_SECRET', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('authorizeCron', () => {
  it('is not configured when there is no secret anywhere', async () => {
    const { db } = database(null)
    expect(await authorizeCron(request('anything'), db)).toBe('not_configured')
    expect(await authorizeCron(request(), db)).toBe('not_configured')
  })

  it('accepts the secret the database keeps', async () => {
    const { db, calls } = database({ secret: DB_SECRET })
    expect(await authorizeCron(request(DB_SECRET), db)).toBe('ok')
    expect(calls.tables).toEqual(['app_cron_secret'])
  })

  it('refuses a wrong or missing secret once one is configured', async () => {
    const { db } = database({ secret: DB_SECRET })
    expect(await authorizeCron(request('d'.repeat(63) + 'x'), db)).toBe('unauthorized')
    expect(await authorizeCron(request(DB_SECRET + 'd'), db)).toBe('unauthorized')
    expect(await authorizeCron(request(''), db)).toBe('unauthorized')
    expect(await authorizeCron(request(), db)).toBe('unauthorized')
  })

  it('accepts the environment secret without asking the database', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', ENV_SECRET)
    const { db, calls } = database({ secret: DB_SECRET })
    expect(await authorizeCron(request(ENV_SECRET), db)).toBe('ok')
    expect(calls.count).toBe(0)
  })

  it('accepts either secret when both exist', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', ENV_SECRET)
    const { db } = database({ secret: DB_SECRET })
    expect(await authorizeCron(request(DB_SECRET), db)).toBe('ok')
    expect(await authorizeCron(request(ENV_SECRET), db)).toBe('ok')
    expect(await authorizeCron(request('neither'), db)).toBe('unauthorized')
  })

  it('never lets an empty header match an empty or missing secret', async () => {
    const { db } = database({ secret: '' })
    expect(await authorizeCron(request(''), db)).toBe('not_configured')
  })

  it('ignores a database secret too short to be the generated one', async () => {
    const { db } = database({ secret: 'short' })
    expect(await authorizeCron(request('short'), db)).toBe('not_configured')
  })

  it('treats a database without the table as having no secret', async () => {
    const missing = database(null, { message: 'relation "app_cron_secret" does not exist' })
    expect(await authorizeCron(request('x'), missing.db)).toBe('not_configured')

    resetCronSecretCache()
    vi.stubEnv('AUTOMATION_CRON_SECRET', ENV_SECRET)
    // …and the environment secret keeps working on such a deployment.
    expect(await authorizeCron(request(ENV_SECRET), missing.db)).toBe('ok')
    expect(await authorizeCron(request('wrong'), missing.db)).toBe('unauthorized')
  })

  it('survives the database client throwing', async () => {
    const db = () => {
      throw new Error('no service role key')
    }
    expect(await authorizeCron(request('x'), db)).toBe('not_configured')
  })

  it('remembers the database answer for a minute, then reads again', async () => {
    const { db, calls } = database({ secret: DB_SECRET })
    const t0 = 1_000_000
    for (let i = 0; i < 5; i++) await authorizeCron(request('wrong'), db, t0 + i * 1000)
    expect(calls.count).toBe(1)
    await authorizeCron(request('wrong'), db, t0 + 61_000)
    expect(calls.count).toBe(2)
  })
})
