// ============================================================
// Putting a reviewed proposal to work, and taking it back.
//
// The rule that keeps "undo" honest: an account has at most one
// applied run, and that run holds the baseline — the script and the
// qualification the agent had before any setup touched them — plus the
// ids of every document setup created. Applying a newer run takes
// those over instead of stacking a second layer on top.
//
// The script and the qualification are one piece: the script asks the
// questions, the qualification scores the answers. They are applied
// together and undone together.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { loadEmbeddingsKey } from '../config'
import { ingestDocument } from '../knowledge'
import { profileToDocs } from './docs'
import { salesProfileOf } from './qualification'
import { SETUP_RUN_COLUMNS, type SetupRunRow } from './runs'
import { createPipeline, dropPipeline, stagesOf } from './stages'
import { SETUP_LIMITS } from './types'

export type ApplyFailure =
  | 'nothing_to_apply'
  | 'script_invalid'
  | 'not_configured'
  | 'docs_failed'
  | 'apply_failed'

export interface ApplyInput {
  db: SupabaseClient
  accountId: string
  userId: string
  run: SetupRunRow
  /** The script as the owner left it in the review box. */
  script: string | null
  applyScript: boolean
  applyDocs: boolean
  /** Create the proposed pipeline. Goes with the script: what ties its
   *  stages to the agent is part of the qualification. */
  applyStages?: boolean
}

export type ApplyOutcome =
  | { ok: true; run: SetupRunRow; docsIndexed: boolean }
  | { ok: false; reason: ApplyFailure }

async function deleteDocs(db: SupabaseClient, accountId: string, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true
  const { error } = await db
    .from('ai_knowledge_documents')
    .delete()
    .eq('account_id', accountId)
    .in('id', ids)
  if (error) console.error('[ai/setup] delete docs error:', error)
  return !error
}

