import type { SupabaseClient } from '@supabase/supabase-js'

import { nextMove, story, type ClientFile, type Moment, type Stage } from './file'

// A person's line on its own: everything that happened with them, in
// order, and what comes next. It is what their line in the pipeline opens
// into.

interface Said {
  id: string
  conversation_id: string
  sender_type: string
  content_text: string | null
  created_at: string
}

/** A stretch of a chat: all that was said until it went quiet for half a day. */
export interface Talk {
  id: string
  chat: string
  at: string
  /** They spoke in it. Otherwise we wrote and nobody answered. */
  theirs: boolean
  messages: number
  /** What says the most of it. */
  text: string | null
}

const APART = 12 * 3_600_000

/** Messages, the oldest first, as the times they talked. */
export function talksOf(rows: Said[]): Talk[] {
  const talks: (Talk & { until: number })[] = []
  for (const m of rows) {
    const now = Date.parse(m.created_at)
    const theirs = m.sender_type === 'customer'
    const last = talks.at(-1)
    // To insist before they answer is still the same attempt.
    const same = last && last.chat === m.conversation_id && (now - last.until < APART || (!theirs && !last.theirs))
    if (!last || !same) {
      talks.push({ id: m.id, chat: m.conversation_id, at: m.created_at, theirs, messages: 1, text: m.content_text, until: now })
      continue
    }
    last.messages++
    last.until = now
    // Their words weigh more than ours, and the longest say more than a hello.
    const better = theirs === last.theirs ? theirs ? (m.content_text?.length ?? 0) > (last.text?.length ?? 0) : !!m.content_text : theirs
    if (better) last.text = m.content_text
    // What nobody has answered is as old as the last attempt, which is the one it shows.
    if (!last.theirs) last.at = m.created_at
    last.theirs ||= theirs
  }
  return talks.map(({ until: _, ...talk }) => talk)
}

export interface Knot {
  id: string
  kind: Exclude<Moment['kind'], 'first' | 'message'> | 'talk' | 'sent' | 'next'
  /** When. Of the next one, since when it waits or when it is due. */
  at: string | null
  text?: string | null
  /** How many messages. */
  count?: number
  /** The stage it is about, by its own name. */
  stage?: string
  /** Where it is told whole. */
  href?: string
  /** What the next step is: asked, owed or agreed. Null, nobody agreed on anything. */
  move?: 'waiting' | 'owed' | 'agreed' | null
}

/** More than these don't fit across a screen: the middle stays in the chat. */
const MAX = 6

/** The knots of their line: what happened, the oldest first, and what comes next. */
export function threadOf(f: ClientFile, stages: Stage[], talks: Talk[], now: number): Knot[] {
  const past = [
    ...story(f, stages).filter((m) => m.kind !== 'first' && m.kind !== 'message').map((m): Knot => ({ ...m, kind: m.kind as Knot['kind'] })),
    ...talks.map((k): Knot => ({ id: k.id, kind: k.theirs ? 'talk' : 'sent', at: k.at, text: k.text, count: k.messages, href: `/inbox?c=${k.chat}` })),
  ].sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!))
  const move = nextMove(f, now)
  const kind = move && move.kind !== 'said' ? move.kind : null
  const chat = talks.at(-1)?.chat ?? f.conversations[0]?.id
  return [
    ...(past.length > MAX ? [past[0], ...past.slice(1 - MAX)] : past),
    { id: 'next', kind: 'next', at: (kind && move!.at) || null, text: kind && move!.text, move: kind, href: chat && `/inbox?c=${chat}` },
  ]
}

/** Who wrote last, and when. */
export interface Last {
  by: 'them' | 'agent' | 'team'
  at: string
}

/** What was said with somebody, and how much of it the agent answered on its own. */
export async function loadTalks(db: SupabaseClient, chats: string[]): Promise<{ talks: Talk[]; byAgent: number; last?: Last }> {
  if (!chats.length) return { talks: [], byAgent: 0 }
  // ponytail: the latest 500 messages; a longer story is read in the chat.
  const { data, error } = await db
    .from('messages')
    .select('id, conversation_id, sender_type, content_text, created_at')
    .in('conversation_id', chats)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw new Error(`talks: ${error.message}`)
  const rows = (data as Said[]).reverse()
  const end = rows.at(-1)
  const last: Last | undefined = end && { by: end.sender_type === 'customer' ? 'them' : end.sender_type === 'bot' ? 'agent' : 'team', at: end.created_at }
  return { last, talks: talksOf(rows), byAgent: rows.filter((m) => m.sender_type === 'bot').length }
}
