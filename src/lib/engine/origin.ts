import type { SupabaseClient } from '@supabase/supabase-js'

import { MEDIA, mediumOf, SYSTEMS, type Medium, type SystemKey } from '@/lib/contacts/media'
import type { ContactReferralSource } from '@/lib/contacts/referral-source'
import { STOPPED_MS } from '@/lib/stream'

// What brought somebody in: what is known of them (the ad or the link they
// pressed, what somebody here wrote down) or the first thing that reached
// them before they wrote. Read from what the account already stores.

export interface Origin {
  key: Medium
  /** Which one: what the ad said, the name of the campaign, of the automation, why they were called. */
  what?: string
}
export interface Touch extends Origin {
  /** When it reached them. Without it, it is known to be what brought them. */
  at?: string
}

/** Somebody writes because of something that reached them this long ago, at most. */
const COUNTS_MS = STOPPED_MS

const named = ({ key, what }: Origin): Origin => ({ key, ...(what && { what }) })

/**
 * Why somebody came in at `at`: what is known of them settles it.
 * Otherwise it is whatever happened first that week; nothing, and they
 * came on their own.
 */
export function originOf(touches: Touch[], at: string): Origin {
  const until = Date.parse(at)
  const ago = (t: Touch) => until - Date.parse(t.at!)
  const first = touches.find((t) => !t.at) ?? touches.filter((t) => ago(t) >= 0 && ago(t) <= COUNTS_MS).sort((a, b) => ago(b) - ago(a))[0]
  return first ? named(first) : { key: 'direct' }
}

/** What an account stores of what reached a contact. */
export interface Reached {
  referral_source?: ContactReferralSource | null
  voice_calls?: { started_at: string; scenario?: string | null }[]
  broadcast_recipients?: { sent_at: string | null; replied_at: string | null; broadcast: { name: string } | null }[]
  automation_logs?: { created_at: string; automation: { name: string } | null }[]
}

export function touchesOf(r: Reached): Touch[] {
  return [
    ...(r.referral_source ? [{ key: mediumOf(r.referral_source)!, what: r.referral_source.headline ?? r.referral_source.body }] : []),
    ...(r.voice_calls ?? []).map((c): Touch => ({ key: 'call', at: c.started_at, what: c.scenario ?? undefined })),
    // A campaign brings in whoever answered it, not everybody it was sent to.
    ...(r.broadcast_recipients ?? []).flatMap((b): Touch[] => (b.sent_at && b.replied_at ? [{ key: 'broadcast', at: b.sent_at, what: b.broadcast?.name }] : [])),
    ...(r.automation_logs ?? []).map((l): Touch => ({ key: 'automation', at: l.created_at, what: l.automation?.name })),
  ]
}

/** Somebody's chats, the first time they wrote in each. */
export interface Chats {
  conversations?: { created_at: string; first_inbound_at: string | null }[]
}

/** What brought a contact in the very first time, from all that is stored about them. */
export function firstOrigin(r: Reached & Chats): Origin {
  const early = (dates: (string | null)[]) => dates.flatMap((d) => d ?? []).sort((a, b) => Date.parse(a) - Date.parse(b))[0]
  const touches = touchesOf(r)
  const wrote = early((r.conversations ?? []).map((c) => c.first_inbound_at))
  if (wrote) {
    const opened = early(r.conversations!.map((c) => c.created_at))
    // The chat was there a while before they wrote: somebody here opened it.
    if (Date.parse(wrote) - Date.parse(opened) > 60_000) touches.push({ key: 'team', at: opened })
    return originOf(touches, wrote)
  }
  // They never wrote: whatever reached them first or, with nothing on record, whoever added them.
  const [first] = touches.sort((a, b) => Date.parse(a.at ?? '1970') - Date.parse(b.at ?? '1970'))
  return first ? named(first) : { key: 'team' }
}

