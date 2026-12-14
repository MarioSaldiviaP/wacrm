import { timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

// ------------------------------------------------------------
// Who may call the cron endpoints.
//
// Waits in automations and timeouts in flows only move when something
// calls `/api/automations/cron` and `/api/flows/cron` on a schedule.
// The caller proves itself with a shared secret in `x-cron-secret`.
//
// The secret can come from two places:
//
//   - `AUTOMATION_CRON_SECRET` in the environment (upstream; for an
//     external pinger or a Docker sidecar).
//   - the single row of `app_cron_secret` (migration 076). The database
//     generates it and the database sends it — a pg_cron job reads the
//     row and calls the endpoint — so nobody has to copy a secret from
//     one dashboard to another.
//
// Either one opens the door. With neither, the endpoint answers 503.
// ------------------------------------------------------------

export type CronAuth = 'ok' | 'unauthorized' | 'not_configured'

const CACHE_MS = 60_000

let cached: { value: string | null; at: number } | null = null

/** For tests. */
export function resetCronSecretCache(): void {
  cached = null
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  // The length check is required by timingSafeEqual and leaks only the
  // length, which isn't sensitive.
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * The secret kept in the database, or null when the table is empty or
 * not there (a deployment that hasn't run migration 076). Remembered
 * for a minute so a stream of unauthorised calls can't turn into a
 * stream of queries.
 */
async function databaseSecret(
  db: () => SupabaseClient,
  now: number,
): Promise<string | null> {
  if (cached && now - cached.at < CACHE_MS) return cached.value
  let value: string | null = null
  try {
    const { data, error } = await db()
      .from('app_cron_secret')
      .select('secret')
      .limit(1)
      .maybeSingle()
    const secret = (data as { secret?: unknown } | null)?.secret
    if (!error && typeof secret === 'string' && secret.length >= 32) value = secret
  } catch {
    value = null
  }
  cached = { value, at: now }
  return value
}

export async function authorizeCron(
  request: Request,
  db: () => SupabaseClient,
  now: number = Date.now(),
): Promise<CronAuth> {
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const fromEnv = process.env.AUTOMATION_CRON_SECRET || null

  if (fromEnv && supplied && same(supplied, fromEnv)) return 'ok'

  const fromDb = await databaseSecret(db, now)
  if (fromDb && supplied && same(supplied, fromDb)) return 'ok'

  return fromEnv || fromDb ? 'unauthorized' : 'not_configured'
}
