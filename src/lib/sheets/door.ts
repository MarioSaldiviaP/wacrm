import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { cookieName, isSlug } from './access'
import { openSheet, visitor, type Person, type Sheet } from './portal'

// What every route of /api/r/<slug> does before anything else.

export type Params = { params: Promise<{ slug: string }> }
/** Reasons go as codes: the page has the words. */
export const refuse = (error: string, status: number) => NextResponse.json({ error }, { status })

/** The sheet, while this address hasn't asked for too much. */
export async function atTheDoor(
  request: Request,
  { params }: Params,
  use: string,
  limit: number,
): Promise<{ db: SupabaseClient; sheet: Sheet } | NextResponse> {
  // ponytail: per server instance; what protects the PIN is counted in the database.
  const taken = checkRateLimit(`sheet:${use}:${getClientIp(request)}`, { limit, windowMs: 600_000 })
  if (!taken.success) return rateLimitResponse(taken)
  const { slug } = await params
  const db = supabaseAdmin()
  const sheet = isSlug(slug) ? await openSheet(db, slug) : null
  return sheet ? { db, sheet } : refuse('not_found', 404)
}

/** The same, for somebody who is already in. */
export async function inside(
  request: Request,
  context: Params,
  use: string,
  limit: number,
): Promise<{ db: SupabaseClient; sheet: Sheet; person: Person } | NextResponse> {
  const door = await atTheDoor(request, context, use, limit)
  if (door instanceof NextResponse) return door
  const person = await visitor(door.db, door.sheet, (await cookies()).get(cookieName(door.sheet.slug))?.value)
  return person ? { ...door, person } : refuse('session', 401)
}
