import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { AGENT_TOOL_NAMES, isAgentToolName } from '@/lib/ai/agent/tools'
import { normalizeSalesProfile } from '@/lib/ai/agent/profile'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const COUNT_WINDOW_DAYS = 30

interface ActionRow {
  id: string
  tool: string
  detail: string | null
  created_at: string
  conversation_id: string | null
  contact_id: string | null
  contact: { name: string | null; phone: string | null; company: string | null } | null
}

/**
 * GET /api/ai/agent/actions?tool=solicitar_demo&limit=50  (agent+)
 *
 * What the sales agent did, newest first — the team's to-do list: demos
 * to confirm, questions to answer, people who asked for a human. Also
 * returns a per-tool count over the last 30 days for the filter chips.
 *
 * Read through the RLS-scoped client: `ai_agent_actions` is readable by
 * any member of the account and by nobody else.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')

    const url = new URL(request.url)
    const toolParam = url.searchParams.get('tool')
    const tool = isAgentToolName(toolParam) ? toolParam : null
    const rawLimit = Number(url.searchParams.get('limit'))
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(MAX_LIMIT, Math.floor(rawLimit))
        : DEFAULT_LIMIT

    let query = supabase
      .from('ai_agent_actions')
      .select(
        'id, tool, detail, created_at, conversation_id, contact_id, contact:contacts(name, phone, company)',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (tool) query = query.eq('tool', tool)

    const { data, error } = await query
    if (error) {
      console.error('[ai/agent/actions GET] fetch error:', error)
      return NextResponse.json(
        { error: t('ai.loadAgentActionsFailed') },
        { status: 500 },
      )
    }

    // One head-count per tool. Six tiny indexed queries beat pulling a
    // month of rows just to tally them.
    const since = new Date(
      Date.now() - COUNT_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString()
    const counts: Record<string, number> = {}
    await Promise.all(
      AGENT_TOOL_NAMES.map(async (name) => {
        const { count } = await supabase
          .from('ai_agent_actions')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', accountId)
          .eq('tool', name)
          .gte('created_at', since)
        counts[name] = count ?? 0
      }),
    )

    // What this account's agent calls its next step, so the list says
    // "evaluation requested" instead of "demo requested" where there
    // are no demos. Any member can read the config row; a failure here
    // only costs the wording.
    const { data: config } = await supabase
      .from('ai_configs')
      .select('agent_profile')
      .eq('account_id', accountId)
      .maybeSingle()
    const stepLabel =
      normalizeSalesProfile((config as { agent_profile?: unknown } | null)?.agent_profile)
        ?.stepLabel ?? null

    return NextResponse.json({
      actions: (data ?? []) as unknown as ActionRow[],
      counts,
      window_days: COUNT_WINDOW_DAYS,
      step_label: stepLabel,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
