import { beforeAll, describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { hashPin, isSlug, issuePin, newPin, newSession, newSlug, PIN_TRIES, PINS_PER_HOUR, readEmail, readSession, readShare, SESSION_HOURS, shareToken, spendPin } from './access'

const PERSON = '6a0f1be9-a65a-45d6-8f40-cc49f3344e34'
const SLUG = 'empresa-2345678abc'

beforeAll(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'a-key-for-tests'
})

describe('what a link carries', () => {
  it('makes slugs that can be read and not guessed', () => {
    const slug = newSlug('Ferretería Ñuñoa & Cía.')
    expect(slug).toMatch(/^ferreteria-nunoa-cia-[a-z2-9]{10}$/)
    expect(isSlug(slug) && isSlug(newSlug('')) && isSlug(newSlug('한국'))).toBe(true)
    expect(newSlug('x')).not.toBe(newSlug('x'))
    expect(isSlug("a' or 1=1--")).toBe(false)
  })
  it('takes an email as people type it, and nothing that means more to a search', () => {
    expect(readEmail('  Ana.Rojas@Empresa.CL ')).toBe('ana.rojas@empresa.cl')
    for (const bad of ['ana', 'ana@empresa', '%@empresa.cl', 'a b@c.cl', 'a@b.cl,c@d.cl', 7, null]) expect(readEmail(bad)).toBeNull()
  })
  it('says who shared it and whether the recording goes along', () => {
    const [plain, audio] = [shareToken(SLUG, PERSON, false), shareToken(SLUG, PERSON, true)]
    expect(readShare(SLUG, plain)).toEqual({ from: PERSON, audio: false })
    expect(readShare(SLUG, audio)).toEqual({ from: PERSON, audio: true })
    // Turning one into the other, or using it on another sheet, breaks it.
    expect(readShare(SLUG, `${plain.slice(0, 22)}1${plain.slice(23)}`)).toBeNull()
    expect(readShare('otra-empresa-2345678abc', audio)).toBeNull()
  })
})

describe('the session', () => {
  it('lasts its hours, on its sheet, for its person', () => {
    const cookie = newSession(SLUG, PERSON, 0)
    const hours = (n: number) => n * 3_600_000
    expect(readSession(SLUG, cookie, hours(SESSION_HOURS) - 1)).toBe(PERSON)
    expect(readSession(SLUG, cookie, hours(SESSION_HOURS))).toBeNull()
    expect(readSession('otra-empresa-2345678abc', cookie, 1)).toBeNull()
    const [, until, mark] = cookie.split('.')
    expect(readSession(SLUG, `${PERSON.replace('6', '7')}.${until}.${mark}`, 1)).toBeNull()
    expect(readSession(SLUG, `${PERSON}.${Number(until) + hours(24)}.${mark}`, 1)).toBeNull()
    expect(readSession(SLUG, undefined)).toBeNull()
  })
})

/** Just enough of a database: one PIN row and how many were asked for. */
function fakeDb(asked = 0) {
  const row: { hash: string; expires_at: string; tries: number } = { hash: '', expires_at: '', tries: 0 }
  const events = { count: asked }
  const query = (table: string) => {
    let patch: Partial<typeof row> | null = null
    const only: Record<string, unknown> = {}
    const q = {
      select: () => q,
      eq: (column: string, value: unknown) => ((only[column] = value), q),
      gte: () => q,
      insert: async () => ((events.count += 1), { error: null }),
      upsert: async (value: typeof row) => (Object.assign(row, value), { error: null }),
      update: (value: Partial<typeof row>) => ((patch = value), q),
      maybeSingle: async () => ({ data: { ...row }, error: null }),
      then: (done: (v: unknown) => void) => {
        if (table === 'sheet_events') return done({ count: events.count, error: null })
        const hit = (['tries', 'hash'] as const).every((c) => !(c in only) || only[c] === row[c])
        if (hit && patch) Object.assign(row, patch)
        done({ data: hit ? [{ person_id: PERSON }] : [], error: null })
      },
    }
    return q
  }
  return { db: { from: query } as unknown as SupabaseClient, row, events }
}
const asker = { id: PERSON, sheet_id: 's', account_id: 'a' }

describe('the PIN', () => {
  it('is four digits, kept only as a hash of its owner', () => {
    for (let i = 0; i < 50; i++) expect(newPin()).toMatch(/^\d{4}$/)
    expect(hashPin(PERSON, '1234')).not.toBe(hashPin('someone-else', '1234'))
  })
  it('works once', async () => {
    const { db, row } = fakeDb()
    const pin = await issuePin(db, asker)
    expect(pin).toMatch(/^\d{4}$/)
    expect(row.hash).not.toContain(pin)
    expect(await spendPin(db, PERSON, pin!)).toBe(true)
    expect(await spendPin(db, PERSON, pin!)).toBe(false)
  })
  it('stops listening after its tries, even to the right one', async () => {
    const { db } = fakeDb()
    const pin = (await issuePin(db, asker))!
    const wrong = pin === '0000' ? '0001' : '0000'
    for (let i = 0; i < PIN_TRIES; i++) expect(await spendPin(db, PERSON, wrong)).toBe(false)
    expect(await spendPin(db, PERSON, pin)).toBe(false)
  })
  it('runs out', async () => {
    const { db, row } = fakeDb()
    const pin = (await issuePin(db, asker))!
    row.expires_at = new Date(Date.now() - 1).toISOString()
    expect(await spendPin(db, PERSON, pin)).toBe(false)
  })
  it('is not handed out without end, except by the team', async () => {
    const { db } = fakeDb(PINS_PER_HOUR)
    expect(await issuePin(db, asker)).toBeNull()
    expect(await issuePin(db, asker, true)).toMatch(/^\d{4}$/)
  })
})
