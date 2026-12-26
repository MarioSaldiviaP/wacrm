import type { SupabaseClient } from '@supabase/supabase-js'

import { fetchAllPages, PAGE_SIZE } from '@/lib/supabase/paged-query'

// ------------------------------------------------------------
// Demo chats.
//
// Some conversations are not prospects: they are the team trying the
// system out. They are worth keeping — that is how the agent gets
// tested — but they must not sit in the pipeline, receive a sequence
// or a broadcast, or crowd the working inbox.
//
// A contact is a demo chat when it carries the reserved tag below. A
// tag, not a new column: it shows wherever tags already show, it can
// be put on or taken off from any screen, and it needs no migration.
// The tag is recognised by name, in any of the app's languages, the
// same way the agent recognises pipeline stages.
// ------------------------------------------------------------

export const DEMO_TAG_NAMES: Record<string, string> = {
  es: 'Demo de prueba',
  en: 'Test demo',
  pt: 'Demo de teste',
  ko: '테스트 데모',
}

export const DEMO_TAG_COLOR = '#64748b'

/**
 * The other reserved tag: whoever asked not to be written to again. The
 * agent puts it on (`AgentEngine.optOutTag`), and so can anybody here.
 */
export const OPT_OUT_TAG_NAMES = ['No contactar', 'Do not contact', 'Não contatar', '연락 금지']

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const among = (names: string[]) => {
  const known = new Set(names.map(fold))
  return (name: string | null | undefined) => typeof name === 'string' && known.has(fold(name))
}

/** True for the reserved tag, however it is cased or accented. */
export const isDemoTagName = among(Object.values(DEMO_TAG_NAMES))
const isOptOutTagName = among(OPT_OUT_TAG_NAMES)
/** Nobody carrying one of these is ever sent a campaign: a demo chat, or whoever asked not to be written to. */
export const isOffLimitsTagName = (name: string | null | undefined) => isDemoTagName(name) || isOptOutTagName(name)

/** True when one of these tags marks its contact as a demo chat. */
export function hasDemoTag(
  tags: readonly { name?: string | null }[] | null | undefined,
): boolean {
  return (tags ?? []).some((tag) => isDemoTagName(tag?.name))
}

export function demoTagNameFor(locale: string | null | undefined): string {
  const base = String(locale ?? '').toLowerCase().split(/[-_]/)[0]
  return DEMO_TAG_NAMES[base] ?? DEMO_TAG_NAMES.en
}

/**
 * Ids of the account's tags with a reserved name (usually one; more if
 * someone created it by hand in another language). Throws when the tags
 * can't be read, so each caller decides what an unknown answer means for it.
 */
const finder =
  (is: (name: string | null | undefined) => boolean) =>
  async (db: SupabaseClient, accountId?: string | null): Promise<string[]> => {
    const read = () => {
      const query = db.from('tags').select('id, name')
      return accountId ? query.eq('account_id', accountId) : query
    }
    const { data, error } = await read()
    if (error) throw new Error(error.message)
    let tags = (data ?? []) as { id: string; name: string | null }[]
    // An answer stops at a thousand, and a full one may have left ours out.
    if (tags.length >= PAGE_SIZE) tags = await fetchAllPages((from, to) => read().order('id').range(from, to))
    return tags.filter((tag) => is(tag.name)).map((tag) => tag.id)
  }
export const findDemoTagIds = finder(isDemoTagName)
export const findOptOutTagIds = finder(isOptOutTagName)
export const findOffLimitsTagIds = finder(isOffLimitsTagName)

/** Whether this contact is marked as a demo chat. Throws like the above. */
export const isDemoContact = async (db: SupabaseClient, accountId: string, contactId: string) =>
  carries(db, contactId, await findDemoTagIds(db, accountId))

/** They asked not to be written to again. Throws like the above. */
export const hasOptedOut = async (db: SupabaseClient, accountId: string, contactId: string) =>
  carries(db, contactId, await findOptOutTagIds(db, accountId))

async function carries(db: SupabaseClient, contactId: string, tagIds: string[]): Promise<boolean> {
  if (tagIds.length === 0) return false
  const { data, error } = await db
    .from('contact_tags')
    .select('tag_id')
    .eq('contact_id', contactId)
  if (error) throw new Error(error.message)
  return ((data ?? []) as { tag_id: string }[]).some((row) => tagIds.includes(row.tag_id))
}

/** The account's demo tag, created the first time it is needed. */
export async function ensureDemoTag(
  db: SupabaseClient,
  args: { accountId: string; userId: string; locale?: string | null },
): Promise<string> {
  const existing = await findDemoTagIds(db, args.accountId)
  if (existing.length > 0) return existing[0]
  const { data, error } = await db
    .from('tags')
    .insert({
      account_id: args.accountId,
      user_id: args.userId,
      name: demoTagNameFor(args.locale),
      color: DEMO_TAG_COLOR,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(error?.message ?? 'could not create the demo tag')
  return (data as { id: string }).id
}
