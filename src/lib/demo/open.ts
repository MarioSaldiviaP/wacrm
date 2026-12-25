import type { SupabaseClient } from '@supabase/supabase-js'

import type { IndustryId } from './industries'
import { WORLDS, attendsVisits, demoRows } from './worlds'

/**
 * The demo of an industry for a person: its account is created the first
 * time and filled from scratch every time. The account is born a demo and
 * can't stop being one (migration 085), so this never touches a real
 * account's data. `admin` is the service-role client.
 *
 * `enter` runs before filling: a chat can only be handed to somebody who is
 * in the account. Without it the chats belong to nobody.
 */
export async function openDemo(
  admin: SupabaseClient,
  userId: string,
  world: IndustryId,
  enter?: (accountId: string) => Promise<void>,
): Promise<string> {
  const { data: demo, error } = await admin
    .from('accounts')
    .upsert(
      { name: WORLDS[world].company, owner_user_id: userId, default_currency: 'CLP', demo_world: world, own_medium: WORLDS[world].own, visits_on: attendsVisits(WORLDS[world]) },
      { onConflict: 'owner_user_id,demo_world' },
    )
    .select('id')
    .single()
  if (error) throw new Error(`demo account: ${error.message}`)
  await enter?.(demo.id)
  const filled = await admin.rpc('refill_demo_account', { p_account_id: demo.id, p_rows: demoRows(WORLDS[world], demo.id, userId) })
  if (filled.error) throw new Error(`demo refill: ${filled.error.message}`)
  return demo.id
}
