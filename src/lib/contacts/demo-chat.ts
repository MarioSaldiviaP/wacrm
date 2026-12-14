import type { SupabaseClient } from '@supabase/supabase-js'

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

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const KNOWN = new Set(Object.values(DEMO_TAG_NAMES).map(fold))

/** True for the reserved tag, however it is cased or accented. */
export function isDemoTagName(name: string | null | undefined): boolean {
  return typeof name === 'string' && KNOWN.has(fold(name))
}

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
 * Ids of the account's demo tag (usually one; more if someone created
 * it by hand in another language). Throws when the tags can't be read,
 * so each caller decides what an unknown answer means for it.
 */
export async function findDemoTagIds(
  db: SupabaseClient,
  accountId?: string | null,
): Promise<string[]> {
  let query = db.from('tags').select('id, name')
  if (accountId) query = query.eq('account_id', accountId)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return ((data ?? []) as { id: string; name: string | null }[])
    .filter((tag) => isDemoTagName(tag.name))
    .map((tag) => tag.id)
}

/** Whether this contact is marked as a demo chat. Throws like the above. */
export async function isDemoContact(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<boolean> {
  const tagIds = await findDemoTagIds(db, accountId)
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
