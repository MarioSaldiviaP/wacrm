"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAllPages } from "@/lib/supabase/paged-query";
import { applyWaitingChange, type WaitingChange, type WaitingChat } from "@/lib/inbox/waiting-set";

/**
 * How many chats wait for an answer: the same ones the dashboard's
 * headline counts, live. The menu shows it beside the inbox.
 *
 * Lives on its own realtime channel (distinct from the inbox page's
 * "inbox-realtime") so both can coexist without sharing state.
 */
export function useWaitingChats(): number {
  const [total, setTotal] = useState(0);

  const waitingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    // Initial load. RLS scopes this to the signed-in user automatically —
    // no explicit user_id filter needed here.
    (async () => {
      let rows: WaitingChat[];
      try {
        // ponytail: reads every open chat, since a filter can't compare two
        // columns; a count in SQL when an account keeps thousands open.
        rows = await fetchAllPages<WaitingChat>((from, to) =>
          supabase
            .from("conversations")
            .select("id, status, last_inbound_at, last_reply_at")
            .neq("status", "closed")
            .not("last_inbound_at", "is", null)
            .order("id")
            .range(from, to),
        );
      } catch {
        return;
      }
      if (cancelled) return;
      const waiting = waitingRef.current;
      for (const row of rows) applyWaitingChange(waiting, { eventType: "INSERT", new: row });
      setTotal(waiting.size);
    })();

    const channel = supabase
      .channel("waiting-chats-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations" },
        (payload) => {
          const waiting = waitingRef.current;
          applyWaitingChange(waiting, payload as unknown as WaitingChange);
          setTotal(waiting.size);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  return total;
}
