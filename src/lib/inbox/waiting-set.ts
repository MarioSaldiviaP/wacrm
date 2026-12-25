import type { Conversation } from "@/types";
import { isAwaitingReply } from "./inbox-filters";

export type WaitingChat = Pick<Conversation, "id" | "status" | "last_inbound_at" | "last_reply_at">;

export type WaitingChange =
  | { eventType: "DELETE"; old: { id?: string } }
  | { eventType: "INSERT" | "UPDATE"; new: WaitingChat };

/** Keeps the ids of the chats somebody waits in up to date, change by change. */
export function applyWaitingChange(waiting: Set<string>, change: WaitingChange): void {
  if (change.eventType === "DELETE") {
    if (change.old.id) waiting.delete(change.old.id);
    return;
  }
  if (isAwaitingReply(change.new)) waiting.add(change.new.id);
  else waiting.delete(change.new.id);
}
