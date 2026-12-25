import type { Conversation, ConversationStatus } from "@/types";
import { hasDemoTag } from "@/lib/contacts/demo-chat";

export const INBOX_FILTERS = [
  "all",
  "unread",
  "waiting",
  "unassigned",
  "expiring",
  "open",
  "pending",
  "closed",
  "demo",
] as const;

export type InboxFilter = (typeof INBOX_FILTERS)[number];

const WINDOW_MS = 24 * 60 * 60 * 1000;
const EXPIRING_WITHIN_MS = 2 * 60 * 60 * 1000;

export function parseInboxFilter(raw: string | null | undefined): InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as InboxFilter)
    : "all";
}

export function isAwaitingReply(c: Pick<Conversation, "status" | "last_inbound_at" | "last_reply_at">): boolean {
  if (c.status === "closed" || !c.last_inbound_at) return false;
  if (!c.last_reply_at) return true;
  return new Date(c.last_reply_at).getTime() < new Date(c.last_inbound_at).getTime();
}

export function isWindowClosing(c: Conversation, now: number): boolean {
  if (!isAwaitingReply(c) || !c.last_inbound_at) return false;
  const closesAt = new Date(c.last_inbound_at).getTime() + WINDOW_MS;
  return closesAt > now && closesAt - now <= EXPIRING_WITHIN_MS;
}

function byOldestInbound(a: Conversation, b: Conversation): number {
  return (a.last_inbound_at ?? "").localeCompare(b.last_inbound_at ?? "");
}

const lastMoved = (c: Conversation) => c.last_message_at ?? c.created_at ?? "";

/** A conversation the team filed as a demo (a test of the system). */
export function isDemoConversation(c: Conversation): boolean {
  return hasDemoTag(c.contact?.tags);
}

/**
 * Demo chats live in a list of their own. Every other filter leaves
 * them out, so trying the system never crowds the working inbox or its
 * "waiting" and "unread" counts.
 *
 * Whoever wrote last goes first: chats change under an open inbox, so the
 * order they were loaded in doesn't hold.
 */
export function applyInboxFilter(
  all: Conversation[],
  filter: InboxFilter,
  now: number,
): Conversation[] {
  const latest = [...all].sort((a, b) => lastMoved(b).localeCompare(lastMoved(a)));
  if (filter === "demo") return latest.filter(isDemoConversation);
  const conversations = latest.filter((c) => !isDemoConversation(c));
  switch (filter) {
    case "all":
      return conversations;
    case "unread":
      return conversations.filter((c) => c.unread_count > 0);
    case "waiting":
      return conversations.filter(isAwaitingReply).sort(byOldestInbound);
    case "expiring":
      return conversations.filter((c) => isWindowClosing(c, now)).sort(byOldestInbound);
    case "unassigned":
      return conversations.filter((c) => c.status === "open" && !c.assigned_agent_id);
    default:
      return conversations.filter((c) => c.status === (filter as ConversationStatus));
  }
}
