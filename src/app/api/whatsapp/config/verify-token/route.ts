// ============================================================
// POST /api/whatsapp/config/verify-token   (admin+)
//
// Generates a fresh webhook verify token on the server, stores it
// (encrypted) on the account's WhatsApp config and returns it ONCE so
// it can be pasted into Meta's webhook settings. Needs no access token:
// changing where Meta delivers webhooks must not require re-pasting the
// permanent token. The previous verify token stops matching.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import { getT } from '@/lib/i18n/translate'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { newVerifyToken } from '@/lib/whatsapp/verify-token'

const t = getT('Api')


export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const token = newVerifyToken()
    // Service role, scoped to the caller's account by the filter below.
    const { data, error } = await supabaseAdmin()
      .from('whatsapp_config')
      .update({ verify_token: encrypt(token) })
      .eq('account_id', accountId)
      .select('id')

    if (error) {
      console.error('[verify-token] update failed:', error.message)
      return NextResponse.json({ error: t('whatsappConfig.validateFailed') }, { status: 500 })
    }
    if (!Array.isArray(data) || data.length === 0) {
      return NextResponse.json({ error: t('whatsappConfig.noConfig') }, { status: 404 })
    }
    return NextResponse.json({ verify_token: token })
  } catch (error) {
    console.error('Error in verify-token POST:', error)
    return toErrorResponse(error)
  }
}
