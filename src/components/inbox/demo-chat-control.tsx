"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { FlaskConical, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

// ------------------------------------------------------------
// "Demo chat" block of the inbox contact panel.
//
// Files the contact as a demo (a test of the system, not a prospect)
// or takes it back out. Filing asks once, because it removes the
// contact's open deals from the pipeline.
// ------------------------------------------------------------

export function DemoChatControl({
  contactId,
  isDemo,
  openDeals,
  canEdit,
  onChanged,
}: {
  contactId: string;
  isDemo: boolean;
  /** Open deals the contact has now — said in the confirmation. */
  openDeals: number;
  canEdit: boolean;
  onChanged: () => void | Promise<void>;
}) {
  const t = useTranslations("Inbox.sidebar.demo");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async (demo: boolean) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/contacts/${contactId}/demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demo }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        removed_deals?: number;
      };
      if (!res.ok) throw new Error(data.error || t("failed"));
      toast.success(
        demo ? t("filed", { deals: data.removed_deals ?? 0 }) : t("restored"),
      );
      setConfirming(false);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("failed"));
    } finally {
      setSaving(false);
    }
  };

  if (isDemo) {
    return (
      <div
        className="space-y-2 rounded-lg border border-border bg-muted/40 p-3"
        data-demo-chat="on"
      >
        <p className="flex items-center gap-2 text-xs font-medium text-foreground">
          <FlaskConical className="h-3.5 w-3.5 text-primary" /> {t("isDemo")}
        </p>
        <p className="text-xs text-muted-foreground">{t("isDemoDesc")}</p>
        {canEdit && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={saving}
            onClick={() => save(false)}
          >
            {saving && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
            {t("restore")}
          </Button>
        )}
      </div>
    );
  }

  if (!canEdit) return null;

  if (confirming) {
    return (
      <div
        className="space-y-2 rounded-lg border border-border bg-muted/40 p-3"
        data-demo-chat="confirm"
      >
        <p className="text-xs text-foreground">
          {t("confirm", { deals: openDeals })}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            className="flex-1"
            disabled={saving}
            onClick={() => save(true)}
          >
            {saving && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
            {t("confirmYes")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={saving}
            onClick={() => setConfirming(false)}
          >
            {t("confirmNo")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div data-demo-chat="off">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => setConfirming(true)}
      >
        <FlaskConical className="mr-2 h-3.5 w-3.5" /> {t("file")}
      </Button>
      <p className="mt-1.5 px-1 text-xs text-muted-foreground">{t("fileHint")}</p>
    </div>
  );
}
