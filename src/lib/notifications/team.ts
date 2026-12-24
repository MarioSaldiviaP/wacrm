import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The owner and the admins of an account.
 *
 * An owner with several accounts has a profile row only in the one they
 * have open. Their notice must not depend on which that is: it waits in
 * this account and shows on the account switcher.
 */
export async function adminsOf(db: SupabaseClient, accountId: string): Promise<string[]> {
  const { data } = await db
    .from('profiles')
    .select('user_id')
    .eq('account_id', accountId)
    .in('account_role', ['owner', 'admin'])
  const { data: account } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle()
  const owner = (account as { owner_user_id?: string } | null)?.owner_user_id
  return [...new Set([...((data ?? []) as { user_id: string }[]).map((p) => p.user_id), ...(owner ? [owner] : [])])]
}
