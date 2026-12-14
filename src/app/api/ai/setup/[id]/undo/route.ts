import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { undoRun } from '@/lib/ai/setup/apply'
import { loadRun, toRunView } from '@/lib/ai/setup/runs'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

/**
 * POST /api/ai/setup/[id]/undo  (admin+)
 *
 * Take an applied setup back out: the agent gets the script it had
 * before, and the documents setup added are removed. The proposal
 * itself is kept and can be applied again.
 */
export async function POST(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-setup:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const run = await loadRun(supabase, accountId, id)
    if (!run) return NextResponse.json({ error: t('ai.setup.notFound') }, { status: 404 })
    if (run.status !== 'applied') {
      return NextResponse.json({ error: t('ai.setup.notApplied') }, { status: 409 })
    }

    const outcome = await undoRun(supabase, accountId, run)
    if (!outcome.ok) {
      return NextResponse.json({ error: t('ai.setup.undoFailed') }, { status: 500 })
    }
    return NextResponse.json({ run: toRunView(outcome.run) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
