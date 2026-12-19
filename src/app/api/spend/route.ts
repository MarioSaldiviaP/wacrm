import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { estimateAiCost, type UsageTokens } from '@/lib/ai/cost'
import { fetchAllPages } from '@/lib/supabase/paged-query'

/**
 * GET /api/spend  (admin+, operator account only)
 *
 * What the system itself costs this month: Twilio (calls and numbers),
 * ElevenLabs (plan and credits), the AI model and the fixed infrastructure bill.
 * These are the operator's own provider accounts, so the route answers
 * only for the account named in SPEND_ACCOUNT_ID; every other account
 * gets 404 and never sees them.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    if (accountId !== process.env.SPEND_ACCOUNT_ID) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 })
    }
    const [twilio, elevenlabs, ai] = await Promise.all([
      loadTwilio(),
      loadElevenLabs(),
      loadAi(supabase, accountId),
    ])
    return NextResponse.json(
      { twilio, elevenlabs, ai, fixedInfraUsd: envUsd('SPEND_FIXED_INFRA_USD', 46) },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    return toErrorResponse(error)
  }
}

function envUsd(name: string, fallback: number) {
  const raw = process.env[name]
  const n = raw ? Number(raw) : fallback
  return Number.isFinite(n) ? n : fallback
}

// null = not configured; { error } = configured but the provider failed.
async function loadTwilio() {
  const sid = process.env.TWILIO_ACCOUNT_SID
  const token = process.env.TWILIO_AUTH_TOKEN
  if (!sid || !token) return null
  const base = `https://api.twilio.com/2010-04-01/Accounts/${sid}`
  const headers = { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` }
  try {
    const [bal, use, all] = await Promise.all([
      fetch(`${base}/Balance.json`, { headers, signal: AbortSignal.timeout(8000) }),
      fetch(`${base}/Usage/Records/ThisMonth.json?Category=calls`, {
        headers,
        signal: AbortSignal.timeout(8000),
      }),
      // Everything billed, number rental included, not just the calls.
      fetch(`${base}/Usage/Records/ThisMonth.json?Category=totalprice`, {
        headers,
        signal: AbortSignal.timeout(8000),
      }),
    ])
    const bad = [bal, use, all].find((r) => !r.ok)
    if (bad) return { error: `twilio_${bad.status}` }
    const b = await bal.json()
    const u = (await use.json()).usage_records?.[0]
    const total = (await all.json()).usage_records?.[0]
    return {
      balance: Number(b.balance),
      currency: String(b.currency ?? 'USD'),
      monthCost: Math.abs(Number(total?.price ?? 0)),
      monthMinutes: Number(u?.usage ?? 0),
    }
  } catch {
    return { error: 'twilio_unreachable' }
  }
}

async function loadElevenLabs() {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) return null
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return { error: `elevenlabs_${res.status}` }
    const s = await res.json()
    return {
      used: Number(s.character_count ?? 0),
      limit: Number(s.character_limit ?? 0),
      resetAt: s.next_character_count_reset_unix
        ? new Date(s.next_character_count_reset_unix * 1000).toISOString()
        : null,
      // Plan price only: the API doesn't report credit top-ups.
      planUsd: envUsd('SPEND_ELEVENLABS_USD', 22),
    }
  } catch {
    return { error: 'elevenlabs_unreachable' }
  }
}

// Calendar month in UTC, the same month Twilio reports.
async function loadAi(db: SupabaseClient, accountId: string) {
  const now = new Date()
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  try {
    const rows = await fetchAllPages<UsageTokens>((from, to) =>
      db
        .from('ai_usage_log')
        .select('model, prompt_tokens, completion_tokens')
        .eq('account_id', accountId)
        .gte('created_at', since)
        .order('id')
        .range(from, to),
    )
    return { ...estimateAiCost(rows), calls: rows.length }
  } catch {
    return { error: 'ai_usage_unavailable' }
  }
}
