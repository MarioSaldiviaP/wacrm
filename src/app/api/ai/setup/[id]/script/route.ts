import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { AiError } from '@/lib/ai/types'
import { generateScript } from '@/lib/ai/setup/script'
import {
  isRetryableSetupError,
  loadRun,
  loadSetupConfig,
  SETUP_RUN_COLUMNS,
  toRunView,
  type SetupRunRow,
} from '@/lib/ai/setup/runs'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

export const maxDuration = 120

/**
 * POST /api/ai/setup/[id]/script  (admin+)
 *
 * Step 3: write the agent's script from the profile. The model sees the
 * profile only, never the raw pages. Safe to repeat.
 */
export async function POST(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-setup:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const run = await loadRun(supabase, accountId, id)
    if (!run) return NextResponse.json({ error: t('ai.setup.notFound') }, { status: 404 })
    if (run.status === 'applied') {
      return NextResponse.json({ error: t('ai.setup.notReady') }, { status: 409 })
    }
    if (!run.profile) {
      return NextResponse.json({ error: t('ai.setup.profileFirst') }, { status: 409 })
    }

    const { config, blocker } = await loadSetupConfig(supabase, accountId)
    if (!config) {
      return NextResponse.json(
        {
          error:
            blocker === 'not_anthropic'
              ? t('ai.setup.needsAnthropic')
              : blocker === 'key_unreadable'
                ? t('ai.storedKeyUndecryptable')
                : t('ai.setup.needsKey'),
          code: blocker,
        },
        { status: 400 },
      )
    }

    let result: Awaited<ReturnType<typeof generateScript>>
    try {
      result = await generateScript({
        apiKey: config.apiKey,
        model: config.model,
        profile: run.profile,
      })
    } catch (err) {
      if (isRetryableSetupError(err)) {
        return NextResponse.json(
          { error: t('ai.setup.retry'), code: err.code, retry: true },
          { status: 503 },
        )
      }
      throw err
    }

    const { data, error } = await supabase
      .from('ai_setup_runs')
      .update({
        script: result.script,
        status: 'ready',
        usage: { ...(run.usage ?? {}), script: result.usage },
      })
      .eq('account_id', accountId)
      .eq('id', run.id)
      .select(SETUP_RUN_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[ai/setup script] update error:', error)
      return NextResponse.json({ error: t('ai.setup.saveFailed') }, { status: 500 })
    }
    return NextResponse.json({ run: toRunView(data as SetupRunRow) })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
