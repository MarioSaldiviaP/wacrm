import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

// ============================================================
// Who gets into a sheet. The link alone opens nothing: it asks for an
// email, sends a 4-digit PIN to it, and the right PIN leaves a signed
// cookie for a few hours. Four digits are easy to remember and easy to
// guess, so what protects them is counted in the database, where every
// server instance sees the same numbers.
// ============================================================

export const SESSION_HOURS = 8
export const PIN_MINUTES = 15
export const PIN_TRIES = 5
/** PINs one person can ask for. Together with PIN_TRIES this is what a guesser gets. */
export const PINS_PER_HOUR = 5
export const PINS_PER_DAY = 10
/** PINs one sheet sends in a day, whoever asks: the link is not a mailer. */
export const SHEET_PINS_PER_DAY = 80

const secret = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
  return key
}
/** Each use signs under its own name, so one kind can't pass for another. */
const sign = (use: 'pin' | 'session' | 'share', value: string) =>
  createHmac('sha256', secret()).update(`call-sheet:${use}:${value}`).digest('base64url')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export const isSlug = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{8,80}$/.test(v)
export const isPin = (v: unknown): v is string => typeof v === 'string' && /^\d{4}$/.test(v)

export function readEmail(v: unknown): string | null {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return email.length <= 254 && /^[\p{L}\d.!#$&'/=?^_{|}~+-]+@[\p{L}\d-]+(\.[\p{L}\d-]+)*\.[\p{L}]{2,}$/u.test(email) ? email : null
}

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
/** The company, to know what the link is, and ten letters nobody can guess. */
export function newSlug(company: string) {
  const name = company.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  const tail = Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  return name ? `${name}-${tail}` : tail
}

export const newPin = () => String(randomInt(10_000)).padStart(4, '0')
export const hashPin = (personId: string, pin: string) => sign('pin', `${personId}:${pin}`)

// ---- session ------------------------------------------------

export const cookieName = (slug: string) => `sheet_${slug.slice(-10)}`

export function newSession(slug: string, personId: string, now = Date.now()) {
  const until = now + SESSION_HOURS * 3_600_000
  return `${personId}.${until}.${sign('session', `${slug}:${personId}:${until}`)}`
}

/** The person a cookie belongs to, or null when it isn't ours, isn't for this sheet or ran out. */
export function readSession(slug: string, cookie: string | undefined, now = Date.now()): string | null {
  const [personId, until, mark] = (cookie ?? '').split('.')
  if (!personId || !until || !mark || !(Number(until) > now)) return null
  return same(mark, sign('session', `${slug}:${personId}:${until}`)) ? personId : null
}

// ---- share --------------------------------------------------

/** What a shared link says: who shared it and whether the recording goes along. */
export function shareToken(slug: string, personId: string, audio: boolean) {
  const from = Buffer.from(personId.replaceAll('-', ''), 'hex').toString('base64url') + (audio ? '1' : '0')
  return `${from}${sign('share', `${slug}:${from}`).slice(0, 12)}`
}

export function readShare(slug: string, token: unknown): { from: string; audio: boolean } | null {
  if (typeof token !== 'string' || token.length !== 35) return null
  const from = token.slice(0, 23)
  if (!same(token.slice(23), sign('share', `${slug}:${from}`).slice(0, 12))) return null
  const hex = Buffer.from(from.slice(0, 22), 'base64url').toString('hex')
  return { from: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), audio: from[22] === '1' }
}

// ---- PIN ----------------------------------------------------

const since = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

type Asker = { id: string; sheet_id: string; account_id: string }

/** Whether a person, or everybody on their sheet, already asked for as many PINs as we give. */
async function askedTooMuch(db: SupabaseClient, person: Asker): Promise<boolean> {
  const count = (column: 'person_id' | 'sheet_id', id: string, hours: number) =>
    db.from('sheet_events').select('id', { count: 'exact', head: true }).eq(column, id).eq('kind', 'pin').gte('at', since(hours))
  const [hour, day, sheet] = await Promise.all([
    count('person_id', person.id, 1),
    count('person_id', person.id, 24),
    count('sheet_id', person.sheet_id, 24),
  ])
  const failed = hour.error ?? day.error ?? sheet.error
  if (failed) throw new Error(`sheet_events: ${failed.message}`)
  return (hour.count ?? 0) >= PINS_PER_HOUR || (day.count ?? 0) >= PINS_PER_DAY || (sheet.count ?? 0) >= SHEET_PINS_PER_DAY
}

/** A new PIN for a person, or null when too many were asked for. The team, who reads it out to them, has no limit. */
export async function issuePin(db: SupabaseClient, person: Asker, byTeam = false): Promise<string | null> {
  if (!byTeam) {
    if (await askedTooMuch(db, person)) return null
    // Counted before it is sent: a mail that fails still used a turn.
    const { error } = await db.from('sheet_events').insert({ sheet_id: person.sheet_id, account_id: person.account_id, person_id: person.id, kind: 'pin' })
    if (error) throw new Error(`sheet_events: ${error.message}`)
  }
  const pin = newPin()
  const { error: saved } = await db.from('sheet_pins').upsert({
    person_id: person.id,
    hash: hashPin(person.id, pin),
    expires_at: new Date(Date.now() + PIN_MINUTES * 60_000).toISOString(),
    tries: 0,
  })
  if (saved) throw new Error(`sheet_pins: ${saved.message}`)
  return pin
}

/** Whether a PIN is the one in force. It works once, and only for so many tries. */
export async function spendPin(db: SupabaseClient, personId: string, pin: string): Promise<boolean> {
  const { data, error } = await db.from('sheet_pins').select('hash, expires_at, tries').eq('person_id', personId).maybeSingle()
  if (error) throw new Error(`sheet_pins: ${error.message}`)
  if (!data || data.tries >= PIN_TRIES || Date.parse(data.expires_at) <= Date.now()) return false
  // The try is taken before looking at the PIN, and only if nobody took
  // it meanwhile: many guesses at once still count one by one.
  const { data: taken, error: lost } = await db
    .from('sheet_pins')
    .update({ tries: data.tries + 1 })
    .eq('person_id', personId)
    .eq('tries', data.tries)
    .eq('hash', data.hash)
    .select('person_id')
  if (lost) throw new Error(`sheet_pins: ${lost.message}`)
  if (!taken?.length || !same(data.hash, hashPin(personId, pin))) return false
  // Used: one that nobody has replaces it.
  await db.from('sheet_pins').update({ hash: randomBytes(16).toString('hex'), tries: PIN_TRIES }).eq('person_id', personId)
  return true
}
