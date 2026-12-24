"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  pointerWithin,
  closestCorners,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { ChevronDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { useOwnMedium, useWaysIn } from "@/components/stream/origins";
import { ProcessMap } from "@/components/stream/process-map";
import { StreamLegend } from "@/components/stream/stream-legend";
import { useAuth } from "@/hooks/use-auth";
import type { ClientFile } from "@/lib/clients/file";
import { formatCurrencyShort } from "@/lib/currency";
import { sourcesOf, type Origin, type Share } from "@/lib/engine/origin";
import { isAsideStage, pathFunnel } from "@/lib/pipeline-path";
import { paceOf, perLine, STOPPED_MS, type Traveler } from "@/lib/stream";
import { cn } from "@/lib/utils";
import type { Deal, PipelineStage } from "@/types";
import { DealCard, titleOf } from "./deal-card";

interface PipelineBoardProps {
  stages: PipelineStage[];
  deals: Deal[];
  /** The deals to bring forward, when a figure was picked. */
  focus: ReadonlySet<string> | null;
  /** What is known about each contact, by id. */
  files: ReadonlyMap<string, ClientFile>;
  /** What brought each contact in, by id. */
  origins: ReadonlyMap<string, Origin>;
  now: number;
  onDealMoved: (dealId: string, newStageId: string) => void;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
  /** The stage whose people are open, and the way to open another. */
  openStageId: string | null;
  onStage: (stageId: string) => void;
  /** The column just asked for, lit for a moment. */
  litStageId?: string | null;
}

/** Open deals nobody touched in a week. Won ones arrived. */
export const isStopped = (d: Deal, now: number) =>
  d.status === "open" && now - Date.parse(d.updated_at ?? d.created_at) > STOPPED_MS;

// The pointer says where a card falls; the keyboard has none, so corners do.
const collide: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length ? under : closestCorners(args);
};

/**
 * The pipeline as one object: the current on top, and under each of its
 * stages the deals that are there. Touching one shows it in the other.
 */
