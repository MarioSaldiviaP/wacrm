// ============================================================
// POST /api/account/demo-access — owner only.
// Creates a ready-made user inside the current account and returns its
// link path and PIN. The PIN is shown once; Supabase keeps only a hash.
// ============================================================

import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  DEMO_DAY_OPTIONS,
  demoEmail,
  newDemoPin,
  newDemoSlug,
} from '@/lib/auth/demo-access';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { getT } from '@/lib/i18n/translate';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

const t = getT('Api');
const MAX_NAME_LEN = 80;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('owner');
    const limit = checkRateLimit(`demo:create:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | { name?: unknown; days?: unknown }
      | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const days = DEMO_DAY_OPTIONS.find((d) => d === body?.days);
    if (!name || name.length > MAX_NAME_LEN || !days) {
      return NextResponse.json({ error: t('demoAccess.invalid') }, { status: 400 });
    }

    const admin = supabaseAdmin();

    // A six-digit PIN must never open an account with real customers.
    const { count, error: waError } = await admin
      .from('whatsapp_config')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', ctx.accountId);
    if (waError) throw waError;
    if (count) {
      return NextResponse.json({ error: t('demoAccess.realAccount') }, { status: 409 });
    }

    const slug = newDemoSlug();
    const pin = newDemoPin();
    const { data, error } = await admin.auth.admin.createUser({
      email: demoEmail(slug),
      password: pin,
      email_confirm: true,
      user_metadata: { full_name: name },
      app_metadata: { demo: { days } },
    });
    if (error) throw error;
    const userId = data.user.id;

    // The sign-up trigger gave the user an account of their own. Move
    // them into this one and drop the empty one, or undo everything.
    const { data: own } = await admin
      .from('profiles')
      .select('account_id')
      .eq('user_id', userId)
      .maybeSingle();
    const { data: moved, error: moveError } = await admin
      .from('profiles')
      .update({ account_id: ctx.accountId, account_role: 'agent' })
      .eq('user_id', userId)
      .select('user_id');
    if (moveError || !moved?.length) {
      await admin.auth.admin.deleteUser(userId);
      throw moveError ?? new Error('demo user has no profile');
    }
    if (own?.account_id) {
      await admin
        .from('accounts')
        .delete()
        .eq('id', own.account_id)
        .eq('owner_user_id', userId);
    }

    return NextResponse.json({ path: `/demo/${slug}`, pin, days }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
