import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { PRICE_WITHIN_MS, TELL_WITHIN_MS } from '@/lib/whatsapp/conversions'
import { decrypt } from '@/lib/whatsapp/encryption'
import { openDataset } from '@/lib/whatsapp/meta-api'

const t = getT('Api.conversions')

const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

/** Whether Meta is told what became of those its ads brought, how much it was told, and whether it is getting there. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const moves = () => supabase.from('deal_moves').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    const [config, told, waiting] = await Promise.all([
      supabase.from('whatsapp_config').select('waba_id, status, meta_dataset_id').eq('account_id', accountId).maybeSingle(),
      moves().not('told', 'is', null).neq('told', '{}').gte('at', ago(30 * 24 * 60 * 60_000)),
      // The cron goes by every five minutes: what has waited this long is not getting there. A sale may be waiting for its amount.
      moves()
        .is('told', null)
        .gte('at', ago(TELL_WITHIN_MS))
        .lte('at', ago(20 * 60_000))
        .or(`to_phase.is.null,to_phase.neq.bought,at.lte.${ago(PRICE_WITHIN_MS + 20 * 60_000)}`),
    ])
    const failed = config.error ?? told.error ?? waiting.error
    if (failed) throw failed
    const on = !!config.data?.meta_dataset_id
    return NextResponse.json({
      connected: config.data?.status === 'connected' && !!config.data.waba_id,
      on,
      told: told.count ?? 0,
      stuck: on && !!waiting.count,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Body: { on: boolean }. From then on, and only then: what happened before stays here. */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-conversions:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { on } = ((await request.json().catch(() => null)) ?? {}) as { on?: unknown }
    if (typeof on !== 'boolean') return NextResponse.json({ error: '`on` must be true or false' }, { status: 400 })

    const db = supabaseAdmin()
    let dataset: string | null = null
    if (on) {
      const { data: config, error } = await db
        .from('whatsapp_config')
        .select('waba_id, access_token, status')
        .eq('account_id', accountId)
        .maybeSingle()
      if (error) throw error
      if (!config?.waba_id || config.status !== 'connected') {
        return NextResponse.json({ error: t('notConnected') }, { status: 409 })
      }
      try {
        dataset = await openDataset({ wabaId: config.waba_id, accessToken: decrypt(config.access_token) })
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        console.error('[whatsapp/conversions] no dataset:', reason)
        return NextResponse.json({ error: t('refused', { reason }) }, { status: 502 })
      }
      const past = await db.from('deal_moves').update({ told: [] }).eq('account_id', accountId).is('told', null)
      if (past.error) throw past.error
    }
    const { error } = await db.from('whatsapp_config').update({ meta_dataset_id: dataset }).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ on })
  } catch (err) {
    return toErrorResponse(err)
  }
}
