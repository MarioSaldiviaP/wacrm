"use client";

import Link from "next/link";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useDraft } from "@/hooks/use-draft";
import { canSendMessages } from "@/lib/auth/roles";
import { formatCurrency } from "@/lib/currency";
import type { Contact, Deal, ContactNote, Tag } from "@/types";
import {
  Copy,
  Check,
  Plus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import { addContactTag, deleteContactTag } from "@/lib/contacts/tag-api";
import { hasDemoTag } from "@/lib/contacts/demo-chat";
import { ErpPanel } from "@/components/clients/erp-panel";
import { ContactOrigin } from "@/components/contacts/contact-referral-source";
import { InboxCalls } from "./inbox-calls";
import { DemoChatControl } from "./demo-chat-control";

interface ContactSidebarProps {
  contact: Contact;
  /** When the chat last moved: what sits beside it may have changed. */
  movedAt?: string | null;
  /** The contact's tags changed here — lets the list re-file the chat. */
  onTagsChange?: (contactId: string, tags: Tag[]) => void;
}

export function ContactSidebar({ contact, movedAt, onTagsChange }: ContactSidebarProps) {
  const tSidebar = useTranslations("Inbox.sidebar");
  const tPhases = useTranslations("Pipelines.phases");
  const dateLocale = getDateLocale(useLocale());

  const { accountId, accountRole } = useAuth();
  const canManageContactTags = accountRole ? canSendMessages(accountRole) : false;
  const [copied, setCopied] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [owed, setOwed] = useState<string | null>(null);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [savingTags, setSavingTags] = useState(false);
  const [newNote, setNewNote] = useDraft(`draft:note:${contact?.id}`);
  const [addingNote, setAddingNote] = useState(false);

  const fetchContactData = useCallback(async () => {
    if (!contact) return;

    const supabase = createClient();

    // Fetch deals, notes, and tags in parallel
    const [dealsRes, notesRes, tagsRes, allTagsRes, owedRes] = await Promise.all([
      supabase
        .from("deals")
        .select("*, stage:pipeline_stages(*)")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_notes")
        .select("*")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_tags")
        .select("id, tag_id, tags(*)")
        .eq("contact_id", contact.id),
      supabase.from("tags").select("*").order("name"),
      supabase.from("care_items").select("title").eq("contact_id", contact.id).neq("status", "done").order("due_at").limit(1),
    ]);

    setOwed(owedRes.data?.[0]?.title ?? null);

    if (dealsRes.data) setDeals(dealsRes.data);
    if (notesRes.data) setNotes(notesRes.data);
    if (allTagsRes.data) setAllTags(allTagsRes.data as Tag[]);
    if (tagsRes.data) {
      const mapped = tagsRes.data
        .filter((ct: Record<string, unknown>) => ct.tags)
        .map((ct: Record<string, unknown>) => ({
          ...(ct.tags as Tag),
          contact_tag_id: ct.id as string,
        }));
      setTags(mapped);
      return mapped as Tag[];
    }
    return null;
  }, [contact]);

  /** Reload, then tell the inbox list what the contact's tags are now. */
  const reloadAfterTagChange = useCallback(async () => {
    const next = await fetchContactData();
    if (contact && next) onTagsChange?.(contact.id, next);
  }, [contact, fetchContactData, onTagsChange]);

  // Load on contact change. setContactData/setTags run inside async
  // Supabase callbacks, not synchronously in the effect body.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContactData();
  }, [fetchContactData]);

  const handleToggleTag = useCallback(async (tagId: string) => {
    if (!contact || savingTags) return;
    const assignedTag = tags.find((tag) => tag.id === tagId);
    setSavingTags(true);
    try {
      if (assignedTag) await deleteContactTag(contact.id, tagId);
      else await addContactTag(contact.id, tagId);
      await reloadAfterTagChange();
    } catch (error) {
      console.error("Failed to update contact tags from inbox:", error);
      toast.error(
        error instanceof Error ? error.message : tSidebar("tagUpdateFailed"),
      );
    } finally {
      setSavingTags(false);
    }
  }, [contact, reloadAfterTagChange, savingTags, tags, tSidebar]);

  const handleCopyPhone = useCallback(async () => {
    // Copies whatever the row displays — a BSUID-only contact has no
    // phone number to copy, but its @username still identifies them.
    const handle = contact ? contactHandle(contact) : '';
    if (!handle) return;
    await navigator.clipboard.writeText(handle);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    // Dep is the whole `contact` object (not `contact?.phone`) so the
    // React Compiler's inference agrees with the manual dep list —
    // fixes the `preserve-manual-memoization` lint error.
  }, [contact]);

  const handleAddNote = useCallback(async () => {
    if (!contact || !newNote.trim()) return;
    if (!accountId) return;
    setAddingNote(true);

    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    const { data, error } = await supabase
      .from("contact_notes")
      .insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: user?.id,
        note_text: newNote.trim(),
      })
      .select()
      .single();

    if (!error && data) {
      setNotes((prev) => [data, ...prev]);
      setNewNote("");
    }
    setAddingNote(false);
  }, [contact, newNote, accountId]);

  const displayName = contact.name || contactHandle(contact);

  return (
    <div className="flex h-full w-70 flex-col">
      <ScrollArea className="flex-1">
        <div className="px-5 py-6">
          <h3 className="text-base font-medium">{contact.company || displayName}</h3>
          <div className="mt-2 space-y-1.5 text-sm text-(--ink-2)">
            <button
              onClick={handleCopyPhone}
              className="group flex items-center gap-2 rounded-md transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {contactHandle(contact)}
              {copied ? <Check className="size-3" /> : <Copy className="size-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
            </button>
            {contact.email && <p className="truncate">{contact.email}</p>}
            <ContactOrigin contact={contact} />
          </div>

          {/* What they are owed: it is why somebody comes to this chat. */}
          {owed && (
            <Link href={`/service?open=${contact.id}`} className="mt-5 block rounded-xl bg-(--fill) p-3 transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <span className="block text-xs text-(--ink-2)">{tSidebar("next")}</span>
              <span className="mt-0.5 block text-sm">{owed}</span>
            </Link>
          )}

          <ErpPanel key={`erp-${contact.id}`} beside contactId={contact.id} phone={contact.phone ?? null} movedAt={movedAt} />

          {/* Tags */}
          <div className="mt-7">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs text-(--ink-2)">{tSidebar("tags")}</h4>
              {canManageContactTags && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={savingTags}
                    style={{ cursor: savingTags ? "not-allowed" : "pointer" }}
                    aria-label={tSidebar("addTags")}
                    title={tSidebar("addTags")}
                    className="-mr-1.5 rounded-md p-1.5 text-(--ink-2) transition-colors hover:bg-(--fill-2) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                  >
                    <Plus className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56 border-border bg-popover">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        {tSidebar("availableTags")}
                      </DropdownMenuLabel>
                      {allTags.length === 0 ? (
                        <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                          {tSidebar("noAvailableTags")}
                        </DropdownMenuItem>
                      ) : (
                        allTags.map((tag) => (
                          <DropdownMenuCheckboxItem
                            key={tag.id}
                            checked={tags.some((assigned) => assigned.id === tag.id)}
                            onCheckedChange={() => void handleToggleTag(tag.id)}
                            disabled={savingTags}
                            style={{ cursor: savingTags ? "default" : "pointer" }}
                            className="text-sm text-popover-foreground"
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: tag.color }}
                            />
                            <span className="truncate">{tag.name}</span>
                          </DropdownMenuCheckboxItem>
                        ))
                      )}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.length === 0 ? (
                <p className="text-sm text-(--ink-3)">{tSidebar("noTags")}</p>
              ) : (
                tags.map((tag) => (
                  <span
                    key={tag.contact_tag_id}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: `${tag.color}20`,
                      color: tag.color,
                    }}
                  >
                    <span>{tag.name}</span>
                    {canManageContactTags && (
                      <button
                        type="button"
                        aria-label={tSidebar("removeTag", { tag: tag.name })}
                        title={tSidebar("removeTag", { tag: tag.name })}
                        onClick={() => void handleToggleTag(tag.id)}
                        disabled={savingTags}
                        style={{ cursor: savingTags ? "default" : "pointer" }}
                        className="rounded-full opacity-70 transition-opacity hover:opacity-100 disabled:opacity-40"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))
              )}
            </div>
          </div>

          <InboxCalls key={contact.id} contact={contact} />

          {/* Active Deals */}
          <div className="mt-7">
            <h4 className="text-xs text-(--ink-2)">{tSidebar("deals")}</h4>
            <div className="mt-2 space-y-2">
              {deals.length === 0 ? (
                <p className="text-sm text-(--ink-3)">{tSidebar("noDeals")}</p>
              ) : (
                deals.map((deal) => (
                  <div key={deal.id} title={deal.title} className="flex items-baseline justify-between gap-3 text-sm">
                    {/* A closed one says how it ended: the column it was left in no longer does. */}
                    <span className="truncate">{deal.status === "won" ? tPhases("bought") : deal.status === "lost" ? tPhases("lost") : (deal.stage?.name ?? deal.title)}</span>
                    <span className="shrink-0 text-(--ink-2) tabular-nums">{formatCurrency(deal.value, deal.currency)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Notes */}
          <div className="mt-7">
            <h4 className="text-xs text-(--ink-2)">{tSidebar("notes")}</h4>
            <div className="mt-2">
              <div className="relative">
                <textarea
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={tSidebar("addNotePlaceholder")}
                  rows={2}
                  className="block w-full resize-none rounded-lg border border-border bg-muted py-2 pr-11 pl-3 text-sm text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
                />
                {newNote.trim() && (
                  <Button
                    size="icon-sm"
                    className="absolute right-2 bottom-2"
                    aria-label={tSidebar("addNotePlaceholder")}
                    onClick={handleAddNote}
                    disabled={addingNote}
                  >
                    <Plus />
                  </Button>
                )}
              </div>

              <div className="mt-2 space-y-2">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-lg bg-muted px-3 py-2"
                  >
                    <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                      {note.note_text}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {format(new Date(note.created_at), "PP HH:mm", { locale: dateLocale })}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Demo chat: a test of the system, kept out of the pipeline */}
          <div className="mt-7">
            <DemoChatControl
              contactId={contact.id}
              isDemo={hasDemoTag(tags)}
              openDeals={deals.filter((d) => d.status === "open").length}
              canEdit={canManageContactTags}
              onChanged={reloadAfterTagChange}
            />
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
