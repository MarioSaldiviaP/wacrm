import type { SupabaseClient } from '@supabase/supabase-js'

import { demoEmail, newDemoSlug, seatDemoUser } from '@/lib/auth/demo-access'
import type { IndustryId } from '@/lib/demo/industries'
import { openDemo } from '@/lib/demo/open'
import { SESSION_HOURS } from './access'
import type { Person } from './portal'

/**
 * The CRM with an industry's made-up business in it, for somebody who is
 * inside a sheet, and the token that signs them in once.
 *
 * They are no user of ours, whatever their email says: a 4-digit PIN must
 * never open an account that is. They get a user that is only for this. It
 * has no password and no mail reaches it, it is an agent of its own demo
 * account and of no other, and its clock runs out when the session of the
 * sheet would (see lib/auth/demo-status).
 */
export async function guestDemo(
  admin: SupabaseClient,
  sheet: { slug: string; company?: string },
  person: Pick<Person, 'id' | 'name' | 'email' | 'demo_user'>,
  world: IndustryId,
): Promise<string> {
  const app_metadata = { demo: { sheet: sheet.slug, company: sheet.company, expires_at: new Date(Date.now() + SESSION_HOURS * 3_600_000).toISOString() } }
  const { data, error } = person.demo_user
    ? await admin.auth.admin.updateUserById(person.demo_user, { app_metadata })
    : await admin.auth.admin.createUser({
        email: demoEmail(newDemoSlug()),
        email_confirm: true,
        user_metadata: { full_name: person.name },
        app_metadata,
      })
  if (error) throw new Error(`demo user: ${error.message}`)
  const { id, email } = data.user
  if (!person.demo_user) {
    const { error: lost } = await admin.from('sheet_people').update({ demo_user: id }).eq('id', person.id)
    if (lost) throw new Error(`sheet_people: ${lost.message}`)
  }
  // On screen they are who they are.
  await openDemo(admin, id, world, (accountId) => seatDemoUser(admin, id, accountId, { email: person.email }))
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: email! })
  if (link.error) throw new Error(`demo link: ${link.error.message}`)
  return link.data.properties.hashed_token
}
