// ============================================================
// POST /api/demo/activate — public. Signs a demo user in with their PIN.
// The first correct PIN starts the clock; later ones just sign in.
// ============================================================

import { NextResponse } from 'next/server';

import {
  demoEmail,
  demoStatus,
  isDemoPin,
  isDemoSlug,
  type DemoMeta,
} from '@/lib/auth/demo-access';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { getT } from '@/lib/i18n/translate';
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';

const t = getT('Api');

export async function POST(request: Request) {
  // The 128-bit slug is the real secret; this only slows guessing a PIN
  // for someone who already holds the link.
  const limit = checkRateLimit(`demo:pin:${getClientIp(request)}`, {
    limit: 10,
    windowMs: 60_000,
  });
  if (!limit.success) return rateLimitResponse(limit);

  const body = (await request.json().catch(() => null)) as
    | { slug?: unknown; pin?: unknown }
    | null;
  const wrongPin = () =>
    NextResponse.json({ error: t('demoAccess.wrongPin') }, { status: 401 });
  if (!isDemoSlug(body?.slug) || !isDemoPin(body?.pin)) return wrongPin();

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: demoEmail(body.slug),
    password: body.pin,
  });
  if (error || !data.user) return wrongPin();

  const status = demoStatus(data.user);
  if (status === 'active') return NextResponse.json({ ok: true });

  if (status === 'pending') {
    const { days = 1 } = data.user.app_metadata.demo as DemoMeta;
    const expires_at = new Date(Date.now() + days * 86_400_000).toISOString();
    const { error: startError } = await supabaseAdmin().auth.admin.updateUserById(
      data.user.id,
      { app_metadata: { demo: { days, expires_at } } },
    );
    if (!startError) return NextResponse.json({ ok: true });
    console.error('[POST /api/demo/activate] could not start the clock:', startError);
    await supabase.auth.signOut();
    return NextResponse.json({ error: t('demoAccess.failed') }, { status: 500 });
  }

  await supabase.auth.signOut();
  return NextResponse.json({ error: t('demoAccess.expired') }, { status: 410 });
}
