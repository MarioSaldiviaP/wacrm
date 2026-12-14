// ============================================================
// /api/account/mine
//
//   GET — every account the caller can act in: the ones they own and
//         the one they're active in, with the handful of counts the
//         account switcher shows. Any member.
//
// RLS only exposes the ACTIVE account, so the list comes from the
// `list_my_accounts` RPC (migration 073), which scopes itself to the
// caller.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export interface MyAccountRow {
  id: string;
  name: string;
  role: string;
  is_active: boolean;
  is_owner: boolean;
  whatsapp_connected: boolean;
  unread_notifications: number;
  open_conversations: number;
  waiting_conversations: number;
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const { data, error } = await ctx.supabase.rpc("list_my_accounts");
    if (error) {
      console.error("[GET /api/account/mine] RPC error:", error);
      return NextResponse.json(
        { error: t("account.multi.listFailed") },
        { status: 500 },
      );
    }
    const accounts: MyAccountRow[] = ((data ?? []) as Record<string, unknown>[]).map(
      (r) => ({
        id: String(r.id),
        name: String(r.name ?? ""),
        role: String(r.role ?? ""),
        is_active: r.is_active === true,
        is_owner: r.is_owner === true,
        whatsapp_connected: r.whatsapp_connected === true,
        // bigint arrives as a number or a string depending on the driver.
        unread_notifications: Number(r.unread_notifications ?? 0) || 0,
        open_conversations: Number(r.open_conversations ?? 0) || 0,
        waiting_conversations: Number(r.waiting_conversations ?? 0) || 0,
      }),
    );
    return NextResponse.json({ accounts });
  } catch (err) {
    return toErrorResponse(err);
  }
}