const PART = 100
/** Where each of these contacts came from: one answer, whatever page asks. */
export async function loadOrigins(db: SupabaseClient, ids: string[]): Promise<Map<string, Origin>> {
  const parts = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / PART) }, async (_, i) => {
      const { data, error } = await db
        .from('contacts')
        .select(
          'id, referral_source, conversations(created_at, first_inbound_at), voice_calls(started_at, scenario), broadcast_recipients(sent_at, replied_at, broadcast:broadcasts(name)), automation_logs(created_at, automation:automations(name))',
        )
        .in('id', ids.slice(i * PART, (i + 1) * PART))
        // Only the first ones can be what brought them.
        .order('created_at', { referencedTable: 'automation_logs' })
        .limit(20, { referencedTable: 'automation_logs' })
      if (error) throw new Error(`origins: ${error.message}`)
      return data as unknown as (Reached & Chats & { id: string })[]
    }),
  )
  return new Map(parts.flat().map((r) => [r.id, firstOrigin(r)]))
}

/** The people who came in through some media. */
export interface Share {
  media: Medium[]
  count: number
  /** How many of them are at least in each step, and how many stay there. */
  reached: number[]
  here: number[]
}
export interface MediumShare extends Share {
  key: Medium
  /** Which ones: the ads, the campaigns…, whoever brought more first. */
  which: { what: string; count: number }[]
}
/** A way in: a system or the one medium the account puts forward, which runs on its own. */
export type WayKey = SystemKey | Medium
export interface Source extends Share {
  key: WayKey
  parts: MediumShare[]
}

/** Fewer people than this in a stage say nothing about where they came from. */
const ENOUGH = 3
/**
 * The way in that weighs more among those who got far than among those who
 * came in: its part of the first stage, and of the last one with people enough.
 */
export function bestWay(values: number[], ways: Pick<Source, 'key' | 'reached'>[]): { key: WayKey; stage: number; start: number; end: number } | null {
  const stage = values.findLastIndex((n, i) => i > 0 && n >= ENOUGH)
  if (stage < 0) return null
  const [best] = ways
    .map((w) => ({ key: w.key, stage, start: w.reached[0] / values[0], end: w.reached[stage] / values[stage] }))
    .sort((a, b) => b.end - b.start - (a.end - a.start))
  return best && best.end - best.start >= 0.1 ? best : null
}

/**
 * The ways people came in: the medium the account puts forward first, then
 * the three systems without it. `steps`: the people of each step, everybody
 * who got there and those who stay.
 */
export function sourcesOf(steps: { reached: string[]; here: string[] }[], origin: (id: string) => Origin | undefined, own?: Medium | null): Source[] {
  const share = (media: Medium[]): Share => {
    const of = (ids: string[]) => ids.filter((id) => media.includes(origin(id)?.key as Medium)).length
    const reached = steps.map((s) => of(s.reached))
    return { media, count: reached[0] ?? 0, reached, here: steps.map((s) => of(s.here)) }
  }
  const part = (key: Medium): MediumShare => {
    const which = new Map<string, number>()
    for (const id of steps[0]?.reached ?? []) {
      const from = origin(id)
      if (from?.key === key && from.what) which.set(from.what, (which.get(from.what) ?? 0) + 1)
    }
    return { key, ...share([key]), which: [...which].map(([what, count]) => ({ what, count })).sort((a, b) => b.count - a.count) }
  }
  const rest = (Object.keys(MEDIA) as Medium[]).filter((m) => m !== own)
  const ways: { key: WayKey; media: Medium[] }[] = [
    ...(own ? [{ key: own, media: [own] }] : []),
    ...SYSTEMS.map((key) => ({ key, media: rest.filter((m) => MEDIA[m] === key) })),
  ]
  return ways
    .map(({ key, media }): Source => ({ key, ...share(media), parts: media.map(part).filter((p) => p.count > 0).sort((a, b) => b.count - a.count) }))
    .filter((s) => s.count > 0)
}
