import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { demoDoor } from '@/lib/auth/demo-status'
import { cookieName, isPin, newSession, readEmail, SESSION_HOURS, spendPin } from '@/lib/sheets/access'
import { atTheDoor, refuse, type Params } from '@/lib/sheets/door'
import { arrive, personByEmail, track } from '@/lib/sheets/portal'
import { createClient } from '@/lib/supabase/server'

const cookie = (slug: string, value: string, maxAge: number) => ({
  name: cookieName(slug),
  value,
  maxAge,
  path: '/',
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
})

/** POST /api/r/<slug>/enter { email, pin }: the right PIN opens a session of a few hours. */
export async function POST(request: Request, context: Params) {
  const door = await atTheDoor(request, context, 'enter', 40)
  if (door instanceof NextResponse) return door
  const { db, sheet } = door
  const body = (await request.json().catch(() => null)) as { email?: unknown; pin?: unknown } | null
  const email = readEmail(body?.email)
  if (!email || !isPin(body?.pin)) return refuse('pin', 401)
  const person = await personByEmail(db, sheet, email)
  if (!person || !(await spendPin(db, person.id, body.pin))) return refuse('pin', 401)

  // Their first time puts them in the CRM. Should that fail they still get in, and it is tried again next time.
  if (!person.entered_at) await arrive(db, sheet, person).catch((err) => console.error('[sheet arrive]', err instanceof Error ? err.message : err))
  await track(db, person, 'entered')
  ;(await cookies()).set(cookie(sheet.slug, newSession(sheet.slug, person.id), SESSION_HOURS * 3600))
  return NextResponse.json({ ok: true, named: Boolean(person.name) })
}

/** DELETE /api/r/<slug>/enter: leaves, and the demo opened from here closes with it. */
export async function DELETE(request: Request, context: Params) {
  const door = await atTheDoor(request, context, 'enter', 40)
  if (door instanceof NextResponse) return door
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (demoDoor(user) === `/r/${door.sheet.slug}`) await supabase.auth.signOut({ scope: 'local' })
  ;(await cookies()).set(cookie(door.sheet.slug, '', 0))
  return NextResponse.json({ ok: true })
}
