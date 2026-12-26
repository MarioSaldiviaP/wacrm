// ============================================================
// The pipeline a setup proposal brings: the steps a sale takes in THIS
// business, with its own words.
//
// The first three belong to the agent, in this order whatever they are
// called: someone wrote, they gave their details, they are ready for
// the team. The rest are the team's, and the agent never moves a deal
// into them.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { getT } from '@/lib/i18n/translate'
import type { AgentStageIds } from '../agent/profile'
import { salesProfileOf } from './qualification'
import type { BusinessProfile } from './types'

const t = getT('AgentEngine')

export const STAGE_LIMITS = { min: 4, max: 6, chars: 40 } as const

const COLORS = ['#64748b', '#f59e0b', '#16a34a', '#0ea5e9', '#8b5cf6', '#14b8a6']

/** What it proposes for whoever left. Lost and parked deals get their own columns when the pipeline is created. */
const ASIDE = /fr[ií]o|descartad|perdid|reactiv|no calific|\bcold\b|\blost\b|discard|unqualified/i

/** 4 to 6 distinct names, or none: three leave the team without a stage of its own. */
export function cleanStages(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const name = item.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, STAGE_LIMITS.chars).trim()
    if (!name || ASIDE.test(name)) continue
    if (out.some((s) => s.toLowerCase() === name.toLowerCase())) continue
    out.push(name)
    if (out.length >= STAGE_LIMITS.max) break
  }
  return out.length >= STAGE_LIMITS.min ? out : []
}

/** The stages this proposal can put to work. Without its own signals the
 *  agent has nothing to tie them to, so there are none. */
export const stagesOf = (profile: BusinessProfile | null): string[] =>
  salesProfileOf(profile) ? cleanStages(profile?.stages) : []

export async function createPipeline(
  db: SupabaseClient,
  owner: { accountId: string; userId: string },
  name: string,
  stages: string[],
): Promise<{ id: string; stageIds: AgentStageIds } | null> {
  const { data: pipeline, error } = await db
    .from('pipelines')
    .insert({ account_id: owner.accountId, user_id: owner.userId, name: name || t('pipelineName') })
    .select('id')
    .single()
  if (error || !pipeline) {
    console.error('[ai/setup] create pipeline error:', error)
    return null
  }
  const id = pipeline.id as string
  const rows = [
    // The first two are what they are by definition. What the rest mean, their name says.
    ...stages.map((stage, i) => ({ name: stage, color: COLORS[i], phase: (['talking', 'qualified'] as const)[i] ?? null })),
    { name: t('stageReactivate'), color: '#94a3b8', phase: 'paused' },
    { name: t('stageDiscarded'), color: '#ef4444', phase: 'lost' },
  ].map((row, position) => ({ pipeline_id: id, position, ...row }))
  const { data: created, error: stageErr } = await db
    .from('pipeline_stages')
    .insert(rows)
    .select('id, position')
  const at = (position: number) =>
    ((created ?? []) as { id: string; position: number }[]).find((s) => s.position === position)?.id
  const [nuevo, tibio, demo] = [at(0), at(1), at(2)]
  if (stageErr || !nuevo || !tibio || !demo) {
    console.error('[ai/setup] create stages error:', stageErr)
    await dropPipeline(db, owner.accountId, id)
    return null
  }
  return { id, stageIds: { nuevo, tibio, demo } }
}

/**
 * Remove a pipeline setup created, unless it already holds deals.
 * Deleting a pipeline takes its deals along, but a stage with deals
 * refuses to go: asking for the stages first lets the database decide.
 */
export async function dropPipeline(db: SupabaseClient, accountId: string, id: string): Promise<boolean> {
  const { error: held } = await db.from('pipeline_stages').delete().eq('pipeline_id', id)
  if (held) return false
  const { error } = await db.from('pipelines').delete().eq('account_id', accountId).eq('id', id)
  if (error) console.error('[ai/setup] delete pipeline error:', error)
  return !error
}
