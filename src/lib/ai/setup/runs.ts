// ============================================================
// Reading and shaping `ai_setup_runs` rows for the setup routes.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAiConfig } from '../config'
import { AiError, type AiConfig } from '../types'
import type { ScanPage } from './crawl'
import type { PageContacts } from './html'
import { profileToDocs } from './docs'
import { salesProfileOf } from './qualification'
import { stagesOf } from './stages'
import type {
  BusinessProfile,
  SetupRunStatus,
  SetupRunView,
  SetupUsage,
} from './types'

export interface SetupRunRow {
  id: string
  account_id: string
  source_url: string | null
  extra_text: string
  status: SetupRunStatus
  site_title: string
  pages: ScanPage[] | null
  contacts: Partial<PageContacts> | null
  corpus: string
  profile: BusinessProfile | null
  script: string | null
  applied_script: boolean
  previous_script: string | null
  /** `ai_configs.agent_profile` as it was before setup replaced it. */
  previous_agent_profile: unknown
  /** The pipeline this run created, and the one the agent used before. */
  applied_pipeline_id: string | null
  previous_pipeline_id: string | null
  applied_doc_ids: string[] | null
  applied_at: string | null
  usage: SetupUsage | null
  created_at: string
}

export const SETUP_RUN_COLUMNS =
  'id, account_id, source_url, extra_text, status, site_title, pages, contacts, corpus, profile, script, applied_script, previous_script, previous_agent_profile, applied_pipeline_id, previous_pipeline_id, applied_doc_ids, applied_at, usage, created_at'

/** What the settings screen gets: everything but the raw corpus. */
export function toRunView(row: SetupRunRow): SetupRunView {
  return {
    id: row.id,
    status: row.status,
    sourceUrl: row.source_url,
    hasExtraText: row.extra_text.trim().length > 0,
    siteTitle: row.site_title,
    pages: Array.isArray(row.pages) ? row.pages : [],
    corpusChars: row.corpus.length,
    profile: row.profile,
    script: row.script,
    docs: row.profile ? profileToDocs(row.profile) : [],
    qualification: salesProfileOf(row.profile),
    stages: stagesOf(row.profile),
    appliedScript: row.applied_script,
    appliedPipeline: Boolean(row.applied_pipeline_id),
    appliedDocs: row.applied_doc_ids?.length ?? 0,
    appliedAt: row.applied_at,
    createdAt: row.created_at,
  }
}

export function contactsOf(row: SetupRunRow): PageContacts {
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  return {
    phones: list(row.contacts?.phones),
    emails: list(row.contacts?.emails),
    whatsapp: list(row.contacts?.whatsapp),
    socials: list(row.contacts?.socials),
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One run of this account, or null. A malformed id is just "not found". */
export async function loadRun(
  db: SupabaseClient,
  accountId: string,
  id: string,
): Promise<SetupRunRow | null> {
  if (!UUID.test(id)) return null
  const { data, error } = await db
    .from('ai_setup_runs')
    .select(SETUP_RUN_COLUMNS)
    .eq('account_id', accountId)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return (data as SetupRunRow | null) ?? null
}

export type SetupBlocker = 'not_configured' | 'not_anthropic' | 'key_unreadable'

/**
 * The account's AI setup, if the sweep can use it: a stored key on the
 * Anthropic provider. The master switch doesn't matter — setting the
 * agent up comes before turning it on.
 */
export async function loadSetupConfig(
  db: SupabaseClient,
  accountId: string,
): Promise<{ config: AiConfig; blocker: null } | { config: null; blocker: SetupBlocker }> {
  let config: AiConfig | null
  try {
    config = await loadAiConfig(db, accountId, { requireActive: false })
  } catch (err) {
    console.error('[ai/setup] loadAiConfig error:', err)
    return { config: null, blocker: 'key_unreadable' }
  }
  if (!config) return { config: null, blocker: 'not_configured' }
  if (config.provider !== 'anthropic') return { config: null, blocker: 'not_anthropic' }
  return { config, blocker: null }
}

/** Codes the routes turn into a friendly "try again" rather than a 502. */
export function isRetryableSetupError(err: unknown): err is AiError {
  return (
    err instanceof AiError &&
    ['setup_truncated', 'setup_bad_script', 'timeout', 'rate_limited', 'network_error'].includes(
      err.code,
    )
  )
}
