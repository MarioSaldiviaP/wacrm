import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadRun } from '@/lib/ai/setup/runs'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

type Params = { params: Promise<{ id: string }> }

/**
 * DELETE /api/ai/setup/[id]  (admin+)
 *
 * Discard a proposal. A run that is in use must be undone first —
 * deleting it would throw away the script it replaced.
 */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params
    const run = await loadRun(supabase, accountId, id)
    if (!run) return NextResponse.json({ error: t('ai.setup.notFound') }, { status: 404 })
    if (run.status === 'applied') {
      return NextResponse.json({ error: t('ai.setup.appliedCannotDelete') }, { status: 409 })
    }
    const { error } = await supabase
      .from('ai_setup_runs')
      .delete()
      .eq('account_id', accountId)
      .eq('id', run.id)
    if (error) {
      console.error('[ai/setup DELETE] error:', error)
      return NextResponse.json({ error: t('ai.setup.deleteFailed') }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