export function PipelineBoard({
  stages,
  deals,
  focus,
  files,
  origins,
  now,
  onDealMoved,
  onAddDeal,
  onEditDeal,
  openStageId,
  onStage,
  litStageId,
}: PipelineBoardProps) {
  const t = useTranslations("Pipelines.board");
  const tStream = useTranslations("Stream");
  const { defaultCurrency } = useAuth();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [lit, setLit] = useState<ReadonlySet<string> | null>(null);
  // Who came in the way being looked at.
  const [group, setGroup] = useState<ReadonlySet<string> | null>(null);

  const sorted = useMemo(() => [...stages].sort((a, b) => a.position - b.position), [stages]);
  const path = useMemo(() => sorted.filter((s) => !isAsideStage(s.name)), [sorted]);
  const aside = useMemo(() => sorted.filter((s) => isAsideStage(s.name)), [sorted]);
  const reached = useMemo(() => pathFunnel(sorted, deals), [sorted, deals]);

  const byStage = useMemo(() => {
    const map = new Map<string, Deal[]>(sorted.map((s) => [s.id, []]));
    // Lost deals stay readable, after the ones still on their way.
    const ordered = [...deals].sort((a, b) => Number(a.status === "lost") - Number(b.status === "lost"));
    for (const deal of ordered) map.get(deal.stage_id)?.push(deal);
    return map;
  }, [sorted, deals]);

  const [own, setOwn] = useOwnMedium();
  // In the order of the cards, so each line falls on its own.
  const { people, sources } = useMemo(() => {
    const from = new Map(deals.map((d) => [d.id, d.contact_id ? origins.get(d.contact_id) : undefined]));
    const here = path.map((stage) => (byStage.get(stage.id) ?? []).filter((d) => d.status !== "lost"));
    const sources = sourcesOf(path.map((_, i) => ({ reached: reached[i].ids, here: here[i].map((d) => d.id) })), (id) => from.get(id), own);
    const people = here.flatMap((there, at) =>
      there.map((d): Traveler => {
        const medium = from.get(d.id)?.key;
        const way = sources.findIndex((s) => medium && s.media.includes(medium));
        return {
          id: d.id,
          name: d.contact?.name || titleOf(d),
          at,
          moving: !isStopped(d, now),
          pace: paceOf(d.updated_at ?? d.created_at, now),
          from: way < 0 ? undefined : way,
          medium,
        };
      }),
    );
    return { people, sources };
  }, [byStage, path, reached, deals, origins, own, now]);
  const ways = useWaysIn(sources);

  const sensors = useSensors(
    // 5px activation distance avoids clicks being interpreted as drags.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Keyboard drag support: focus a card, Space to pick up, arrows to move,
    // Space to drop, Escape to cancel.
    useSensor(KeyboardSensor),
  );
  const activeDeal = deals.find((d) => d.id === activeDealId) ?? null;

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveDealId(null);
    if (!over) return;
    const target = String(over.id);
    const deal = deals.find((d) => d.id === String(active.id));
    if (!deal || deal.stage_id === target || !sorted.some((s) => s.id === target)) return;
    onDealMoved(deal.id, target);
  }

  const originOf = (deal: Deal) => (deal.contact_id ? origins.get(deal.contact_id) : undefined);
  const worth = (stageId: string, from?: Share) =>
    (byStage.get(stageId) ?? []).reduce((sum, d) => {
      const medium = originOf(d)?.key;
      return d.status === "lost" || (from && !(medium && from.media.includes(medium))) ? sum : sum + Number(d.value || 0);
    }, 0);
  const card = (deal: Deal) => (
    <DraggableDealCard
      key={deal.id}
      deal={deal}
      file={deal.contact_id ? files.get(deal.contact_id) : undefined}
      now={now}
      origin={originOf(deal)}
      stopped={isStopped(deal, now)}
      dim={(!!focus && !focus.has(deal.id)) || (!!group && !group.has(deal.id))}
      lit={lit?.size === 1 && lit.has(deal.id)}
      onEdit={onEditDeal}
      onLit={(on) => setLit(on ? new Set([deal.id]) : null)}
    />
  );
  const dealOf = (id: string) => deals.find((d) => d.id === id);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collide}
      onDragStart={(e: DragStartEvent) => setActiveDealId(String(e.active.id))}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveDealId(null)}
    >
      <section className="rise overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        <ProcessMap
          min="11rem"
          ways={ways}
          own={own}
          onOwn={setOwn}
          onFrom={setGroup}
          stages={path.map((stage, i) => ({
            key: stage.id,
            name: stage.name,
            share: reached[0].count ? reached[i].count / reached[0].count : 0,
            note: (from) => {
              const [count, all] = from ? [from.reached[i], from.count] : [reached[i].count, reached[0].count];
              const money = worth(stage.id, from);
              return [
                i > 0 && all > 0 && tStream("reached", { percent: Math.round((count / all) * 100) }),
                money > 0 && formatCurrencyShort(money, defaultCurrency),
              ].filter(Boolean).join(" · ");
            },
            open: stage.id === openStageId,
            // The last one is where people are customers: they have their own page.
            href: i === path.length - 1 && path.length > 1 ? "/customers" : undefined,
            onSelect: () => onStage(stage.id),
          }))}
          people={people}
          lit={lit ?? focus}
          onLit={setLit}
          onPick={(id) => {
            const deal = dealOf(id);
            if (deal) onEditDeal(deal);
          }}
          tell={(id) => {
            const deal = dealOf(id);
            return deal && titleOf(deal);
          }}
        >
          {path.map((stage) => (
            <StageColumn key={stage.id} stage={stage} lit={stage.id === litStageId} onAdd={() => onAddDeal(stage.id)}>
              {(byStage.get(stage.id) ?? []).map(card)}
            </StageColumn>
          ))}
        </ProcessMap>
        <StreamLegend className="px-4 pt-1 pb-4" each={perLine(people.length)} />
      </section>

      {aside.length > 0 && (
        <section className="mt-3 flex flex-wrap items-start gap-x-3 gap-y-2" aria-label={t("aside")}>
          <h2 className="py-2.5 pr-2 text-xs text-muted-foreground">{t("aside")}</h2>
          {aside.map((stage) => (
            <AsideStage key={stage.id} stage={stage} count={byStage.get(stage.id)?.length ?? 0} lit={stage.id === litStageId}>
              {(byStage.get(stage.id) ?? []).map(card)}
            </AsideStage>
          ))}
        </section>
      )}

      <DragOverlay dropAnimation={{ duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
        {activeDeal ? (
          <DealCard
            deal={activeDeal}
            file={activeDeal.contact_id ? files.get(activeDeal.contact_id) : undefined}
            now={now}
            stopped={isStopped(activeDeal, now)}
            onEdit={() => {}}
            isOverlay
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function StageColumn({ stage, lit, onAdd, children }: { stage: PipelineStage; lit: boolean; onAdd: () => void; children: ReactNode[] }) {
  const t = useTranslations("Pipelines.board");
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  return (
    <div
      ref={setNodeRef}
      id={`stage-${stage.id}`}
      className={cn(
        "flex min-h-40 min-w-0 flex-col gap-1 p-2 transition-colors",
        isOver && "bg-primary/8",
        lit && "stage-lit rounded-lg",
      )}
    >
      {children}
      <button
        type="button"
        onClick={onAdd}
        className="mt-auto flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Plus className="size-3.5" aria-hidden />
        {t("addDeal")}
      </button>
    </div>
  );
}

/** A stage off the path: cold, discarded, to win back. It takes deals and keeps out of the way. */
function AsideStage({ stage, count, lit, children }: { stage: PipelineStage; count: number; lit: boolean; children: ReactNode[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const [picked, setPicked] = useState(false);
  const open = (picked || lit) && count > 0;
  return (
    <div
      ref={setNodeRef}
      id={`stage-${stage.id}`}
      className={cn("rounded-lg bg-card ring-1 ring-foreground/10 transition-colors", open && "w-full", isOver && "bg-primary/8 ring-primary", lit && "stage-lit")}
    >
      <button
        type="button"
        aria-expanded={open}
        disabled={!count}
        onClick={() => setPicked(!open)}
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="font-medium">{stage.name}</span>
        <span className="text-muted-foreground tabular-nums">{count}</span>
        {count > 0 && <ChevronDown aria-hidden className={cn("ml-auto size-4 text-muted-foreground transition-transform", open && "rotate-180")} />}
      </button>
      {open && <div className="grid gap-1 p-2 pt-0 sm:grid-cols-2 lg:grid-cols-4">{children}</div>}
    </div>
  );
}

function DraggableDealCard(props: Omit<Parameters<typeof DealCard>[0], "isOverlay"> & { onLit: (on: boolean) => void }) {
  const { onLit, ...card } = props;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.deal.id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onPointerEnter={() => onLit(true)}
      onPointerLeave={() => onLit(false)}
      style={{ opacity: isDragging ? 0.3 : 1, touchAction: "none" }}
    >
      <DealCard {...card} />
    </div>
  );
}
