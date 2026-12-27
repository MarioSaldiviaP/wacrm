"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { notificationsAccountFilter } from "@/lib/notifications/unread-count";
import type { Notification } from "@/types";
import {
  Bell,
  BellRing,
  CalendarClock,
  Check,
  CheckCheck,
  Flag,
  Flame,
  Loader2,
  Route,
  UserPlus,
} from "lucide-react";
import { PanelSection } from "@/components/dashboard/panel-section";
import { Button } from "@/components/ui/button";
import { cn, UNDO_MS } from "@/lib/utils";
import { toast } from "sonner";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { notificationText } from "@/lib/notifications/notification-text";
import { Title } from "@/components/layout/title";

// Icon per notification type.
const TYPE_ICON: Record<Notification["type"], typeof Bell> = {
  conversation_assigned: UserPlus,
  ai_agent_handoff: BellRing,
  ai_agent_demo: CalendarClock,
  ai_agent_hot_lead: Flame,
  sheet_opened: Route,
  stage_reached: Flag,
};

/** What the team has to look at first: somebody asked for the next step. */
const URGENCY: Notification["type"][] = ["ai_agent_demo", "ai_agent_handoff", "sheet_opened", "ai_agent_hot_lead", "stage_reached", "conversation_assigned"];
const IN_PANEL = 6;
/** Those that stay until somebody says they are done. */
const ASKS: ReadonlySet<Notification["type"]> = new Set(["ai_agent_demo", "ai_agent_handoff", "ai_agent_hot_lead"]);

