import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { AiError } from '@/lib/ai/types'
import { generateProfile } from '@/lib/ai/setup/profile'
import {
  contactsOf,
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

// One model call that reads up to ~45k characters and writes the
// profile; the call itself is capped at 100 seconds.
export const maxDuration = 120

/**
 * POST /api/ai/setup/[id]/profile  (admin+)
 *
 * Step 2: build the business profile from what step 1 read. Runs on the
 * account's own Anthropic key. Safe to repeat — it rewrites the profile
 * and clears a script written from the old one.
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

    let result: Awaited<ReturnType<typeof generateProfile>>
    try {
      result = await generateProfile({
        apiKey: config.apiKey,
        model: config.model,
        url: run.source_url,
        corpus: run.corpus,
        extraText: run.extra_text,
        detected: contactsOf(run),
      })
    } catch (err) {
      if (err instanceof AiError && err.code === 'setup_no_profile') {
        return NextResponse.json({ error: t('ai.setup.noProfile'), code: err.code }, { status: 422 })
      }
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
        profile: result.profile,
        script: null,
        status: 'profiled',
        usage: { ...(run.usage ?? {}), profile: result.usage, script: null },
      })
      .eq('account_id', accountId)
      .eq('id', run.id)
      .select(SETUP_RUN_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[ai/setup profile] update error:', error)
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
