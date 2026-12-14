// ============================================================
// /api/account/create
//
//   POST { name, switch? } — create another business account owned by
//        the caller, and optionally make it the active one. Owner only.
//
// A fresh account is empty: no WhatsApp number, no AI agent, no
// contacts. The client sends the owner to set it up.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

const MAX_NAME_LEN = 80;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("owner");

    const limit = checkRateLimit(
      `account:create:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | { name?: unknown; switch?: unknown }
      | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (name.length === 0 || name.length > MAX_NAME_LEN) {
      return NextResponse.json(
        { error: t("account.multi.nameInvalid", { max: MAX_NAME_LEN }) },
        { status: 400 },
      );
    }

    const { data, error } = await ctx.supabase.rpc("create_business_account", {
      p_name: name,
    });
    if (error || typeof data !== "string") {
      if (error?.code === "22023") {
        return NextResponse.json(
          { error: t("account.multi.nameInvalid", { max: MAX_NAME_LEN }) },
          { status: 400 },
        );
      }
      if (error?.code === "42501") {
        return NextResponse.json(
          { error: t("account.multi.ownerOnly") },
          { status: 403 },
        );
      }
      if (error?.code === "54000") {
        return NextResponse.json(
          { error: t("account.multi.limitReached") },
          { status: 400 },
        );
      }
      console.error("[POST /api/account/create] RPC error:", error);
      return NextResponse.json(
        { error: t("account.multi.createFailed") },
        { status: 500 },
      );
    }

    let switched = false;
    if (body?.switch === true) {
      const { error: switchErr } = await ctx.supabase.rpc("switch_account", {
        p_account_id: data,
      });
      // The account exists either way; the client can still switch by
      // hand from the list.
      if (switchErr) {
        console.error("[POST /api/account/create] switch after create failed:", switchErr);
      } else {
        switched = true;
      }
    }

    return NextResponse.json({ ok: true, account_id: data, switched });
  } catch (err) {
    return toErrorResponse(err);
  }
}
