import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { authorizeCron } from '@/lib/cron/auth'
import { syncErp, type ErpConnectionRow } from '@/lib/erp/store'

export const maxDuration = 300

/** Refreshes catalogue and customers of every connected account. Hourly is enough. */
export async function GET(request: Request) {
  const auth = await authorizeCron(request, supabaseAdmin)
  if (auth !== 'ok') {
    return NextResponse.json({ error: auth === 'not_configured' ? 'cron not configured' : 'Unauthorized' }, { status: auth === 'not_configured' ? 503 : 401 })
  }
  const admin = supabaseAdmin()
  const { data, error } = await admin.from('erp_connections').select('*').eq('enabled', true).order('synced_at', { ascending: true, nullsFirst: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  let ok = 0
  let failed = 0
  // ponytail: one after another; split per account if the hour isn't enough.
  for (const c of (data ?? []) as ErpConnectionRow[]) {
    await syncErp(admin, c).then(
      () => ok++,
      (err) => {
        failed++
        console.error(`[erp/cron] account ${c.account_id}:`, err)
      },
    )
  }
  return NextResponse.json({ ok, failed })
}
