import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { applyRun, type ApplyFailure } from '@/lib/ai/setup/apply'
import { loadRun, toRunView } from '@/lib/ai/setup/runs'
import { SETUP_LIMITS } from '@/lib/ai/setup/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

// Inserting and indexing a handful of documents (with embeddings when
// the account has that key).
export const maxDuration = 60

const FAILURE: Record<ApplyFailure, { status: number; message: () => string }> = {
  nothing_to_apply: { status: 400, message: () => t('ai.setup.nothingToApply') },
  script_invalid: {
    status: 400,
    message: () => t('ai.setup.scriptInvalid', { max: SETUP_LIMITS.scriptMaxChars }),
  },
  not_configured: { status: 400, message: () => t('ai.setup.needsKey') },
  docs_failed: { status: 500, message: () => t('ai.setup.docsFailed') },
  apply_failed: { status: 500, message: () => t('ai.setup.applyFailed') },
}

/**
 * POST /api/ai/setup/[id]/apply  (admin+)
 * { script?, applyScript, applyDocs, applyStages }
 *
 * Put a reviewed proposal to work: replace the agent's script with the
 * (possibly edited) one and/or add the proposed documents to the
 * knowledge base. Never turns the agent on.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-setup:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const run = await loadRun(supabase, accountId, id)
    if (!run) return NextResponse.json({ error: t('ai.setup.notFound') }, { status: 404 })
    if (run.status !== 'ready' || !run.profile || !run.script) {
      return NextResponse.json({ error: t('ai.setup.notReady') }, { status: 409 })
    }

    const body = await request.json().catch(() => null)
    const outcome = await applyRun({
      db: supabase,
      accountId,
      userId,
      run,
      script: typeof body?.script === 'string' ? body.script : null,
      applyScript: body?.applyScript === true,
      applyDocs: body?.applyDocs === true,
      applyStages: body?.applyStages === true,
    })
    if (!outcome.ok) {
      const failure = FAILURE[outcome.reason]
      return NextResponse.json(
        { error: failure.message(), code: outcome.reason },
        { status: failure.status },
      )
    }
    return NextResponse.json({
      run: toRunView(outcome.run),
      ...(outcome.docsIndexed ? {} : { warning: t('ai.setup.docsNotIndexed') }),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
