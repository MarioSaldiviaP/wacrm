import { NextResponse } from 'next/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { ensureDemoTag, findDemoTagIds } from '@/lib/contacts/demo-chat';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

// The demo tag is the app's own, so an agent — who may not create tags
// of their own — can still file a chat as a demo. Used for that insert
// alone, and always with the caller's account id.
function supabaseAdmin() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

/**
 * File a contact as a demo chat, or take it back out.
 *
 * `{ "demo": true }`  — tags the contact with the account's demo tag and
 *   removes its open deals, so it leaves the pipeline. From then on it
 *   gets no sequence and no broadcast, and the agent answers it without
 *   opening deals. The conversation itself is untouched.
 * `{ "demo": false }` — takes the tag off. Deals are not brought back;
 *   the agent files a new one when the contact qualifies again.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent');
    const { id: contactId } = await params;
    const body = (await request.json().catch(() => null)) as { demo?: unknown } | null;
    if (!isUuid(contactId) || typeof body?.demo !== 'boolean') {
      return NextResponse.json({ error: t('contacts.demoInvalid') }, { status: 400 });
    }

    const { data: contact, error: contactErr } = await ctx.supabase
      .from('contacts')
      .select('id')
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (contactErr) {
      return NextResponse.json({ error: t('contacts.demoFailed') }, { status: 500 });
    }
    if (!contact) {
      return NextResponse.json({ error: t('contacts.demoNotFound') }, { status: 404 });
    }

    if (!body.demo) {
      const tagIds = await findDemoTagIds(ctx.supabase, ctx.accountId);
      if (tagIds.length > 0) {
        const { error } = await ctx.supabase
          .from('contact_tags')
          .delete()
          .eq('contact_id', contactId)
          .in('tag_id', tagIds);
        if (error) {
          return NextResponse.json({ error: t('contacts.demoFailed') }, { status: 500 });
        }
      }
      return NextResponse.json({ ok: true, demo: false, removed_deals: 0 });
    }

    let tagId = (await findDemoTagIds(ctx.supabase, ctx.accountId))[0];
    if (!tagId) {
      tagId = await ensureDemoTag(supabaseAdmin(), {
        accountId: ctx.accountId,
        userId: ctx.userId,
        locale: process.env.NEXT_PUBLIC_APP_LOCALE,
      });
    }

    const { error: tagErr } = await ctx.supabase
      .from('contact_tags')
      .insert({ contact_id: contactId, tag_id: tagId });
    // Already filed as a demo: carry on and make sure it has no deals.
    if (tagErr && tagErr.code !== '23505') {
      return NextResponse.json({ error: t('contacts.demoFailed') }, { status: 500 });
    }

    const { data: removed, error: dealErr } = await ctx.supabase
      .from('deals')
      .delete()
      .eq('account_id', ctx.accountId)
      .eq('contact_id', contactId)
      .eq('status', 'open')
      .select('id');
    if (dealErr) {
      return NextResponse.json(
        { error: t('contacts.demoDealsFailed'), demo: true },
        { status: 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      demo: true,
      tag_id: tagId,
      removed_deals: (removed ?? []).length,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
