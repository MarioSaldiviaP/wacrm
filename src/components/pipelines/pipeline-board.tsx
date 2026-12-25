"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";

import type { AgentWork } from "@/components/stream/agent-node";
import { useOwnMedium, useWaysIn } from "@/components/stream/origins";
import { ProcessMap } from "@/components/stream/process-map";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import type { ClientFile } from "@/lib/clients/file";
import { formatCurrencyShort } from "@/lib/currency";
import { sourcesOf, type Origin, type Share } from "@/lib/engine/origin";
import { isAsideStage, lastTouch, pathFunnel } from "@/lib/pipeline-path";
import { OUT, paceOf, type Traveler } from "@/lib/stream";
import { cn } from "@/lib/utils";
import type { Deal, PipelineStage } from "@/types";
import { DealCard, DealFacts, titleOf } from "./deal-card";

interface PipelineBoardProps {
  stages: PipelineStage[];
  deals: Deal[];
  /** Of those, the ones nobody takes forward. */
  stopped: ReadonlySet<string>;
  /** The deals to bring forward, when a figure was picked. */
  focus: ReadonlySet<string> | null;
  /** What is known about each contact, by id. */
  files: ReadonlyMap<string, ClientFile>;
  /** What brought each contact in, by id. */
  origins: ReadonlyMap<string, Origin>;
  /** What the agent has done, null while it loads. */
  agent: AgentWork | null;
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

/** How many of a stage show before asking for the rest. */
const SHOWN = 3;

// The pointer says where a card falls; the keyboard has none, so corners do.
const collide: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length ? under : closestCorners(args);
};

/**
 * The pipeline as one object: what brings people in, the agent that
 * attends them, the stages they go through and, under each one, who is
 * there. Those who left the path fall from the agent. Touching somebody
 * shows them everywhere.
 */