/** The run currently in use on the account, other than `exceptId`. */
async function loadAppliedRun(
  db: SupabaseClient,
  accountId: string,
  exceptId: string,
): Promise<SetupRunRow | null> {
  const { data, error } = await db
    .from('ai_setup_runs')
    .select(SETUP_RUN_COLUMNS)
    .eq('account_id', accountId)
    .eq('status', 'applied')
    .neq('id', exceptId)
    .order('applied_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data as SetupRunRow | null) ?? null
}

export async function applyRun(input: ApplyInput): Promise<ApplyOutcome> {
  const { db, accountId, userId, run, applyScript, applyDocs } = input
  const drafts = applyDocs && run.profile ? profileToDocs(run.profile) : []
  if (!applyScript && drafts.length === 0) return { ok: false, reason: 'nothing_to_apply' }

  const script = (input.script ?? run.script ?? '').trim()
  if (applyScript && (script.length === 0 || script.length > SETUP_LIMITS.scriptMaxChars)) {
    return { ok: false, reason: 'script_invalid' }
  }

  const { data: config, error: configErr } = await db
    .from('ai_configs')
    .select('id, system_prompt, agent_profile, agent_pipeline_id')
    .eq('account_id', accountId)
    .maybeSingle()
  if (configErr) throw configErr
  if (applyScript && !config) return { ok: false, reason: 'not_configured' }

  const prior = await loadAppliedRun(db, accountId, run.id)

  // 1. New documents first: nothing in use has changed yet, so a
  //    failure here leaves the account exactly as it was.
  const newDocIds: string[] = []
  let docsIndexed = true
  if (drafts.length > 0) {
    const { data: inserted, error: insErr } = await db
      .from('ai_knowledge_documents')
      .insert(
        drafts.map((d) => ({
          account_id: accountId,
          created_by: userId,
          title: d.title,
          content: d.content,
        })),
      )
      .select('id, content')
    if (insErr || !inserted) {
      console.error('[ai/setup] insert docs error:', insErr)
      return { ok: false, reason: 'docs_failed' }
    }
    const { key: embeddingsApiKey } = await loadEmbeddingsKey(db, accountId)
    for (const doc of inserted as { id: string; content: string }[]) {
      newDocIds.push(doc.id)
      try {
        const res = await ingestDocument(db, accountId, { embeddingsApiKey }, doc.id, doc.content)
        if (res.keywordOnly) docsIndexed = false
      } catch (err) {
        // Saved but not searchable yet; "Reindex" in the knowledge
        // card retries. Not a reason to abandon the apply.
        console.error('[ai/setup] ingest error:', err)
        docsIndexed = false
      }
    }
  }

  // Nor does a new pipeline change anything until the agent uses it.
  const stages = applyScript && input.applyStages ? stagesOf(run.profile) : []
  const pipeline = stages.length
    ? await createPipeline(db, { accountId, userId }, run.profile?.name ?? '', stages)
    : null
  const discardNew = async () => {
    await deleteDocs(db, accountId, newDocIds)
    if (pipeline) await dropPipeline(db, accountId, pipeline.id)
  }
  if (stages.length && !pipeline) {
    await discardNew()
    return { ok: false, reason: 'apply_failed' }
  }
  // The pipeline somebody chose, as opposed to one an earlier run made.
  const ownPipeline =
    prior?.applied_pipeline_id && config?.agent_pipeline_id === prior.applied_pipeline_id
      ? (prior.previous_pipeline_id ?? null)
      : (config?.agent_pipeline_id ?? null)

  // 2. Record the baseline on the run BEFORE the script changes, so
  //    the old script and qualification are never held only in memory.
  const scriptOwned = applyScript || (prior?.applied_script ?? false)
  const baseline = prior?.applied_script
    ? prior.previous_script
    : applyScript
      ? (config?.system_prompt ?? null)
      : null
  const baselineProfile = prior?.applied_script
    ? (prior.previous_agent_profile ?? null)
    : applyScript
      ? (config?.agent_profile ?? null)
      : null
  const { error: stageErr } = await db
    .from('ai_setup_runs')
    .update({
      previous_script: baseline,
      previous_agent_profile: baselineProfile,
      previous_pipeline_id: applyScript
        ? (pipeline ? ownPipeline : null)
        : (prior?.previous_pipeline_id ?? null),
      script: script || run.script,
    })
    .eq('account_id', accountId)
    .eq('id', run.id)
  if (stageErr) {
    console.error('[ai/setup] stage error:', stageErr)
    await discardNew()
    return { ok: false, reason: 'apply_failed' }
  }

  // 3. The script, and with it how the agent qualifies. A proposal
  //    without usable signals puts the built-in qualification back
  //    rather than leave another script's signals behind.
  if (applyScript && config) {
    const { error: scriptErr } = await db
      .from('ai_configs')
      .update({
        system_prompt: script,
        agent_profile: pipeline
          ? { ...salesProfileOf(run.profile), stageIds: pipeline.stageIds }
          : salesProfileOf(run.profile),
        agent_pipeline_id: pipeline?.id ?? ownPipeline,
      })
      .eq('account_id', accountId)
    if (scriptErr) {
      console.error('[ai/setup] script update error:', scriptErr)
      await discardNew()
      return { ok: false, reason: 'apply_failed' }
    }
  }

  // 4. Take over from the run that was in use.
  const priorDocIds = prior?.applied_doc_ids ?? []
  const docIds = drafts.length > 0 ? newDocIds : priorDocIds
  if (drafts.length > 0) await deleteDocs(db, accountId, priorDocIds)
  if (prior) {
    const { error: priorErr } = await db
      .from('ai_setup_runs')
      .update({
        status: 'ready',
        applied_script: false,
        previous_script: null,
        previous_agent_profile: null,
        applied_pipeline_id: null,
        previous_pipeline_id: null,
        applied_doc_ids: [],
        applied_at: null,
        applied_by: null,
      })
      .eq('account_id', accountId)
      .eq('id', prior.id)
    if (priorErr) console.error('[ai/setup] release prior run error:', priorErr)
    if (applyScript && prior.applied_pipeline_id) {
      await dropPipeline(db, accountId, prior.applied_pipeline_id)
    }
  }

  // 5. Mark this run as the one in use.
  const { data: updated, error: markErr } = await db
    .from('ai_setup_runs')
    .update({
      status: 'applied',
      applied_script: scriptOwned,
      applied_pipeline_id: applyScript ? (pipeline?.id ?? null) : (prior?.applied_pipeline_id ?? null),
      applied_doc_ids: docIds,
      applied_at: new Date().toISOString(),
      applied_by: userId,
    })
    .eq('account_id', accountId)
    .eq('id', run.id)
    .select(SETUP_RUN_COLUMNS)
    .single()
  if (markErr || !updated) {
    // The script and documents are in place and the baseline is saved
    // on the run; only the label is missing. Say so rather than
    // pretend nothing happened.
    console.error('[ai/setup] mark applied error:', markErr)
    return { ok: false, reason: 'apply_failed' }
  }
  return { ok: true, run: updated as SetupRunRow, docsIndexed }
}

export type UndoOutcome = { ok: true; run: SetupRunRow } | { ok: false }

/**
 * Take an applied run back out: the agent gets the script and the
 * qualification it had before setup (or none), and the documents setup
 * created are removed.
 */
export async function undoRun(
  db: SupabaseClient,
  accountId: string,
  run: SetupRunRow,
): Promise<UndoOutcome> {
  if (run.applied_script) {
    const { error } = await db
      .from('ai_configs')
      .update({
        system_prompt: run.previous_script,
        agent_profile: run.previous_agent_profile ?? null,
      })
      .eq('account_id', accountId)
    if (error) {
      console.error('[ai/setup] restore script error:', error)
      return { ok: false }
    }
  }
  if (run.applied_pipeline_id) {
    // Only if the agent still uses it: a pipeline chosen by hand since
    // then stays chosen.
    const { error } = await db
      .from('ai_configs')
      .update({ agent_pipeline_id: run.previous_pipeline_id ?? null })
      .eq('account_id', accountId)
      .eq('agent_pipeline_id', run.applied_pipeline_id)
    if (error) {
      console.error('[ai/setup] restore pipeline error:', error)
      return { ok: false }
    }
    await dropPipeline(db, accountId, run.applied_pipeline_id)
  }
  await deleteDocs(db, accountId, run.applied_doc_ids ?? [])

  const { data, error } = await db
    .from('ai_setup_runs')
    .update({
      status: 'ready',
      applied_script: false,
      previous_script: null,
      previous_agent_profile: null,
      applied_pipeline_id: null,
      previous_pipeline_id: null,
      applied_doc_ids: [],
      applied_at: null,
      applied_by: null,
    })
    .eq('account_id', accountId)
    .eq('id', run.id)
    .select(SETUP_RUN_COLUMNS)
    .single()
  if (error || !data) {
    console.error('[ai/setup] undo update error:', error)
    return { ok: false }
  }
  return { ok: true, run: data as SetupRunRow }
}
