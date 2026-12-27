"use client";

import { Check, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { initialsOf, shortName } from "@/components/dashboard/initials";
import { CameFrom } from "@/components/stream/origins";
import { dayOf, nextOrder } from "@/lib/clients/care";
import { nextMove, type ClientFile } from "@/lib/clients/file";
import { formatCurrency, formatCurrencyShort } from "@/lib/currency";
import type { Origin } from "@/lib/engine/origin";
import { lastTouch } from "@/lib/pipeline-path";
import { cn, shortAge } from "@/lib/utils";
import type { Deal } from "@/types";

/** What is being sold, without repeating who to. */
export function titleOf(deal: Deal) {
  const name = deal.contact?.name;
  return name && deal.title.endsWith(` · ${name}`) ? deal.title.slice(0, -name.length - 3) : deal.title;
}

/**
 * What matters most of somebody on their way (what they said, or the next
 * move), and what they are worth, where they came from and since when.
 * `brief`: the first and the last of those, in one line.
 */
export function DealFacts({ deal, file, origin, now, brief = false, away = false }: { deal: Deal; /** Set aside: why comes before what is next. */ away?: boolean; file?: ClientFile; /** What brought them in. */ origin?: Origin; now: number; brief?: boolean }) {
  const t = useTranslations("Pipelines.card");
  const format = useFormatter();
  const out = deal.status === "lost" || away;
  const move = !(out && (deal.lost_reason || deal.status === "lost")) && file ? nextMove(file, now) : null;
  // Whoever bought is owed something or is on their way to buying again: what was last said is over.
  const next = deal.status === "won" && move?.kind !== "waiting" && move?.kind !== "owed" ? null : move;
  const again = deal.status === "won" && !next ? nextOrder(file?.customer_care) : null;
  const quoted = next?.kind === "waiting" || next?.kind === "said";
  const touched = new Date(lastTouch(deal));
  const reason = deal.status !== "won" && deal.lost_reason ? (out && brief ? deal.lost_reason : `${t(out ? "why" : "holdsBack")} ${deal.lost_reason}`) : null;
  const label = next ? next.kind : again ? (again < dayOf(now) ? "due" : "again") : null;
  const line = (again && format.dateTime(new Date(`${again}T12:00:00`), { day: "numeric", month: "long" })) || (next && (quoted ? `«${next.text}»` : next.text)) || reason || (deal.contact?.name || deal.contact?.phone ? titleOf(deal) : "");
  const since = <span className="ml-auto shrink-0 tabular-nums" title={format.relativeTime(touched, new Date(now))}>{shortAge(touched, now)}</span>;
  if (brief) {
    return (
      <span className="flex items-baseline gap-2">
        <span title={line} className="line-clamp-2 min-w-0">{again && `${t(`next.${label!}`)}: `}{line}</span>
        {since}
      </span>
    );
  }
  return (
    <>
      <span className="line-clamp-3">{label && <b className="font-medium text-foreground/85">{t(`next.${label}`)}: </b>}{line}</span>
      <span className="mt-1 flex items-center gap-2.5 text-foreground/85">
        {Number(deal.value) > 0 && <span className="shrink-0 tabular-nums" title={formatCurrency(deal.value, deal.currency)}>{formatCurrencyShort(deal.value, deal.currency)}</span>}
        {origin && <CameFrom origin={origin} />}
        {since}
      </span>
    </>
  );
}

/**
 * Somebody on their way: only who. The rest shows where their line ends,
 * for whoever points at them; `full` says it here, for a list that is read
 * away from the lines. The mark is the end of that line: full if they
 * move, hollow if nobody touched them in a week; ticked if they bought,
 * crossed if they said no.
 */
export function DealCard({
  deal,
  file,
  now,
  stopped,
  away = false,
  dim = false,
  lit = false,
  full = false,
  onOpen,
  isOverlay,
}: {
  deal: Deal;
  file?: ClientFile;
  now: number;
  stopped: boolean;
  /** Set aside. */
  away?: boolean;
  dim?: boolean;
  lit?: boolean;
  full?: boolean;
  /** Their line, open. */
  onOpen: (deal: Deal) => void;
  isOverlay?: boolean;
}) {
  const t = useTranslations("Pipelines.card");
  const person = deal.contact?.name || deal.contact?.phone || titleOf(deal);
  const helper = deal.assignee?.full_name;
  const lost = deal.status === "lost";
  const Mark = lost ? X : deal.status === "won" ? Check : null;

  return (
    <button
      type="button"
      data-deal={isOverlay ? undefined : deal.id}
      onClick={(e) => {
        // `onClick` still fires after a non-drag tap because the PointerSensor
        // requires 5px movement before it counts as a drag.
        if (isOverlay) return;
        e.stopPropagation();
        onOpen(deal);
      }}
      className={cn(
        "block w-full cursor-pointer rounded-xl py-2 pl-3 text-left text-sm transition-[background-color,opacity] duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none @max-[8.5rem]:text-[13px]",
        isOverlay ? "bg-popover shadow-xl ring-1 ring-(--rim-2)" : "hover:bg-(--fill-2)",
        full ? "pr-3" : "pr-1",
        lit && "bg-(--fill-2)",
        dim && "opacity-35",
        lost && !dim && "text-(--ink-2)",
      )}
    >
      <span className="flex items-start gap-2">
        {Mark ? (
          <span title={t(lost ? "lost" : "won")} className={cn("-mx-0.75 mt-0.75 shrink-0", lost ? "text-(--ink-2)" : "text-primary")}>
            <Mark aria-hidden className="size-3.5" strokeWidth={2.5} />
            <span className="sr-only">{t(lost ? "lost" : "won")}</span>
          </span>
        ) : (
          <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", stopped ? "ring-[1.5px] ring-muted-foreground ring-inset" : "bg-primary")} />
        )}
        <span className="line-clamp-2 min-w-0 flex-1 break-words" title={person}>
          <span className="@max-[8.5rem]:hidden">{person}</span>
          <span className="hidden @max-[8.5rem]:inline">{shortName(person)}</span>
        </span>
        {helper && (
          <span title={helper} className="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--fill-2) text-[10px] text-(--ink-2) @max-[8.5rem]:hidden">
            {initialsOf(helper)}
          </span>
        )}
      </span>
      {/* A finger can't point: there it is always said. */}
      <span className={cn("mt-0.5 ml-4 text-xs text-(--ink-2)", full || lost ? "block" : "hidden pointer-coarse:block")}>
        <DealFacts brief deal={deal} file={file} now={now} away={away} />
      </span>
    </button>
  );
}
