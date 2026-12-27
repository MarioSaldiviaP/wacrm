import type { SupabaseClient } from '@supabase/supabase-js'

import { AGENT_DEFAULTS } from '@/lib/ai/agent/defaults'
import { detectDelimiter, parseCsvLine } from '@/lib/contacts/parse-contact-csv'
import { normalizeKey } from '@/lib/contacts/dedupe'
import type { Visit } from '@/lib/visits/plan'

// What comes after the sale: how each customer buys, who looks after them
// and what is owed to them.

export interface Care {
  seller: string | null
  zone: string | null
  /** YYYY-MM-DD, like every date here. */
  last_order_at: string | null
  order_every_days: number | null
  monthly_value: number | string | null
  no_buy_reason: string | null
}
export const CARE_KINDS = ['order', 'visit', 'claim', 'delivery', 'task'] as const
export type CareKind = (typeof CARE_KINDS)[number]
export const CARE_STATUS = ['todo', 'doing', 'done'] as const
export type CareStatus = (typeof CARE_STATUS)[number]
/** Only a visit fills in the part about visits. */
export interface CareItem extends Visit {
  id: string
  kind: CareKind
  title: string
  status: CareStatus
  waits_on: 'us' | 'customer'
  source: 'team' | 'agent'
  due_at: string | null
  created_at: string
  done_at: string | null
}

const DAY = 86_400_000
/** The calendar day of a moment, YYYY-MM-DD: the same in the browser and on a server that runs in UTC. */
export const dayOf = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: AGENT_DEFAULTS.timezone })
export const daysSince = (day: string, now: number) => Math.round((Date.parse(dayOf(now)) - Date.parse(day)) / DAY)

/** How far into their usual rhythm they are: 1 = due to buy today. */
export const rhythm = (care: Care | null, now: number) =>
  care?.last_order_at ? daysSince(care.last_order_at, now) / (care.order_every_days ?? 30) : null

/** When they buy again if they keep their rhythm, YYYY-MM-DD. */
export const nextOrder = (care: Care | null | undefined) =>
  care?.last_order_at ? new Date(Date.parse(care.last_order_at) + (care.order_every_days ?? 30) * DAY).toISOString().slice(0, 10) : null

/** Half a turn late: they are not late any more, they are leaving. */
export const isLapsed = (care: Care | null, now: number) => (rhythm(care, now) ?? 0) >= 1.5

export const isOverdue = (item: Pick<CareItem, 'status' | 'due_at'>, now: number) =>
  item.status !== 'done' && !!item.due_at && item.due_at < dayOf(now)

/** For today or late: the same ones the menu counts. */
export const isDue = (item: Pick<CareItem, 'status' | 'due_at'>, now: number) =>
  item.status !== 'done' && !!item.due_at && item.due_at <= dayOf(now)

/** When it is: the hour of a visit, or the day something is due. */
export const momentOf = (item: Pick<CareItem, 'starts_at' | 'due_at'>) => item.starts_at ?? item.due_at ?? '9'

/** A reason the way it is counted: «precio.» and «Precio» are the same one. */
export function cleanReason(text: string): string | null {
  const said = [...text.replace(/\s+/g, ' ').trim()].slice(0, 60).join('').replace(/[\s.,;:!]+$/, '')
  return said ? said[0].toUpperCase() + said.slice(1) : null
}

/** How many gave each reason, the most common first. */
export function countReasons(reasons: (string | null | undefined)[]): [why: string, count: number][] {
  const seen = new Map<string, number>()
  for (const why of reasons) if (why) seen.set(why, (seen.get(why) ?? 0) + 1)
  return [...seen].sort((a, b) => b[1] - a[1])
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** What the assistant's reason for calling the team is about. */
export function kindOf(reason: string): CareKind {
  const said = fold(reason)
  if (/reclam|mal estado|vencid|danad|claim|complain/.test(said)) return 'claim'
  if (/visit|vendedor|pasar a ver/.test(said)) return 'visit'
  if (/pedido|order\b/.test(said)) return 'order'
  if (/despach|entrega|deliver/.test(said)) return 'delivery'
  return 'task'
}

export async function moveItem(db: SupabaseClient, id: string, status: CareStatus) {
  const { error } = await db
    .from('care_items')
    .update({ status, done_at: status === 'done' ? new Date().toISOString() : null })
    .eq('id', id)
  if (error) throw new Error(`care item: ${error.message}`)
}

// ------------------------------------------------------------ the portfolio, from a spreadsheet

const COLUMNS: Record<string, RegExp> = {
  phone: /^(telefono|celular|whatsapp|fono|phone)/,
  company: /^(empresa|almacen|cliente|razon|company|local)/,
  name: /^(nombre|contacto|name)/,
  seller: /^(vendedor|ejecutivo|seller)/,
  zone: /^(zona|comuna|ruta|ciudad|zone)/,
  last_order_at: /^(ultima (compra|venta|factura)|fecha|last)/,
  order_every_days: /^(cada|frecuencia|every)/,
  monthly_value: /^(compra|venta|monto|promedio|monthly)/,
  no_buy_reason: /^(motivo|observacion|reason)/,
}

/** "$340.000", "340000" and "1.250,50" as numbers. */
export function readAmount(text: string): number | null {
  let s = text.replace(/[^\d.,]/g, '')
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '')
  else if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.')
  else s = s.replace(/,/g, '')
  return s && Number.isFinite(Number(s)) ? Number(s) : null
}

