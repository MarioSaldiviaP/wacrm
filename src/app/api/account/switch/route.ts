// ============================================================
// /api/account/switch
//
//   POST { account_id } — make another of the caller's own accounts
//        the active one. Everything the app reads afterwards (RLS,
//        every API route) follows the profile row this updates, so the
//        client reloads once it returns.
//
// The rules live in the `switch_account` RPC (migration 073): only
// between accounts the caller owns.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();

    const limit = checkRateLimit(
      `account:switch:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | { account_id?: unknown }
      | null;
    const accountId = body?.account_id;
    if (typeof accountId !== "string" || !UUID.test(accountId)) {
      return NextResponse.json(
        { error: t("account.multi.accountIdInvalid") },
        { status: 400 },
      );
    }

    if (accountId === ctx.accountId) {
      return NextResponse.json({ ok: true, account_id: accountId });
    }

    const { error } = await ctx.supabase.rpc("switch_account", {
      p_account_id: accountId,
    });
    if (error) {
      if (error.code === "42501") {
        return NextResponse.json(
          { error: t("account.multi.notOwner") },
          { status: 403 },
        );
      }
      if (error.code === "22023") {
        return NextResponse.json(
          { error: t("account.multi.leaveFirst") },
          { status: 400 },
        );
      }
      console.error("[POST /api/account/switch] RPC error:", error);
      return NextResponse.json(
        { error: t("account.multi.switchFailed") },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true, account_id: accountId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
