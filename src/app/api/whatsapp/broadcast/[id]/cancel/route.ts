// ============================================================
// POST /api/whatsapp/broadcast/[id]/cancel   (wsp-1.9.0)
//
// Cancels a scheduled broadcast before the cron starts it: the row goes
// back to 'draft' and its pending recipient rows are removed. 409 when
// it is no longer scheduled (already started, or cancelled twice).
// ============================================================

import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { cancelScheduledBroadcast } from '@/lib/whatsapp/broadcast-schedule';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Same gate as sending: changing a campaign is a write.
    const { accountId } = await requireRole('agent');
    const { id } = await params;

    // Service role for the recipient delete; the conditional UPDATE is
    // scoped to the caller's account, so nothing outside it is touched.
    const cancelled = await cancelScheduledBroadcast(supabaseAdmin(), accountId, id);
    if (!cancelled) {
      return NextResponse.json(
        { error: t('broadcast.notScheduled') },
        { status: 409 }
      );
    }
    return NextResponse.json({ success: true, broadcast_id: id });
  } catch (error) {
    console.error('Error in broadcast cancel POST:', error);
    return toErrorResponse(error);
  }
}
