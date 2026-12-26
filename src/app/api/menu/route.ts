import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { isLapsed, type Care } from '@/lib/clients/care'
import { stoppedIds } from '@/lib/pipeline-path'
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
 * `labelKey`. Notices and waiting chats are not here: the menu counts them live.
 */
export async function GET(request: Request) {
  try {
    const { supabase: db, accountId } = await getCurrentAccount()
    const now = Date.now()
    const count = (table: string) => db.from(table).select('id', { count: 'exact', head: true }).eq('account_id', accountId)

    const [pipelines, idle, calls, service, automations, care] = await Promise.all([
      db.from('pipelines').select('stages:pipeline_stages(id, position, phase)').eq('account_id', accountId),
      // Nobody changed them in a week: whether somebody talked to the person is for the pipeline's rule to say.
      // ponytail: reads the first 1,000; the menu says "99+" long before.
      db.from('deals').select('id, status, stage_id, created_at, updated_at, contact:contacts(conversations(last_message_at), voice_calls(started_at))').eq('account_id', accountId).eq('status', 'open').lt('updated_at', new Date(now - STOPPED_MS).toISOString()),
      // The same ones as `needsFollowUp`.
      count('voice_calls').not('next_step', 'is', null).is('outcome', null),
      count('care_items').neq('status', 'done').lte('due_at', todayIn(new URL(request.url).searchParams.get('tz'))),
      count('automation_logs').eq('status', 'failed').gte('created_at', new Date(now - 86_400_000).toISOString()),
      // Whoever bought longest ago first: if they are too many to read, these are the ones to count.
      db.from('customer_care').select('last_order_at, order_every_days').eq('account_id', accountId).not('last_order_at', 'is', null).order('last_order_at'),
    ])
    for (const { error } of [pipelines, idle, calls, service, automations, care]) {
      if (error) throw new Error(`menu: ${error.message}`)
    }

    return NextResponse.json(
      {
        pipelines: pipelines.data!.reduce((sum, p) => sum + stoppedIds(idle.data as unknown as Parameters<typeof stoppedIds>[0], p.stages, now).size, 0),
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
