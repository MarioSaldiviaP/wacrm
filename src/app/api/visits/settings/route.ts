import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { LOOK_BACK_MS, officeOf } from '@/lib/visits/run'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { createAgent, getAgent } from '@/lib/voice/elevenlabs'
import { visitAgent, voiceOf } from '@/lib/voice/visit-agent'

const t = getT('Api.visits')

/** What the screens need to draw a visit and its steps. */
export interface VisitSettings {
  on: boolean
  /** They are on and they work. */
  calls: boolean
  /** A demo only shows them. */
  demo: boolean
  zone: string
  /** Who has received customers lately, with the last phone written for them. */
  sellers: { name: string; phone: string | null }[]
  /** Visits with a day that have no result yet: they get their messages when this is turned on. */
  waiting: number
}

/** GET /api/visits/settings: any member. */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [office, recent] = await Promise.all([
      officeOf(db, accountId),
      db
        .from('care_items')
        .select('seller, seller_phone, status, outcome, starts_at')
        .eq('account_id', accountId)
        .eq('kind', 'visit')
        .order('created_at', { ascending: false })
        .limit(300),
    ])
    if (recent.error) throw new Error(`visits: ${recent.error.message}`)
    const since = Date.now() - LOOK_BACK_MS
    const sellers = new Map<string, string | null>()
    for (const { seller, seller_phone } of recent.data ?? []) if (seller && !sellers.get(seller)) sellers.set(seller, seller_phone)
    return NextResponse.json({
      on: office.on,
      calls: office.demo ? office.on : !!office.line,
      demo: office.demo,
      zone: office.zone,
      sellers: [...sellers].map(([name, phone]) => ({ name, phone })),
      waiting: (recent.data ?? []).filter((v) => v.status === 'doing' && !v.outcome && v.starts_at && Date.parse(v.starts_at) > since).length,
    } satisfies VisitSettings)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/visits/settings  (admin+)  { on?, calls? }
 *
 * Turning calls on creates, once, the agent that makes them, in the
 * account's own ElevenLabs workspace. Creating it costs nothing.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`visits-settings:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = ((await request.json().catch(() => null)) ?? {}) as { on?: unknown; calls?: unknown }
    const db = supabaseAdmin()

    if (typeof body.calls === 'boolean') {
      const config = await loadVoiceConfig(db, accountId)
      const key = voiceApiKey(config)
      let agentId = config?.visit_agent_id ?? null
      if (body.calls) {
        if (!key || !config?.outbound_enabled || !config.agent_id || !config.phone_number_id || !config.webhook_secret) {
          return NextResponse.json({ error: t('callsNeedVoice') }, { status: 400 })
        }
        if (!agentId) {
          try {
            const voice = voiceOf(await getAgent(key, config.agent_id))
            agentId = await createAgent(key, visitAgent(process.env.NEXT_PUBLIC_APP_LOCALE ?? 'en', t('agentName'), voice))
          } catch (err) {
            console.error('[visits/settings]', err instanceof Error ? err.message : err)
            return NextResponse.json({ error: t('callsFailed') }, { status: 502 })
          }
        }
      }
      if (config) {
        const { error } = await db.from('voice_configs').update({ visit_calls: body.calls, visit_agent_id: agentId }).eq('account_id', accountId)
        if (error) throw new Error(`voice_configs: ${error.message}`)
      }
    }
    if (typeof body.on === 'boolean') {
      const { error } = await db.from('accounts').update({ visits_on: body.on }).eq('id', accountId)
      if (error) throw new Error(`accounts: ${error.message}`)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
