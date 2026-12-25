"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BrandSwitch } from "@/components/brand/brand-switch";
import { DemoItems } from "@/components/demo/demo-menu";
import { readAccountBrand, writeBrandCookie } from "@/lib/brand-choice";
import {
  Bell,
  Building2,
  Check,
  ChevronsUpDown,
  Clapperboard,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
} from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { DEMO_SHEET } from "@/lib/demo/industries";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NAV_ROW } from "@/components/layout/nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

// ============================================================
// Account switcher — one person, several business accounts.
//
// Shown to owners in the sidebar. Lists the accounts they own, with
// what's waiting in each, switches the active one, creates a new one
// and renames the one in use. The demos are here too: another business
// to open, left by opening your own. Switching changes which account every query on the page reads,
// so it ends in a full reload rather than a client-side navigation:
// nothing cached from the previous account may survive it.
// ============================================================

interface MyAccount {
  id: string;
  name: string;
  is_active: boolean;
  whatsapp_connected: boolean;
  unread_notifications: number;
  waiting_conversations: number;
}

const MAX_NAME_LEN = 80;

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || fallback;
}

async function fetchAccounts(): Promise<MyAccount[] | null> {
  try {
    const res = await fetch("/api/account/mine", { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { accounts?: MyAccount[] };
    return body.accounts ?? [];
  } catch {
    return null;
  }
}

export function AccountSwitcher() {
  const t = useTranslations("Sidebar.accounts");
  const tDemo = useTranslations("Demo");
  const tBrand = useTranslations("Brand");
  const { account, refreshProfile } = useAuth();
  const [accounts, setAccounts] = useState<MyAccount[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // One dialog, two jobs: name a new account, or rename the active one.
  const [dialog, setDialog] = useState<"create" | "rename" | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  // null = not loaded yet. A failed load falls back to the account the
  // page already knows about, so the menu never spins forever.
  const applyList = useCallback((list: MyAccount[] | null) => {
    if (list) {
      setAccounts(list);
      setLoadFailed(false);
    } else {
      setLoadFailed(true);
    }
  }, []);

  const reload = useCallback(() => {
    void fetchAccounts().then(applyList);
  }, [applyList]);

  useEffect(() => {
    let cancelled = false;
    void fetchAccounts().then((list) => {
      if (!cancelled) applyList(list);
    });
    return () => {
      cancelled = true;
    };
  }, [applyList]);

  const others = (accounts ?? []).filter((a) => !a.is_active);
  // An open demo is marked among the demos, not among your businesses.
  const demo = account?.demo_world;
  const mine = demo ? others : accounts ?? [];
  const waitingElsewhere = others.reduce(
    (sum, a) => sum + a.unread_notifications + a.waiting_conversations,
    0,
  );

  const switchTo = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      const res = await fetch("/api/account/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: id }),
      });
      if (!res.ok) {
        toast.error(await readError(res, t("switchFailed")));
        setBusy(null);
        return;
      }
      localStorage.removeItem(DEMO_SHEET);
      // Each business comes back with the brand it was last used with.
      const brand = readAccountBrand(id);
      if (brand) writeBrandCookie(brand);
      window.location.assign("/dashboard");
    } catch {
      toast.error(t("switchFailed"));
      setBusy(null);
    }
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/account/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, switch: true }),
      });
      if (!res.ok) {
        toast.error(await readError(res, t("createFailed")));
        setCreating(false);
        return;
      }
      const body = (await res.json()) as { switched?: boolean };
      if (body.switched) {
        // A new account has nothing in it yet; start where it gets its number.
        window.location.assign("/settings?tab=whatsapp");
        return;
      }
      toast.success(t("created"));
      setCreating(false);
      setDialog(null);
      setName("");
      reload();
    } catch {
      toast.error(t("createFailed"));
      setCreating(false);
    }
  };

  const rename = async () => {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    if (trimmed === account?.name) {
      setDialog(null);
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        toast.error(await readError(res, t("renameFailed")));
        return;
      }
      // The name shows in the sidebar, the header and invitations —
      // all read from the profile the page already holds.
      await refreshProfile();
      toast.success(t("renamed"));
      setDialog(null);
      setName("");
      reload();
    } catch {
      toast.error(t("renameFailed"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) reload();
        }}
      >
        <DropdownMenuTrigger
          aria-label={t("trigger")}
          title={account?.name}
          data-nav-item
          // An example is never mistaken for the business: it stays in plain sight.
          data-demo={demo || undefined}
          className={cn(NAV_ROW, "w-full text-left")}
        >
          {demo ? (
            <Clapperboard data-nav-icon strokeWidth={1.5} className="size-[18px] shrink-0" />
          ) : (
            <Building2 data-nav-icon strokeWidth={1.5} className="size-[18px] shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate rail:sr-only">{account?.name ?? "…"}</span>
          {demo ? (
            <span data-nav-count className="shrink-0 text-xs font-normal rail:sr-only">{tDemo("name")}</span>
          ) : waitingElsewhere > 0 ? (
            <span
              data-nav-count
              className="shrink-0 font-mono text-[11px] font-normal tabular-nums rail:hidden"
              title={t("waitingElsewhere", { count: waitingElsewhere })}
            >
              {waitingElsewhere > 99 ? "99+" : waitingElsewhere}
            </span>
          ) : null}
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-60 rail:hidden" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="top"
          sideOffset={6}
          className="w-80 max-w-[calc(100vw-2rem)] bg-popover text-popover-foreground ring-border"
        >
          <p className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
            {t("menuTitle")}
          </p>
          {mine.map((a) => (
            <DropdownMenuItem
              key={a.id}
              disabled={busy !== null}
              onClick={() => {
                if (!a.is_active) void switchTo(a.id);
              }}
              className="flex cursor-pointer items-center gap-2"
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                {busy === a.id ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : a.is_active ? (
                  <Check className="size-4" />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{a.name}</span>
                {!a.whatsapp_connected ? (
                  <span className="block text-[11px] text-muted-foreground">
                    {t("noWhatsapp")}
                  </span>
                ) : null}
              </span>
              {a.waiting_conversations > 0 ? (
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
                  title={t("waitingChats", { count: a.waiting_conversations })}
                >
                  <MessageSquare className="size-3.5" />
                  {a.waiting_conversations}
                </span>
              ) : null}
              {a.unread_notifications > 0 ? (
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
                  title={t("unreadAlerts", { count: a.unread_notifications })}
                >
                  <Bell className="size-3.5" />
                  {a.unread_notifications}
                </span>
              ) : null}
            </DropdownMenuItem>
          ))}
          {accounts === null && !loadFailed ? (
            <p className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("loading")}
            </p>
          ) : null}
          {loadFailed ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              {t("loadFailed")}
            </p>
          ) : null}
          <DropdownMenuSeparator className="bg-border" />
          <DemoItems />
          <DropdownMenuSeparator className="bg-border" />
          {!demo && (
            <DropdownMenuItem
              onClick={() => {
                setName(account?.name ?? "");
                setDialog("rename");
              }}
              className="flex cursor-pointer items-center gap-2"
            >
              <Pencil className="size-4" />
              {t("rename")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              setName("");
              setDialog("create");
            }}
            className="flex cursor-pointer items-center gap-2"
          >
            <Plus className="size-4" />
            {t("new")}
          </DropdownMenuItem>
          <DropdownMenuSeparator className="bg-border" />
          <p className="px-2 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">
            {tBrand("forAccount")}
          </p>
          <BrandSwitch accountId={account?.id ?? null} className="px-2 pb-2" />
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!creating && !open) setDialog(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog === "rename" ? t("renameTitle") : t("newTitle")}
            </DialogTitle>
            <DialogDescription>
              {dialog === "rename" ? t("renameDescription") : t("newDescription")}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void (dialog === "rename" ? rename() : create());
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="new-account-name">{t("nameLabel")}</Label>
              <Input
                id="new-account-name"
                value={name}
                maxLength={MAX_NAME_LEN}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                autoFocus
                autoComplete="off"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={creating}
                onClick={() => setDialog(null)}
              >
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={creating || !name.trim()}>
                {creating ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                {dialog === "rename" ? t("save") : t("create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
