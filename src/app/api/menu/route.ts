import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { isLapsed, type Care } from '@/lib/clients/care'
import { STOPPED_MS } from '@/lib/stream'

/** Today where the browser is; an unknown zone is read as UTC. */
function todayIn(timeZone: string | null): string {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: timeZone ?? 'UTC' })
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/**
 * GET /api/menu?tz=America/Santiago
 *
 * Any member: how many wait for somebody behind each page of the menu, by its
 * `labelKey`. Notices and unread chats are not here: the menu counts them live.
 */
export async function GET(request: Request) {
  try {
    const { supabase: db, accountId } = await getCurrentAccount()
    const now = Date.now()
    const count = (table: string) => db.from(table).select('id', { count: 'exact', head: true }).eq('account_id', accountId)

    const [pipelines, calls, service, automations, care] = await Promise.all([
      // Nobody has moved them in a week.
      count('deals').eq('status', 'open').lt('updated_at', new Date(now - STOPPED_MS).toISOString()),
      // The same ones as `needsFollowUp`.
      count('voice_calls').not('next_step', 'is', null).is('outcome', null),
      count('care_items').neq('status', 'done').lte('due_at', todayIn(new URL(request.url).searchParams.get('tz'))),
      count('automation_logs').eq('status', 'failed').gte('created_at', new Date(now - 86_400_000).toISOString()),
      // Whoever bought longest ago first: if they are too many to read, these are the ones to count.
      db.from('customer_care').select('last_order_at, order_every_days').eq('account_id', accountId).not('last_order_at', 'is', null).order('last_order_at'),
    ])
    for (const { error } of [pipelines, calls, service, automations, care]) {
      if (error) throw new Error(`menu: ${error.message}`)
    }

    return NextResponse.json(
      {
        pipelines: pipelines.count,
        calls: calls.count,
        service: service.count,
        automations: automations.count,
        customers: (care.data as Care[]).filter((c) => isLapsed(c, now)).length,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
