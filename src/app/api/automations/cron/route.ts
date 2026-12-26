import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { deliverBroadcast, finalizeBroadcastStatus } from '@/lib/whatsapp/broadcast-core'
import { releaseBroadcastDelivery } from '@/lib/whatsapp/broadcast-resume'
import { startDueScheduledBroadcasts } from '@/lib/whatsapp/broadcast-schedule'
import { authorizeCron } from '@/lib/cron/auth'
import {
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumePendingExecution,
} from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'
import { runStageMoves } from '@/lib/automations/stage-moves'
import { runVisits } from '@/lib/visits/run'
import { tellMeta } from '@/lib/whatsapp/conversions'

// Scheduled broadcasts are fanned out in after() below; one pass is up
// to 1 000 sequential sends.
export const maxDuration = 300

/**
 * Start the broadcasts whose scheduled time has come (wsp-1.9.0) and
 * deliver them after the response. Never throws — a broadcast problem
 * must not stop the automation queue below.
 */
async function runScheduledBroadcasts() {
  try {
    const admin = supabaseAdmin()
    const tick = await startDueScheduledBroadcasts(admin)
    if (tick.started.length > 0) {
      after(async () => {
        for (const { broadcastId, plan } of tick.started) {
          try {
            await deliverBroadcast(admin, plan)
          } catch (err) {
            console.error(
              '[automations-cron] scheduled broadcast delivery threw:',
              err instanceof Error ? err.message : err,
            )
            await finalizeBroadcastStatus(admin, broadcastId).catch(() => {})
          } finally {
            await releaseBroadcastDelivery(admin, broadcastId)
          }
        }
      })
    }
    return {
      started: tick.started.length,
      failed: tick.failed.length,
      excluded: tick.excluded,
    }
  } catch (err) {
    console.error(
      '[automations-cron] scheduled broadcasts failed:',
      err instanceof Error ? err.message : err,
    )
    return { started: 0, failed: 0, excluded: 0, error: true }
  }
}

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (pg_cron / Vercel Cron / external pinger) — requires
 * the shared secret in the `x-cron-secret` header; see
 * `@/lib/cron/auth` for where that secret can live.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const auth = await authorizeCron(request, supabaseAdmin)
  if (auth === 'not_configured') {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (auth !== 'ok') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Close out wait_for_reply runs whose 24h reply window lapsed. The
  // webhook already refuses to resume them; this just settles their
  // status and explains the outcome on the log.
  const broadcasts = await runScheduledBroadcasts()

  // The steps of each visit that are due. A problem there must not stop
  // the automation queue below.
  const visits = await runVisits(supabaseAdmin()).catch((err) => {
    console.error('[automations-cron] visits failed:', err instanceof Error ? err.message : err)
    return 0
  })

  // What a deal starts by getting to a stage.
  const stages = await runStageMoves(supabaseAdmin()).catch((err) => {
    console.error('[automations-cron] stages failed:', err instanceof Error ? err.message : err)
    return 0
  })

  // What became of those an ad brought.
  const meta = await tellMeta(supabaseAdmin()).catch((err) => {
    console.error('[automations-cron] meta failed:', err instanceof Error ? err.message : err)
    return 0
  })

  const expired = await expireAwaitingReplies()
  const requeued = await requeueStalledExecutions()

  const admin = supabaseAdmin()
  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(50)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!due || due.length === 0) return NextResponse.json({ processed: 0, expired, requeued, broadcasts, visits, stages, meta })

  let processed = 0
  for (const row of due) {
    if (!(await claimPendingExecution(row.id as string))) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      parked_step_id: (row.parked_step_id as string | null) ?? null,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed, expired, requeued, broadcasts, visits, stages, meta })
}