/** The team's alerts. `panel`: only the unread ones, the most urgent first, inside the dashboard. */
export function NotificationFeed({ panel = false }: { panel?: boolean }) {
  const t = useTranslations("Notifications");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const router = useRouter();
  const { accountId } = useAuth();
  const [notifications, setNotifications] = useState<Notification[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [actorNames, setActorNames] = useState<Record<string, string>>({});
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  const [markingAll, setMarkingAll] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const { data, error: fetchErr } = await supabase
      .from("notifications")
      .select("*")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (fetchErr) {
      setError(fetchErr.message);
      return;
    }
    const rows = (data ?? []) as Notification[];
    const actorIds = [...new Set(rows.flatMap((row) => row.actor_user_id ? [row.actor_user_id] : []))];
    const contactIds = [...new Set(rows.flatMap((row) => row.contact_id ? [row.contact_id] : []))];
    // The database stores English notification copy. Resolve the structured
    // references so the UI can translate it while preserving people's names.
    const [actors, contacts] = await Promise.all([
      actorIds.length
        ? supabase.from("profiles").select("user_id, full_name").eq("account_id", accountId).in("user_id", actorIds)
        : Promise.resolve({ data: [] }),
      contactIds.length
        ? supabase.from("contacts").select("id, name, phone").eq("account_id", accountId).in("id", contactIds)
        : Promise.resolve({ data: [] }),
    ]);
    setActorNames(Object.fromEntries((actors.data ?? []).map((row) => [row.user_id, row.full_name?.trim() || ""])));
    setContactNames(Object.fromEntries((contacts.data ?? []).map((row) => [row.id, row.name?.trim() || row.phone || ""])));
    setError(null);
    setNotifications(rows);
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Realtime — new assignments appear without a refresh, and a
  // "mark all read" fired from another tab/device stays in sync here.
  useEffect(() => {
    if (!accountId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`notifications-page:${accountId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: notificationsAccountFilter(accountId),
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as Notification;
            setNotifications((prev) => {
              if (!prev) return [row];
              if (prev.some((n) => n.id === row.id)) return prev;
              return [row, ...prev];
            });
            void load();
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as Notification;
            setNotifications((prev) =>
              prev?.map((n) => (n.id === row.id ? { ...n, ...row } : n)) ??
              prev,
            );
          } else if (payload.eventType === "DELETE") {
            const oldRow = payload.old as Partial<Notification>;
            setNotifications(
              (prev) => prev?.filter((n) => n.id !== oldRow.id) ?? prev,
            );
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId, load]);

  const markRead = useCallback(
    async (id: string) => {
      // Optimistic — the row is already visually "read" by the time the
      // request lands, so the UI doesn't wait on the round-trip.
      setNotifications(
        (prev) =>
          prev?.map((n) =>
            n.id === id && !n.read_at
              ? { ...n, read_at: new Date().toISOString() }
              : n,
          ) ?? prev,
      );
      const supabase = createClient();
      const { error: updateErr } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", id)
        .is("read_at", null);
      if (updateErr) {
        toast.error(t("markReadFailed"));
        load();
      }
    },
    [load, t],
  );

  const unread = useCallback(async (id: string) => {
    const { error } = await createClient().from("notifications").update({ read_at: null }).eq("id", id);
    if (error) toast.error(t("markReadFailed"));
    void load();
  }, [load, t]);
  // The next one takes its place: the second click of a double one was not for them.
  const doneAt = useRef(0);
  const done = useCallback((id: string) => {
    if (Date.now() - doneAt.current < 700) return;
    doneAt.current = Date.now();
    void markRead(id);
    toast.success(t("doneToast"), { action: { label: t("undo"), onClick: () => void unread(id) }, duration: UNDO_MS });
  }, [markRead, unread, t]);

  const handleClick = useCallback(
    (n: Notification) => {
      // Somebody who needs something is there until it is done; news is over once it is read.
      if (!n.read_at && !ASKS.has(n.type)) markRead(n.id);
      if (n.conversation_id) {
        router.push(`/inbox?c=${n.conversation_id}`);
      } else if (n.call_id) {
        router.push(`/calls/${n.call_id}`);
      }
    },
    [markRead, router],
  );

  const unreadIds = notifications?.filter((n) => !n.read_at).map((n) => n.id) ?? [];

  const markAllRead = useCallback(async () => {
    if (unreadIds.length === 0 || !accountId) return;
    setMarkingAll(true);
    const now = new Date().toISOString();
    setNotifications(
      (prev) => prev?.map((n) => (n.read_at ? n : { ...n, read_at: now })) ?? prev,
    );
    const supabase = createClient();
    const { error: updateErr } = await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("account_id", accountId)
      .is("read_at", null);
    setMarkingAll(false);
    if (updateErr) {
      toast.error(t("markAllFailed"));
      load();
    }
  }, [unreadIds.length, accountId, load, t]);

  if (panel && (error || !unreadIds.length)) return null;

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  if (notifications === null) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const shown = panel
    ? notifications
        .filter((n) => !n.read_at)
        .sort((a, b) => URGENCY.indexOf(a.type) - URGENCY.indexOf(b.type))
        .slice(0, IN_PANEL)
    : notifications;
  const list = (
    <ul className={panel ? cn("-mx-3 grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2", shown.length > 2 && "xl:grid-cols-3") : "space-y-1"}>
      {shown.map((n) => {
        const Icon = TYPE_ICON[n.type] ?? Bell;
        const isUnread = !n.read_at;
        const copy = notificationText(n, {
          actor: n.actor_user_id ? actorNames[n.actor_user_id] : undefined,
          contact: n.contact_id ? contactNames[n.contact_id] : undefined,
        }, t);
        return (
          <li key={n.id} className="flex items-start gap-1">
            <button
              type="button"
              onClick={() => handleClick(n)}
              className={cn(
                "flex min-w-0 flex-1 items-start gap-3 rounded-lg px-3 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              )}
            >
              <div
                className="flex size-8 shrink-0 items-center justify-center"
                aria-hidden
              >
                <Icon
                  className={cn(
                    "h-5 w-5",
                    isUnread ? "text-primary" : "text-muted-foreground",
                  )}
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      "truncate text-sm font-semibold",
                      isUnread ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {copy.title}
                  </span>
                  {isUnread && (
                    <span
                      aria-label={t("unread")}
                      className="h-2 w-2 flex-shrink-0 rounded-full bg-primary"
                    />
                  )}
                </div>
                {copy.body && (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {copy.body}
                  </p>
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {format.relativeTime(new Date(n.created_at), now)}
                </p>
              </div>
            </button>
            {isUnread && ASKS.has(n.type) && (
              <Button variant="ghost" size="icon-sm" className="mt-2.5" onClick={() => done(n.id)} aria-label={t("done", { title: copy.title })} title={t("doneHint")}>
                <Check />
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );

  if (panel) {
    return (
      <PanelSection title={t("panelTitle")} hint={t("panelHint", { count: unreadIds.length })} link={{ href: "/notifications", label: t("seeAll") }}>
        {list}
      </PanelSection>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Title>{t("title")}</Title>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={unreadIds.length === 0 || markingAll}
          onClick={markAllRead}
        >
          {markingAll ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CheckCheck className="h-4 w-4" />
          )}
          {t("markAllRead")}
        </Button>
      </div>

      {notifications.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <Bell className="h-6 w-6 text-primary" />
          </div>
          <p className="mt-3 text-sm font-medium text-foreground">
            {t("emptyTitle")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("emptyDesc")}
          </p>
        </div>
      ) : (
        list
      )}
    </div>
  );
}
