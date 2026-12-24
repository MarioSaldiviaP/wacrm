import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadSetupConfig } from '@/lib/ai/setup/runs'
import { AiError } from '@/lib/ai/types'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { brandOf, BRANDS } from '@/lib/brand'
import { getRequestBrandId } from '@/lib/brand-request'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { newSlug, readEmail } from '@/lib/sheets/access'
import { refuse } from '@/lib/sheets/door'
import { setOwner } from '@/lib/sheets/portal'
import { readSheet } from '@/lib/sheets/sheet'
import { writeSheet } from '@/lib/sheets/write'
import { keepAudio } from '@/lib/voice/audio'
import type { TranscriptTurn } from '@/lib/voice/call-event'

// The model reads the whole call and writes the sheet in one go.
export const maxDuration = 120

interface Call {
  id: string
  account_id: string
  conversation_id: string
  agent_name: string | null
  duration_secs: number | null
  transcript: TranscriptTurn[]
  started_at: string
  has_audio: boolean
  audio_path: string | null
  contact: { id: string; name: string | null; company: string | null; email: string | null; phone: string | null } | null
}

/** Who signs a sheet: whoever signed the last one, or the person writing this. */
async function hostOf(db: SupabaseClient, accountId: string, userId: string, brand: string) {
  const [{ data: last }, { data: me }] = await Promise.all([
    db.from('call_sheets').select('content').eq('account_id', accountId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('profiles').select('full_name').eq('user_id', userId).maybeSingle(),
  ])
  const host = last && readSheet(last.content).host
  if (host?.name) return Object.values(BRANDS).some((b) => b.name === host.role) ? { ...host, role: brand } : host
  return { name: (me?.full_name as string | undefined) || brand, role: brand }
}

/**
 * POST /api/sheets { callId }  (admin+)
 *
 * Writes the sheet of a call, or writes it again. Its link stays as it
 * was: a new one opens nothing until somebody turns it on.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`sheet-write:${userId}`, { limit: 10, windowMs: 600_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { callId?: unknown } | null
    if (typeof body?.callId !== 'string' || !isUuid(body.callId)) return refuse('not_found', 404)

    const { data, error } = await supabase
      .from('voice_calls')
      .select('id, account_id, conversation_id, agent_name, duration_secs, transcript, started_at, has_audio, audio_path, contact:contacts(id, name, company, email, phone)')
      .eq('id', body.callId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(`voice_calls: ${error.message}`)
    const call = data as unknown as Call | null
    if (!call) return refuse('not_found', 404)
    if (!call.transcript.some((turn) => turn.role === 'user')) return refuse('silent', 422)

    const { config, blocker } = await loadSetupConfig(supabase, accountId)
    if (!config) return refuse(blocker, 400)

    const { contact } = call
    // The client sees the name it is written under.
    const brand = brandOf(await getRequestBrandId())
    const written = await writeSheet(config, {
      company: contact?.company ?? '',
      person: contact?.name ?? '',
      call: {
        at: call.started_at,
        seconds: call.duration_secs ?? (call.transcript.at(-1)?.at ?? 0) + 5,
        agent: (call.agent_name ?? '').split(' · ')[0],
        turns: call.transcript,
      },
      host: await hostOf(supabase, accountId, userId, brand.name),
    })
    const content = { ...written, brand: brand.id }

    const db = supabaseAdmin()
    const { data: known, error: e } = await db.from('call_sheets').select('id').eq('call_id', call.id).maybeSingle()
    if (e) throw new Error(`call_sheets: ${e.message}`)
    const saved = known
      ? await db.from('call_sheets').update({ content, updated_at: new Date().toISOString() }).eq('id', known.id)
      : await db.from('call_sheets').insert({ account_id: accountId, call_id: call.id, slug: newSlug(content.company), content })
    if (saved.error) throw new Error(`call_sheets: ${saved.error.message}`)

    if (!known) {
      const { data: made } = await db.from('call_sheets').select('id, account_id').eq('call_id', call.id).single()
      const email = readEmail(contact?.email)
      if (made && email) await setOwner(db, made, email, contact)
    }
    // Without it the recording still plays, from the voice provider and without jumping to a point.
    await keepAudio(db, call).catch((err) => console.error('[sheet audio]', err instanceof Error ? err.message : err))
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (!(err instanceof AiError)) return toErrorResponse(err)
    console.error('[sheet write]', err.code, err.message)
    return refuse('model', 502)
  }
}
