"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Phone } from "lucide-react";

import { CallLauncher } from "@/components/contacts/call-launcher";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { useVoiceConfig } from "@/hooks/use-voice-config";
import { createClient } from "@/lib/supabase/client";
import type { Contact } from "@/types";

interface LastCall {
  id: string;
  status: "started" | "done" | "failed";
  summary: string | null;
  next_step: string | null;
  started_at: string;
}

/** Beside the chat: what was said on the phone, and a way to call. */
export function InboxCalls({ contact }: { contact: Contact }) {
  const t = useTranslations("Calls");
  const tTab = useTranslations("Contacts.detailView.callsTab");
  const format = useFormatter();
  const { config } = useVoiceConfig();
  const isAdmin = useCan("edit-settings");
  const [last, setLast] = useState<LastCall | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from("voice_calls")
      .select("id, status, summary, next_step, started_at")
      .eq("contact_id", contact.id)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setLast(data as LastCall | null);
  }, [contact.id]);

  useEffect(() => {
    if (!config?.configured) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [config?.configured, load]);

  useEffect(() => {
    if (last?.status !== "started") return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [last?.status, load]);

  if (!config?.configured) return null;
  return (
    <div className="mt-4 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <Phone className="h-3 w-3" />
          {t("title")}
        </div>
        {isAdmin && config.outbound_enabled && contact.phone && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            {tTab("call")}
          </Button>
        )}
      </div>
      {last ? (
        <Link
          href={`/calls?id=${last.id}`}
          className="mt-2 block rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="font-medium text-foreground">
            {t("last")} ·{" "}
            {format.dateTime(new Date(last.started_at), {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          <span className="mt-1 line-clamp-4">
            {last.status === "started"
              ? t("inProgress")
              : last.status === "failed"
                ? t("noAnswer")
                : last.summary}
          </span>
          {last.next_step && (
            <span className="mt-1 block text-foreground">
              {t("nextStep")}: {last.next_step}
            </span>
          )}
        </Link>
      ) : (
        <p className="mt-2 px-1 text-xs text-muted-foreground">{tTab("empty")}</p>
      )}
      {open && (
        <CallLauncher
          contact={contact}
          onClose={() => setOpen(false)}
          onStarted={() => {
            setOpen(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