/** "22-12-2026", "22/12/26" and "2026-12-22" as YYYY-MM-DD; null when it is not a real day. */
export function readDay(text: string): string | null {
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text.trim())
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/.exec(text.trim())
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3].padStart(4, '20'), local[2], local[1]] : []
  if (!y) return null
  const day = `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`
  const at = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day ? null : day
}

export interface PortfolioRow {
  phone: string
  name: string | null
  company: string | null
  care: Partial<Care>
}

/** Rows ready to save, and how many had no usable number. One row per phone: the last wins. */
export function readPortfolio(text: string): { rows: PortfolioRow[]; skipped: number; columns: string[] } {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const delimiter = detectDelimiter(lines[0])
  const at: Record<string, number> = {}
  parseCsvLine(lines[0], delimiter).forEach((h, i) => {
    const key = Object.keys(COLUMNS).find((k) => !(k in at) && COLUMNS[k].test(fold(h).trim()))
    if (key) at[key] = i
  })
  const columns = Object.keys(at)
  if (!('phone' in at)) return { rows: [], skipped: 0, columns }
  const rows = new Map<string, PortfolioRow>()
  let skipped = 0
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    const cells = parseCsvLine(line, delimiter)
    const cell = (k: string) => (k in at ? cells[at[k]]?.trim() || null : null)
    const phone = normalizeKey(cell('phone') ?? '')
    // Without a country code WhatsApp can't tell whose number it is.
    if (phone.length < 10) {
      skipped++
      continue
    }
    const care: Partial<Care> = {}
    // Only the columns the sheet brings: loading it again never empties the rest.
    if ('seller' in at) care.seller = cell('seller')
    if ('zone' in at) care.zone = cell('zone')
    if ('no_buy_reason' in at) care.no_buy_reason = cell('no_buy_reason')
    if ('last_order_at' in at) care.last_order_at = readDay(cell('last_order_at') ?? '')
    if ('monthly_value' in at) care.monthly_value = readAmount(cell('monthly_value') ?? '')
    if ('order_every_days' in at) {
      const n = Math.round(readAmount(cell('order_every_days') ?? '') ?? 0)
      care.order_every_days = n >= 1 && n <= 365 ? n : null
    }
    rows.set(phone, { phone, name: cell('name'), company: cell('company'), care })
  }
  return { rows: [...rows.values()], skipped, columns }
}

const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** Saves the sheet: new people become contacts, known ones only get their buying data. */
export async function savePortfolio(db: SupabaseClient, accountId: string, userId: string, rows: PortfolioRow[]) {
  for (const part of chunks(rows, 100)) {
    const { data: known, error: readError } = await db
      .from('contacts')
      .select('id, phone_normalized')
      .eq('account_id', accountId)
      .in('phone_normalized', part.map((r) => r.phone))
    if (readError) throw new Error(`contacts: ${readError.message}`)
    const ids = new Map((known ?? []).map((c) => [c.phone_normalized as string, c.id as string]))
    const fresh = part.filter((r) => !ids.has(r.phone))
    if (fresh.length) {
      const { data, error } = await db
        .from('contacts')
        .insert(fresh.map(({ phone, name, company }) => ({ account_id: accountId, user_id: userId, phone, name: name ?? company, company })))
        .select('id, phone_normalized')
      if (error) throw new Error(`contacts: ${error.message}`)
      data.forEach((c) => ids.set(c.phone_normalized, c.id))
    }
    const { error } = await db
      .from('customer_care')
      .upsert(part.map((r) => ({ contact_id: ids.get(r.phone)!, account_id: accountId, ...r.care, updated_at: new Date().toISOString() })))
    if (error) throw new Error(`care: ${error.message}`)
  }
}
