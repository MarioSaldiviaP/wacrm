"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { CURRENCIES } from "@/lib/currency";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import {
  CONTACT_PICKER_LIMIT,
  withSelectedContact,
} from "@/lib/contacts/contact-picker";
import type {
  Contact,
  Conversation,
  Deal,
  DealStatus,
  PipelineStage,
  Profile,
} from "@/types";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Check, X, Trash2, MessageSquare, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cleanReason } from "@/lib/clients/care";
import { taking } from "@/lib/pipeline-path";
import { cn } from "@/lib/utils";

const field =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

interface DealFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal?: Deal | null;
  pipelineId: string;
  stages: PipelineStage[];
  defaultStageId?: string;
  /** Reasons already in use, the most common first: picking one keeps them countable. */
  reasons: string[];
  onSaved: () => void;
}

/** A deal's data, opened where the page puts it: never over what it is about. */
export function DealForm({
  open,
  onOpenChange,
  deal,
  pipelineId,
  stages,
  defaultStageId,
  reasons,
  onSaved,
}: DealFormProps) {
  const t = useTranslations("Pipelines.form");
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [contactId, setContactId] = useState("");
  const [stageId, setStageId] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [expectedCloseDate, setExpectedCloseDate] = useState("");
  const [notes, setNotes] = useState("");

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactSearch, setContactSearch] = useState("");
  const [pickedContact, setPickedContact] = useState<Contact | null>(null);
  const contactSearchSeq = useRef(0);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [linkedConversation, setLinkedConversation] =
    useState<Conversation | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusAction, setStatusAction] = useState<DealStatus | null>(null);
  // Set while asking why it was lost.
  const [why, setWhy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) top.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [open, deal?.id]);

  // Reset the form fields every time the form opens or its input
  // props change. This is a legitimate prop-driven sync; the rule is
  // over-cautious here, hence the block-level disable.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setWhy(null);
    setContactSearch("");
    setPickedContact(deal?.contact ?? null);
    if (deal) {
      setTitle(deal.title);
      setValue(String(deal.value ?? ""));
      setCurrency(deal.currency || defaultCurrency);
      // contact_id is nullable when the contact has been deleted
      // (migration 004: ON DELETE SET NULL). "" means "no selection".
      setContactId(deal.contact_id ?? "");
      setStageId(deal.stage_id);
      setAssignedTo(deal.assigned_to ?? "");
      setExpectedCloseDate(deal.expected_close_date ?? "");
      setNotes(deal.notes ?? "");
    } else {
      setTitle("");
      setValue("");
      setCurrency(defaultCurrency);
      setContactId("");
      setStageId(defaultStageId || stages[0]?.id || "");
      setAssignedTo("");
      setExpectedCloseDate("");
      setNotes("");
    }
  }, [open, deal, defaultStageId, stages, defaultCurrency]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Load supporting data once the form is open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const p = await supabase.from("profiles").select("*").order("full_name");
      if (cancelled) return;
      setProfiles((p.data ?? []) as Profile[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  useEffect(() => {
    if (!open || !accountId) return;
    const seq = ++contactSearchSeq.current;
    const timer = setTimeout(async () => {
      let query = supabase
        .from("contacts")
        .select("*")
        .eq("account_id", accountId)
        .order("name")
        .limit(CONTACT_PICKER_LIMIT);
      const filter = contactSearchFilter(contactSearch);
      if (filter) query = query.or(filter);
      const { data, error } = await query;
      if (seq !== contactSearchSeq.current || error) return;
      setContacts((data ?? []) as Contact[]);
    }, contactSearch ? 250 : 0);
    return () => clearTimeout(timer);
  }, [open, accountId, contactSearch, supabase]);

  const contactOptions = withSelectedContact(
    contacts,
    contacts.find((c) => c.id === contactId) ??
      (pickedContact?.id === contactId ? pickedContact : null),
  );

  // Fetch linked conversation for the selected contact (newest open one).
  // Clearing on no-selection is sync with prop state; the populated
  // case runs setLinkedConversation inside the async fetch callback.
  useEffect(() => {
    if (!open || !contactId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLinkedConversation(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("conversations")
        .select("*")
        .eq("contact_id", contactId)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setLinkedConversation((data as Conversation | null) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, contactId, supabase]);

  async function handleSave() {
    if (!title.trim() || !contactId || !stageId) {
      toast.error(t("toastRequired"));
      return;
    }
    setSaving(true);

    const payload = {
      title: title.trim(),
      value: parseFloat(value) || 0,
      currency,
      contact_id: contactId,
      pipeline_id: pipelineId,
      ...taking(stages, deal ?? {}, stageId),
      assigned_to: assignedTo || null,
      notes: notes.trim() || null,
      expected_close_date: expectedCloseDate || null,
    };

    if (deal) {
      const { error } = await supabase
        .from("deals")
        .update(payload)
        .eq("id", deal.id);
      if (error) {
        toast.error(t("toastFailedSave"));
        setSaving(false);
        return;
      }
    } else {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        toast.error(t("toastNotSignedIn"));
        setSaving(false);
        return;
      }
      if (!accountId) {
        toast.error(t("toastNotLinked"));
        setSaving(false);
        return;
      }
      const { error } = await supabase
        .from("deals")
        .insert({ ...payload, user_id: user.id, account_id: accountId, status: "open" });
      if (error) {
        toast.error(t("toastFailedCreate"));
        setSaving(false);
        return;
      }
    }

    setSaving(false);
    toast.success(deal ? t("toastUpdated") : t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  async function handleStatusChange(status: DealStatus, reason = "") {
    if (!deal) return;
    setStatusAction(status);
    const { error } = await supabase
      .from("deals")
      .update({ status, lost_reason: cleanReason(reason) })
      .eq("id", deal.id);
    setStatusAction(null);
    if (error) {
      toast.error(t("toastFailedStatus"));
      return;
    }
    toast.success(
      status === "won" ? t("toastMarkedWon") : status === "lost" ? t("toastMarkedLost") : t("toastReopened"),
    );
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!deal) return;
    setDeleting(true);
    const { error } = await supabase.from("deals").delete().eq("id", deal.id);
    setDeleting(false);
    if (error) {
      toast.error(t("toastFailedDelete"));
      return;
    }
    toast.success(t("toastDeleted"));
    setConfirmDelete(false);
    onOpenChange(false);
    onSaved();
  }

  if (!open) return null;

  return (
    <section ref={top} aria-label={deal ? t("editDeal") : t("newDeal")} className="rise scroll-my-6">
      <form
        className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4 [&_label]:text-xs [&_label]:text-muted-foreground"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
      >
        {!deal && <h2 className="text-lg font-medium sm:col-span-full">{t("newDeal")}</h2>}
        <div className="grid content-start gap-1.5 lg:col-span-2">
          <Label htmlFor="deal-title">{t("title")}</Label>
          <Input id="deal-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("titlePlaceholder")} />
        </div>

        <div className="grid content-start gap-1.5 lg:col-span-2">
          <Label htmlFor="deal-contact">{t("contact")}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              // Enter looks for somebody; it doesn't save the deal.
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              placeholder={t("searchContacts")}
              aria-label={t("searchContacts")}
              className="min-w-32 flex-1"
            />
            <select
              id="deal-contact"
              value={contactId}
              onChange={(e) => {
                setContactId(e.target.value);
                setPickedContact(contactOptions.find((c) => c.id === e.target.value) ?? null);
              }}
              className={cn(field, "min-w-32 flex-1")}
            >
              <option value="">{t("selectContact")}</option>
              {contactOptions.map((c) => (
                <option key={c.id} value={c.id}>{c.name || c.phone}</option>
              ))}
            </select>
            {!deal && linkedConversation && (
              <Link href={`/inbox?c=${linkedConversation.id}`} title={t("linkToConversation")} aria-label={t("linkToConversation")} className={buttonVariants({ variant: "outline", size: "icon" })}>
                <MessageSquare />
              </Link>
            )}
          </div>
        </div>

        <div className="grid content-start gap-1.5">
          <Label htmlFor="deal-value">{t("value")}</Label>
          <div className="flex gap-2">
            <Input id="deal-value" type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0" className="min-w-0 flex-1" />
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label={t("currency")} className={cn(field, "w-20 shrink-0")}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>{c.code}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor="deal-close">{t("expectedCloseDate")}</Label>
          <Input id="deal-close" type="date" value={expectedCloseDate} onChange={(e) => setExpectedCloseDate(e.target.value)} />
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor="deal-stage">{t("stage")}</Label>
          <select id="deal-stage" value={stageId} onChange={(e) => setStageId(e.target.value)} className={field}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor="deal-assignee">{t("assignedTo")}</Label>
          <select id="deal-assignee" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className={field}>
            <option value="">{t("unassigned")}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{p.full_name || p.email}</option>
            ))}
          </select>
        </div>

        <div className="grid content-start gap-1.5 sm:col-span-full">
          <Label htmlFor="deal-notes">{t("notes")}</Label>
          <Textarea id="deal-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("notesPlaceholder")} className="min-h-16" />
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:col-span-full">
          {deal &&
            (confirmDelete ? (
              <>
                <span className="text-sm">{t("deletePrompt")}</span>
                <Button type="button" variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>{t("cancel")}</Button>
                <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={handleDelete}>{deleting ? t("deleting") : t("confirm")}</Button>
              </>
            ) : (
              <>
                {deal.status === "open" || !deal.status ? (
                  <>
                    <Button type="button" variant="outline" disabled={!!statusAction} onClick={() => handleStatusChange("won")}>
                      {statusAction === "won" ? <Loader2 className="animate-spin" /> : <Check />}
                      {t("markAsWon")}
                    </Button>
                    <Button type="button" variant="outline" disabled={!!statusAction} aria-expanded={why !== null} onClick={() => setWhy(why === null ? (deal.lost_reason ?? "") : null)}>
                      {statusAction === "lost" ? <Loader2 className="animate-spin" /> : <X />}
                      {t("markAsLost")}
                    </Button>
                  </>
                ) : (
                  <Button type="button" variant="outline" disabled={!!statusAction} onClick={() => handleStatusChange("open")}>{t("reopenDeal")}</Button>
                )}
                <Button type="button" variant="ghost" size="icon" onClick={() => setConfirmDelete(true)} aria-label={t("deleteDeal")} title={t("deleteDeal")}>
                  <Trash2 />
                </Button>
              </>
            ))}
          <span className="ml-auto flex gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
            <Button type="submit" disabled={saving || !title.trim() || !contactId || !stageId}>
              {saving ? t("saving") : deal ? t("saveChanges") : t("createDeal")}
            </Button>
          </span>
        </div>
      </form>

      {deal && why !== null && (
        <form
          className="rise mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            handleStatusChange("lost", why);
          }}
        >
          <Label htmlFor="lost-reason" className="text-sm">{t("whyLost")}</Label>
          {[...new Set([...reasons.slice(0, 3), ...t("lostReasons").split(" · ")])].map((r) => (
            <Button key={r} type="button" variant="outline" size="sm" disabled={!!statusAction} onClick={() => handleStatusChange("lost", r)}>
              {r}
            </Button>
          ))}
          <Input id="lost-reason" autoFocus maxLength={60} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={t("whyLostPlaceholder")} className="w-48" />
          <Button type="submit" size="sm" variant="outline" disabled={!!statusAction || !why.trim()}>{t("whyLostSave")}</Button>
        </form>
      )}
    </section>
  );
}