export function PipelineBoard({
  stages,
  deals,
  stopped,
  focus,
  files,
  origins,
  agent,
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
    // Whoever moved last goes first. Lost deals stay readable, after the ones still on their way.
    const ordered = [...deals].sort((a, b) => Number(a.status === "lost") - Number(b.status === "lost") || lastTouch(b) - lastTouch(a));
    for (const deal of ordered) map.get(deal.stage_id)?.push(deal);
    return map;
  }, [sorted, deals]);

  const [own, setOwn] = useOwnMedium();
  // In the order of the cards, so each line falls on its own.
  const { people, sources } = useMemo(() => {
    const from = (d?: Deal) => (d?.contact_id ? origins.get(d.contact_id) : undefined);
    const byId = new Map(deals.map((d) => [d.id, d]));
    const alive = (stage: PipelineStage) => (byStage.get(stage.id) ?? []).filter((d) => d.status !== "lost");
    const here = path.map(alive);
    const sources = sourcesOf(path.map((_, i) => ({ reached: reached[i].ids, here: here[i].map((d) => d.id) })), (id) => from(byId.get(id)), own);
    const travels = (at: number) => (d: Deal): Traveler => ({
      id: d.id,
      name: d.contact?.name || titleOf(d),
      at,
      // Whoever left the path isn't going anywhere, however recent it is.
      moving: at !== OUT && !stopped.has(d.id),
      pace: paceOf(new Date(lastTouch(d)).toISOString(), now),
      medium: from(d)?.key,
    });
    return { people: [...here.flatMap((there, at) => there.map(travels(at))), ...aside.flatMap(alive).map(travels(OUT))], sources };
  }, [byStage, path, aside, reached, deals, stopped, origins, own, now]);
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

  const open = aside.find((s) => s.id === openStageId);
  const originOf = (deal: Deal) => (deal.contact_id ? origins.get(deal.contact_id) : undefined);
  const worth = (stageId: string, from?: Share) =>
    (byStage.get(stageId) ?? []).reduce((sum, d) => {
      const medium = originOf(d)?.key;
      return d.status === "lost" || (from && !(medium && from.media.includes(medium))) ? sum : sum + Number(d.value || 0);
    }, 0);
  const fileOf = (deal: Deal) => (deal.contact_id ? files.get(deal.contact_id) : undefined);
  const card = (deal: Deal) => (
    <DraggableDealCard
      key={deal.id}
      deal={deal}
      file={fileOf(deal)}
      now={now}
      full={deal.stage_id === open?.id}
      stopped={stopped.has(deal.id)}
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
      <ProcessMap
        className="h-64 sm:h-[clamp(16rem,38dvh,26rem)]"
        min="6.75rem"
        agent={agent}
        ways={ways}
        came={reached[0]?.count}
        own={own}
        onOwn={setOwn}
        onFrom={setGroup}
        stages={path.map((stage, i) => ({
          key: stage.id,
          name: stage.name,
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
          return deal && <DealFacts deal={deal} file={fileOf(deal)} origin={originOf(deal)} now={now} />;
        }}
        out={
          aside.length > 0 && (
            <ul aria-label={t("aside")} className="pt-2 max-sm:pt-4">
              {aside.map((stage) => {
                const there = byStage.get(stage.id) ?? [];
                return (
                  <AsideStage
                    key={stage.id}
                    stage={stage}
                    count={there.length}
                    lit={stage.id === litStageId}
                    open={stage.id === openStageId}
                    onOpen={() => onStage(stage.id)}
                    onLit={(on) => setLit(on && there.length ? new Set(there.map((d) => d.id)) : null)}
                  />
                );
              })}
            </ul>
          )
        }
      >
        {path.map((stage) => (
          <StageColumn key={stage.id} stage={stage} lit={stage.id === litStageId} full={!!focus} onAdd={() => onAddDeal(stage.id)}>
            {(byStage.get(stage.id) ?? []).map(card)}
          </StageColumn>
        ))}
      </ProcessMap>

      {open && (
        <AsidePeople key={open.id} stage={open} onClose={() => onStage(open.id)}>
          {(byStage.get(open.id) ?? []).map(card)}
        </AsidePeople>
      )}

      <DragOverlay dropAnimation={{ duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
        {activeDeal ? (
          <DealCard
            deal={activeDeal}
            now={now}
            stopped={stopped.has(activeDeal.id)}
            onEdit={() => {}}
            isOverlay
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

const SMALL = "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-(--ink-2) transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

function StageColumn({ stage, lit, full, onAdd, children }: { stage: PipelineStage; lit: boolean; /** Everybody shows: some of them were picked. */ full: boolean; onAdd: () => void; children: ReactNode[] }) {
  const t = useTranslations("Pipelines.board");
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const [all, setAll] = useState(false);
  const more = children.length - SHOWN;
  return (
    <div
      ref={setNodeRef}
      id={`stage-${stage.id}`}
      className={cn("group/column @container flex min-h-32 min-w-0 flex-col rounded-xl transition-colors", isOver && "bg-primary/8", lit && "stage-lit")}
    >
      {/* One more takes as much room as saying so. */}
      {full || all || more < 2 ? children : children.slice(0, SHOWN)}
      {more > 1 && !full && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn(SMALL, "pl-7")}>
          {all ? t("less") : t("more", { count: more })}
        </button>
      )}
      <button type="button" onClick={onAdd} className={cn(SMALL, "opacity-0 group-hover/column:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100")}>
        <Plus className="-ml-0.5 size-3" aria-hidden />
        {t("addDeal")}
      </button>
    </div>
  );
}

/** A stage off the path: cold, discarded, to win back. It takes deals and keeps out of the way. */
function AsideStage({
  stage,
  count,
  lit,
  open,
  onOpen,
  onLit,
}: {
  stage: PipelineStage;
  count: number;
  lit: boolean;
  open: boolean;
  onOpen: () => void;
  onLit: (on: boolean) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  return (
    <li ref={setNodeRef} id={`stage-${stage.id}`} className={cn("rounded-xl transition-colors", isOver && "bg-primary/8", lit && "stage-lit")}>
      {/* How many, right under the lines that fall there. */}
      <button
        type="button"
        aria-expanded={open}
        disabled={!count}
        onClick={onOpen}
        onPointerEnter={() => onLit(true)}
        onPointerLeave={() => onLit(false)}
        onFocus={() => onLit(true)}
        onBlur={() => onLit(false)}
        className={cn(
          "grid w-full grid-cols-[1fr_calc(var(--lead)*0.4)] items-center rounded-xl py-1.5 text-sm transition-colors enabled:hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:flex max-sm:gap-3 max-sm:px-3",
          open && "bg-(--fill-2)",
        )}
      >
        <span className="truncate text-right text-(--ink-2) max-sm:text-left">{stage.name}</span>
        <span className={cn("text-center tabular-nums max-sm:ml-auto", !count && "text-(--ink-3)")}>{count}</span>
      </button>
    </li>
  );
}

/** Who is in one of those: they can be dragged back to the path from here. */
function AsidePeople({ stage, onClose, children }: { stage: PipelineStage; onClose: () => void; children: ReactNode[] }) {
  const t = useTranslations("Pipelines.people");
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), []);
  return (
    <section ref={ref} aria-label={stage.name} className="rise mt-6 scroll-mb-6">
      <div className="mb-2 flex items-center gap-2 px-3">
        <h2 className="text-sm font-medium">{stage.name}</h2>
        <span className="text-sm text-(--ink-2) tabular-nums">{children.length}</span>
        <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={onClose} aria-label={t("close")} title={t("close")}>
          <X />
        </Button>
      </div>
      <div className="grid gap-x-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
    </section>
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
      onFocus={() => onLit(true)}
      onBlur={() => onLit(false)}
      style={{ opacity: isDragging ? 0.3 : 1, touchAction: "none" }}
    >
      <DealCard {...card} />
    </div>
  );
}
