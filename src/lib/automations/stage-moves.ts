import type { SupabaseClient } from '@supabase/supabase-js'

import { dealPhase, isAsideStage, type Phase } from '@/lib/pipeline-path'
import { runAutomationsForTrigger, runOver } from './engine'

// Getting to a stage starts what the account set up for it. The database
// notes every move (migration 092); the cron picks up the new ones.

/** Dropped on the wrong stage and put back, or taken through one on the way: nothing starts. */
const SETTLE_MS = 2 * 60_000
/** A move the server took longer than this to see is old news. */
const STALE_MS = 24 * 60 * 60_000
/** Each one may send a message, and a run of the cron has five minutes for everything it does. */
const BATCH = 100
const START_WITHIN_MS = 60_000

interface Place {
  position: number
  pipeline_id: string
  phase: Phase | null
}
export interface StageMove {
  id: string
  account_id: string
  deal_id: string
  at: string
  from_phase: Phase | null
  to_phase: Phase | null
  from: Place | null
  to: Place | null
  deal: {
    title: string
    contact_id: string | null
    status: string | null
    stage: { name: string; phase: Phase | null } | null
    contact: { company: string | null } | null
  } | null
}

/** Whether a move took its deal to a new stage, and it is still there. */
export function arrives({ at, from_phase, to_phase, from, to, deal }: StageMove, now: number): boolean {
  if (!to_phase || to_phase === from_phase || now - Date.parse(at) > STALE_MS) return false
  if (!deal?.contact_id || dealPhase(deal.status, deal.stage ?? undefined) !== to_phase) return false
  // Coming back from a pause is getting there, and so is another pipeline.
  if (isAsideStage({ phase: from_phase }) || isAsideStage({ phase: to_phase })) return true
  if (!from || !to || from.pipeline_id !== to.pipeline_id) return true
  // Stepping back along the path is putting something right. So is opening
  // again what was closed as sold, whatever column it had been left in.
  const reopened = from_phase === 'bought' && from.phase !== 'bought' && to_phase !== 'returning'
  return !reopened && to.position >= from.position
}

/** Starts what the new moves set off. Returns how many did. */
export async function runStageMoves(db: SupabaseClient, now = Date.now()): Promise<number> {
  const seen = { acted_at: new Date(now).toISOString() }
  const settled = new Date(now - SETTLE_MS).toISOString()

  const set = await db.from('automations').select('account_id, trigger_config').eq('trigger_type', 'stage_reached').eq('is_active', true)
  if (set.error) throw new Error(`automations: ${set.error.message}`)
  const accounts = [...new Set(set.data.map((a) => a.account_id as string))]
  const wanted = new Set(set.data.map((a) => `${a.account_id} ${a.trigger_config?.phase}`))

  // Where nothing is set up a move is only seen: setting something up later doesn't dig up the past.
  let idle = db.from('deal_moves').update(seen).is('acted_at', null).lte('at', settled)
  if (accounts.length) idle = idle.not('account_id', 'in', `(${accounts.join(',')})`)
  const passed = await idle
  if (passed.error) throw new Error(`deal_moves: ${passed.error.message}`)
  if (!accounts.length) return 0

  const waiting = await db
    .from('deal_moves')
    .select(`id, account_id, deal_id, at, from_phase, to_phase,
      from:pipeline_stages!deal_moves_from_stage_id_fkey(position, pipeline_id, phase),
      to:pipeline_stages!deal_moves_to_stage_id_fkey(position, pipeline_id, phase),
      deal:deals(title, contact_id, status, stage:pipeline_stages(name, phase), contact:contacts(company))`)
    .in('account_id', accounts)
    .is('acted_at', null)
    .lte('at', settled)
    .order('at')
    .limit(BATCH)
  if (waiting.error) throw new Error(`deal_moves: ${waiting.error.message}`)
  const moves = waiting.data as unknown as StageMove[]
  // One for each person and stage: a deal that went and came back before we
  // looked, or two of theirs that got there together, is one arrival.
  const starting = new Map(
    moves
      .filter((m) => wanted.has(`${m.account_id} ${m.to_phase}`) && arrives(m, now))
      .map((m) => [`${m.deal!.contact_id} ${m.to_phase}`, m]),
  )
  const ids = new Set([...starting.values()].map((m) => m.id))
  const rest = moves.filter((m) => !ids.has(m.id)).map((m) => m.id)
  if (rest.length) {
    const { error } = await db.from('deal_moves').update(seen).in('id', rest)
    if (error) throw new Error(`deal_moves: ${error.message}`)
  }

  const until = Date.now() + START_WITHIN_MS
  let started = 0
  for (const { id, account_id, deal_id, to_phase, deal } of starting.values()) {
    // Those left are still waiting: the next run takes them.
    if (Date.now() > until) break
    const context = {
      deal_id,
      phase: to_phase!,
      vars: { deal: deal!.title, stage: deal!.stage?.name ?? '', company: deal!.contact?.company ?? '' },
    }
    try {
      const over = await runOver(db, account_id, deal!.contact_id, context)
      // Taken right before it starts: two runs at once never start it twice,
      // and one that is cut short leaves the rest for the next.
      const mine = await db.from('deal_moves').update(seen).eq('id', id).is('acted_at', null).select('id')
      if (mine.error) throw new Error(`deal_moves: ${mine.error.message}`)
      if (over || !mine.data.length) continue
      await runAutomationsForTrigger({ accountId: account_id, triggerType: 'stage_reached', contactId: deal!.contact_id, context })
      started++
    } catch (err) {
      // One that can't be read is tried again, and doesn't keep the others from starting.
      console.error('[stage moves]', deal_id, err instanceof Error ? err.message : err)
    }
  }
  return started
}
