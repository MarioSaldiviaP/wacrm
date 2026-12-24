"use client";

import { ArrowRight, Check, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { initialsOf } from "@/components/dashboard/initials";
import { CameFrom } from "@/components/stream/origins";
import { nextMove, type ClientFile } from "@/lib/clients/file";
import { formatCurrency, formatCurrencyShort } from "@/lib/currency";
import type { Origin } from "@/lib/engine/origin";
import { cn, shortAge } from "@/lib/utils";
import type { Deal } from "@/types";

/** What is being sold, without repeating who to. */
export function titleOf(deal: Deal) {
  const name = deal.contact?.name;
  return name && deal.title.endsWith(` · ${name}`) ? deal.title.slice(0, -name.length - 3) : deal.title;
}

/**
 * Somebody on their way: who, what for, what comes next and since when.
 * The mark is the end of their line in the current above: full if they
 * move, hollow if nobody touched them in a week.
 */
export function DealCard({
  deal,
  file,
  origin,
  now,
  stopped,
  dim = false,
  lit = false,
  onEdit,
  isOverlay,
}: {
  deal: Deal;
  file?: ClientFile;
  /** What brought them in. */
  origin?: Origin;
  now: number;
  stopped: boolean;
  dim?: boolean;
  lit?: boolean;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
}) {
  const t = useTranslations("Pipelines.card");
  const format = useFormatter();
  const person = deal.contact?.name || deal.contact?.phone;
  const title = titleOf(deal);
  const next = deal.status === "open" && file ? nextMove(file, now) : null;
  const quoted = next?.kind === "waiting" || next?.kind === "said";
  const helper = deal.assignee?.full_name;
  const lost = deal.status === "lost";
  const touched = new Date(deal.updated_at ?? deal.created_at);

  return (
    <button
      type="button"
      onClick={(e) => {
        // `onClick` still fires after a non-drag tap because the PointerSensor
        // requires 5px movement before it counts as a drag.
        if (isOverlay) return;
        e.stopPropagation();
        onEdit(deal);
      }}
      className={cn(
        "block w-full cursor-pointer rounded-[13px] px-2.5 py-2.5 text-left transition-[background-color,opacity,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        isOverlay ? "bg-card-2 shadow-xl ring-1 ring-primary" : "bg-card-2/60 hover:bg-muted",
        lit && "bg-muted ring-1 ring-primary",
        dim && "opacity-35",
        lost && !dim && "opacity-60",
      )}
    >
      <span className="flex items-start gap-2">
        <span
          aria-hidden
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", lost ? "bg-border" : stopped ? "ring-[1.5px] ring-muted-foreground ring-inset" : "bg-primary")}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-snug font-medium">{person || title}</span>
          {person && <span className="line-clamp-2 text-xs text-muted-foreground">{title}</span>}
        </span>
        {helper && (
          <span title={helper} className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
            {initialsOf(helper)}
          </span>
        )}
      </span>
      {next && (
        <span className="mt-1.5 flex items-start gap-1.5 pl-4 text-xs text-foreground/85">
          {!quoted && <ArrowRight aria-hidden className="mt-0.5 size-3 shrink-0 text-primary" />}
          <span className="line-clamp-2">{quoted ? `«${next.text}»` : next.text}</span>
        </span>
      )}
      {deal.lost_reason && deal.status !== "won" && (
        <span className="mt-1.5 block truncate pl-4 text-xs text-muted-foreground">
          {t(lost ? "why" : "holdsBack")} <span className="font-medium text-foreground/85">{deal.lost_reason}</span>
        </span>
      )}
      <span className="mt-1.5 flex items-center justify-between gap-2 pl-4 text-xs text-muted-foreground tabular-nums">
        <span className="truncate font-medium text-foreground/85" title={Number(deal.value) > 0 ? formatCurrency(deal.value, deal.currency) : undefined}>
          {Number(deal.value) > 0 && formatCurrencyShort(deal.value, deal.currency)}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {origin && <CameFrom origin={origin} bare />}
          {deal.status === "open" ? (
            <span title={format.relativeTime(touched, new Date(now))}>
              {shortAge(touched, now)}
            </span>
          ) : (
            <span title={`${t(lost ? "lost" : "won")} · ${format.relativeTime(touched, new Date(now))}`}>
              {lost ? <X aria-hidden className="size-3.5" /> : <Check aria-hidden className="size-3.5 text-primary" />}
              <span className="sr-only">{t(lost ? "lost" : "won")}</span>
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
