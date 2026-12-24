import { NextResponse } from 'next/server'

import { inside, refuse, type Params } from '@/lib/sheets/door'
import { callAudio } from '@/lib/voice/audio'

/** GET /api/r/<slug>/audio: the recording, for whoever may hear it. */
export async function GET(request: Request, context: Params) {
  const door = await inside(request, context, 'audio', 120)
  if (door instanceof NextResponse) return door
  const { db, sheet, person } = door
  if (!person.hears || !sheet.call?.has_audio) return refuse('not_found', 404)
  try {
    return (await callAudio(db, sheet.call)) ?? refuse('not_found', 404)
  } catch (err) {
    console.error('[sheet audio]', err instanceof Error ? err.message : err)
    return refuse('unavailable', 502)
  }
}
