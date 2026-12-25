import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { demoStatus } from '@/lib/auth/demo-status'
import { BRAND_COOKIE } from '@/lib/brand'
import { isIndustry } from '@/lib/demo/industries'
import { getT } from '@/lib/i18n/translate'
import { inside, refuse, type Params } from '@/lib/sheets/door'
import { guestDemo } from '@/lib/sheets/guest'
import { tellTeam, track } from '@/lib/sheets/portal'
import { createClient } from '@/lib/supabase/server'

const t = getT('Sheet')
const tDemo = getT('Demo')

/**
 * POST /api/r/<slug>/demo { world }
 *
 * Signs whoever is in a sheet into the CRM, with that industry's demo
 * just filled. Somebody who is already signed in keeps their session and
 * gets a 409: they have a demo of their own (see /api/demo).
 */
export async function POST(request: Request, context: Params) {
  const door = await inside(request, context, 'demo', 20)
  if (door instanceof NextResponse) return door
  const { db, sheet, person } = door
  const world = ((await request.json().catch(() => null)) as { world?: unknown } | null)?.world
  if (!isIndustry(world)) return refuse('world', 400)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user && !demoStatus(user)) return refuse('signed_in', 409)

  try {
    const { error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash: await guestDemo(db, { slug: sheet.slug, company: sheet.content.company }, person, world) })
    if (error) throw error
    // The demo goes on under the name they came in with.
    if (sheet.content.brand) (await cookies()).set({ name: BRAND_COOKIE, value: sheet.content.brand, path: '/', maxAge: 31_536_000, sameSite: 'lax' })
  } catch (err) {
    console.error('[sheet demo]', err instanceof Error ? err.message : err)
    return refuse('demo', 502)
  }
  const { count } = await db.from('sheet_events').select('id', { count: 'exact', head: true }).eq('person_id', person.id).eq('kind', 'demo')
  await track(db, person, 'demo')
  if (!count) await tellTeam(db, sheet, person, t('crm.demo', { who: person.name || person.email }), tDemo(`industries.${world}`))
  return NextResponse.json({ ok: true })
}
