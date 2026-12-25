import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { demoWorldOf } from '@/lib/demo/account'
import { isIndustry } from '@/lib/demo/industries'
import { openDemo } from '@/lib/demo/open'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('Api')

/**
 * POST /api/demo  { world }  (owner)
 *
 * Opens the demo of an industry, filled from scratch, and makes it the
 * caller's active account. `from` is the one they were in; null when it
 * was already a demo.
 */
export async function POST(request: Request) {
  try {
    const { supabase, userId, accountId } = await requireRole('owner')
    const limit = checkRateLimit(`demo:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const world = ((await request.json().catch(() => null)) as { world?: unknown } | null)?.world
    if (!isIndustry(world)) return NextResponse.json({ error: t('demo.unknown') }, { status: 400 })

    const from = (await demoWorldOf(supabase, accountId)) ? null : accountId
    const enter = async (id: string) => {
      const { error } = await supabase.rpc('switch_account', { p_account_id: id })
      if (error) throw new Error(`demo switch: ${error.message}`)
    }
    try {
      return NextResponse.json({ ok: true, account_id: await openDemo(supabaseAdmin(), userId, world, enter), from })
    } catch (err) {
      // Never left inside a demo that didn't fill.
      await supabase.rpc('switch_account', { p_account_id: accountId })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
