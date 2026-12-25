import { NextResponse } from 'next/server'

import { inside, type Params } from '@/lib/sheets/door'
import { readTold, tell, track } from '@/lib/sheets/portal'

/**
 * POST /api/r/<slug>/me { name?, company?, phone?, job?, wantsOwn?, answers?, did? }
 *
 * What somebody who is in tells us, and what they did with the sheet.
 */
export async function POST(request: Request, context: Params) {
  const door = await inside(request, context, 'me', 120)
  if (door instanceof NextResponse) return door
  const { db, sheet, person } = door
  const body = (await request.json().catch(() => null)) as { did?: unknown } | null
  if (body?.did === 'listened' || body?.did === 'shared') await track(db, person, body.did)
  const told = readTold(body, sheet.content)
  if (Object.values(told).some((v) => v !== undefined)) await tell(db, sheet, person, told)
  return NextResponse.json({ ok: true })
}
