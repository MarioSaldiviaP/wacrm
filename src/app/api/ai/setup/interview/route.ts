import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { AiError } from '@/lib/ai/types'
import { nextTurn, parseMessages } from '@/lib/ai/setup/interview'
import { isRetryableSetupError, loadSetupConfig } from '@/lib/ai/setup/runs'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export const maxDuration = 60

/**
 * POST /api/ai/setup/interview  (admin+)   { messages }
 *
 * Sophie's next message and what she understood so far. Keeps nothing:
 * the browser holds the conversation and hands it to POST /api/ai/setup
 * as notes when it is done. Runs on the account's own Anthropic key.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-setup:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const messages = parseMessages(body?.messages)
    if (!messages) {
      return NextResponse.json({ error: t('ai.setup.interviewInvalid') }, { status: 400 })
    }

    const { config, blocker } = await loadSetupConfig(supabase, accountId)
    if (!config) {
      const error =
        blocker === 'not_anthropic'
          ? t('ai.setup.needsAnthropic')
          : blocker === 'key_unreadable'
            ? t('ai.storedKeyUndecryptable')
            : t('ai.setup.needsKey')
      return NextResponse.json({ error, code: blocker }, { status: 400 })
    }

    return NextResponse.json(await nextTurn({ apiKey: config.apiKey, model: config.model, messages }))
  } catch (err) {
    if (isRetryableSetupError(err)) {
      return NextResponse.json({ error: t('ai.setup.retry'), code: err.code, retry: true }, { status: 503 })
    }
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
