// ============================================================
// Scheduled broadcasts (wsp-1.9.0).
//
// The wizard can now save a campaign for later instead of sending it
// from the browser tab: it writes the `broadcasts` row with
// status 'scheduled' + `scheduled_at`, and every recipient row as
// 'pending' with its params frozen — exactly the shape a resume pass
// already knows how to deliver.
//
// The automations cron (pg_cron, every 5 minutes) calls
// `startDueScheduledBroadcasts`, which for each campaign whose time has
// come:
//
//   1. flips it 'scheduled' → 'sending' with ONE conditional UPDATE, so
//      two overlapping cron ticks can never both start it (a WhatsApp
//      message cannot be recalled);
//   2. takes the delivery lock used by Resume;
//   3. builds the delivery plan through `planBroadcastResume`, which
//      drops whoever must not get it any more since it was scheduled:
//      they are stamped failed with a clear reason instead of messaged.
//
// The caller fans the plans out with `deliverBroadcast` (in `after()`)
// and releases each lock when done. Nothing here sends a message.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  BroadcastError,
  finalizeBroadcastStatus,
  type BroadcastPlan,
} from '@/lib/whatsapp/broadcast-core';
import {
  claimBroadcastDelivery,
  planBroadcastResume,
  releaseBroadcastDelivery,
} from '@/lib/whatsapp/broadcast-resume';

export { SCHEDULE_MIN_LEAD_MS, isValidScheduleTime } from '@/lib/broadcast-schedule-time';

/** Campaigns started per cron tick. The rest wait for the next one. */
export const SCHEDULED_PER_TICK = 5;

export interface StartedScheduledBroadcast {
  broadcastId: string;
  plan: BroadcastPlan;
}

export interface ScheduledTickResult {
  started: StartedScheduledBroadcast[];
  /** Campaigns that could not start; marked 'failed' with the reason. */
  failed: { broadcastId: string; reason: string }[];
  /** Recipients skipped because of what changed after scheduling. */
  excluded: number;
}

interface Deps {
  claim: typeof claimBroadcastDelivery;
  release: typeof releaseBroadcastDelivery;
  plan: typeof planBroadcastResume;
  finalize: typeof finalizeBroadcastStatus;
}

const defaultDeps: Deps = {
  claim: claimBroadcastDelivery,
  release: releaseBroadcastDelivery,
  plan: planBroadcastResume,
  finalize: finalizeBroadcastStatus,
};

/**
 * Start every scheduled broadcast that is due. Never throws: a problem
 * with one campaign marks that campaign failed and moves on.
 */
export async function startDueScheduledBroadcasts(
  db: SupabaseClient,
  now: Date = new Date(),
  deps: Deps = defaultDeps
): Promise<ScheduledTickResult> {
  const result: ScheduledTickResult = { started: [], failed: [], excluded: 0 };

  const { data: due, error } = await db
    .from('broadcasts')
    .select('id, account_id')
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
    .order('scheduled_at', { ascending: true })
    .limit(SCHEDULED_PER_TICK);

  if (error) {
    console.error('[broadcast-schedule] due lookup failed:', error.message);
    return result;
  }

  for (const row of (due ?? []) as { id: string; account_id: string }[]) {
    // 1. Win the start. Only the tick whose UPDATE still sees
    //    'scheduled' goes on; any other gets zero rows back.
    const { data: won, error: winError } = await db
      .from('broadcasts')
      .update({ status: 'sending', updated_at: now.toISOString() })
      .eq('id', row.id)
      .eq('status', 'scheduled')
      .select('id');
    if (winError || !Array.isArray(won) || won.length === 0) continue;

    // 2. Delivery lock (same one Resume uses).
    if (!(await deps.claim(db, row.account_id, row.id, now))) {
      // Someone is already delivering it; leave it to them.
      continue;
    }

    try {
      // 3. Plan exactly like a resume of the pending rows.
      const { plan, excluded } = await deps.plan(db, row.account_id, row.id, 'pending');
      result.excluded += excluded;
      result.started.push({ broadcastId: row.id, plan });
    } catch (err) {
      const reason =
        err instanceof BroadcastError || err instanceof Error
          ? err.message
          : 'Unknown error';
      console.error(`[broadcast-schedule] ${row.id} could not start:`, reason);
      result.failed.push({ broadcastId: row.id, reason });
      if (err instanceof BroadcastError && err.code === 'nothing_to_resume') {
        // Everyone was excluded: settle it from the recipient rows.
        await deps.finalize(db, row.id).catch(() => {});
      } else {
        await db
          .from('broadcasts')
          .update({ status: 'failed', updated_at: now.toISOString() })
          .eq('id', row.id);
      }
      await deps.release(db, row.id);
    }
  }

  return result;
}

/**
 * Cancel a scheduled broadcast before it starts: back to 'draft', time
 * cleared, recipient rows removed. One conditional UPDATE, so it can't
 * race a cron tick that is starting it — whichever lands first wins and
 * the other sees no row. Returns false when it was no longer scheduled.
 */
export async function cancelScheduledBroadcast(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('broadcasts')
    .update({
      status: 'draft',
      scheduled_at: null,
      total_recipients: 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .eq('status', 'scheduled')
    .select('id');
  if (error) throw new Error(error.message);
  if (!Array.isArray(data) || data.length === 0) return false;

  const { error: delError } = await db
    .from('broadcast_recipients')
    .delete()
    .eq('broadcast_id', broadcastId);
  if (delError) throw new Error(delError.message);
  return true;
}
