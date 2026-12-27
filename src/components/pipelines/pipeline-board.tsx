"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { Plus, Radio, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { useThread, type Who } from "@/components/clients/client-thread";
import type { AgentWork } from "@/components/stream/agent-node";
import { useOwnMedium, useWaysIn, wayOf } from "@/components/stream/origins";
import { ProcessMap } from "@/components/stream/process-map";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useSettled } from "@/hooks/use-settled";
import { arrivedAt, type ClientFile } from "@/lib/clients/file";
import { formatCurrencyShort } from "@/lib/currency";
import { sourcesOf, type Origin, type Share, type WayKey } from "@/lib/engine/origin";
import { arrivals, isAsideStage, lastTouch, pathFunnel } from "@/lib/pipeline-path";
import { OUT, paceOf, type Traveler } from "@/lib/stream";
import { cn } from "@/lib/utils";
import type { Deal, PipelineStage } from "@/types";
import { DealCard, DealFacts, titleOf } from "./deal-card";
import { startsAt, type StageStart } from "./stage-people";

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
  /** Whose line is open; null, everybody's. */
  openDeal: Deal | null;
  onOpenDeal: (deal: Deal | null) => void;
  onEditDeal: (deal: Deal) => void;
  /** Something changed in what is known about them. */
  onChanged: () => void;
  /** A deal's data, open: inside the same module, never over it. */
  form?: ReactNode;
  /** The stage whose people are open, and the way to open another or none. */
  openStageId: string | null;
  onStage: (stageId: string | null) => void;
  /** The column just asked for, lit for a moment. */
  litStageId?: string | null;
  /** The automations that getting to a stage starts. */
  starts: StageStart[];
}

const KEYS = { start: ["Space"], cancel: ["Escape"], end: ["Space"] };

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
 * there. Those who left the path fall from the agent. Pointing at somebody
 * shows them everywhere; touching them opens their line, right there: the
 * others step back and theirs becomes everything that happened with them.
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
  openDeal,
  onOpenDeal,
  onEditDeal,
  onChanged,
  form,
  openStageId,
  onStage,
  litStageId,
  starts,
}: PipelineBoardProps) {
  const t = useTranslations("Pipelines.board");
  const tStream = useTranslations("Stream");
  const { defaultCurrency } = useAuth();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [lit, light] = useState<ReadonlySet<string> | null>(null);
  const setLit = useSettled(light);
  // Who came in the way being looked at, and the one that is open.
  const [group, setGroup] = useState<ReadonlySet<string> | null>(null);
  const [from, setFrom] = useState<WayKey | null>(null);

  const sorted = useMemo(() => [...stages].sort((a, b) => a.position - b.position), [stages]);
  const path = useMemo(() => sorted.filter((s) => !isAsideStage(s)), [sorted]);
  const aside = useMemo(() => sorted.filter(isAsideStage), [sorted]);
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
    // Space to drop, Escape to cancel. Enter opens it, as everywhere.
    useSensor(KeyboardSensor, { keyboardCodes: KEYS }),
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

  const dealOf = (id: string) => deals.find((d) => d.id === id);
  const nameOf = (id: string | number) => {
    const deal = dealOf(String(id));
    return deal ? deal.contact?.name || titleOf(deal) : "";
  };
  const stageName = (id: string | number) => sorted.find((s) => s.id === String(id))?.name ?? "";
  const originOf = (deal: Deal) => (deal.contact_id ? origins.get(deal.contact_id) : undefined);
  const fileOf = (deal: Deal) => (deal.contact_id ? files.get(deal.contact_id) : undefined);

  // Whose line is open, and everybody else in the order they are listed.
  const who = useMemo<Who | null>(() => {
    const file = openDeal?.contact_id ? files.get(openDeal.contact_id) : undefined;
    if (!openDeal || !file) return null;
    const away = sorted.some((s) => s.id === openDeal.stage_id && isAsideStage(s));
    return { file, stages, deal: openDeal, stopped: openDeal.status === "lost" || away || stopped.has(openDeal.id), origin: origins.get(file.id) };
  }, [openDeal, files, origins, sorted, stages, stopped]);
  const inOrder = useMemo(() => sorted.flatMap((s) => (byStage.get(s.id) ?? []).filter((d) => d.contact_id)), [sorted, byStage]);
  const step = useCallback(
    (by: 1 | -1) => {
      const at = inOrder.findIndex((d) => d.id === openDeal?.id);
      if (at >= 0) onOpenDeal(inOrder[(at + by + inOrder.length) % inOrder.length]);
    },
    [inOrder, openDeal, onOpenDeal],
  );
  const back = useCallback(() => {
    setLit(null);
    onOpenDeal(null);
  }, [onOpenDeal, setLit]);
  // Closed, the hand is where it was: on them.
  const left = useRef<string | null>(null);
  useEffect(() => {
    if (openDeal) left.current = openDeal.id;
    else if (left.current) {
      document.querySelector<HTMLElement>(`[data-deal="${left.current}"]`)?.focus({ preventScroll: true });
      left.current = null;
    }
  }, [openDeal]);
  const thread = useThread(who, {
    now,
    onClose: back,
    onStep: step,
    onEdit: () => openDeal && onEditDeal(openDeal),
    editing: !!form,
    onChanged,
  });

  // A way in opens like a line does: straight to them when it is one person, their list when they are more.
  const cameBy = (key: WayKey | null) => {
    const media: string[] = wayOf(ways, key)?.media ?? [];
    return inOrder.filter((d) => d.status !== "lost" && media.includes(originOf(d)?.key ?? ""));
  };
  const arrived = cameBy(from);
  const leave = () => {
    setFrom(null);
    setGroup(null);
  };
  const choose = (key: WayKey | null) => {
    const them = cameBy(key);
    if (them.length === 1) return onOpenDeal(them[0]);
    if (key) onStage(null);
    setFrom(key);
  };

  const open = aside.find((s) => s.id === openStageId);
  // Whoever said no stays in the column they said it in, and counts as out of the way all the same.
  const lost = path.flatMap((s) => (byStage.get(s.id) ?? []).filter((d) => d.status === "lost"));
  const out = openStageId === "lost" ? lost : openStageId === "out" ? [...aside.flatMap((s) => byStage.get(s.id) ?? []), ...lost] : [];
  const worth = (stageId: string, from?: Share) =>
    (byStage.get(stageId) ?? []).reduce((sum, d) => {
      const medium = originOf(d)?.key;
      return d.status === "lost" || (from && !(medium && from.media.includes(medium))) ? sum : sum + Number(d.value || 0);
    }, 0);
  const isAway = (deal: Deal) => aside.some((s) => s.id === deal.stage_id);
  const facts = (deal: Deal) => ({
    deal,
    file: fileOf(deal),
    now,
    // Set aside is not on the move either.
    stopped: stopped.has(deal.id) || isAway(deal),
    away: isAway(deal),
    lit: lit?.size === 1 && lit.has(deal.id),
    onOpen: onOpenDeal,
  });
  const card = (deal: Deal) => (
    <DraggableDealCard
      key={deal.id}
      {...facts(deal)}
      full={deal.stage_id === open?.id}
      dim={(!!focus && !focus.has(deal.id)) || (!!group && !group.has(deal.id))}
      onLit={(on) => setLit(on ? new Set([deal.id]) : null)}
    />
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collide}
      onDragStart={(e: DragStartEvent) => setActiveDealId(String(e.active.id))}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveDealId(null)}
      accessibility={{
        screenReaderInstructions: { draggable: t("drag.how") },
        announcements: {
          onDragStart: ({ active }) => t("drag.up", { name: nameOf(active.id) }),
          onDragOver: ({ over }) => (over ? t("drag.over", { stage: stageName(over.id) }) : undefined),
          onDragEnd: ({ active, over }) => (over ? t("drag.down", { name: nameOf(active.id), stage: stageName(over.id) }) : t("drag.cancel")),
          onDragCancel: () => t("drag.cancel"),
        },
      }}
    >
      <section className="rounded-xl bg-card p-3 sm:px-5 sm:py-4">
        {thread?.head}
        {form && <div className="px-1 pb-4">{form}</div>}
        <ProcessMap
          {...(thread?.map ?? {
            className: "h-64 pointer-coarse:max-sm:h-78 sm:h-[clamp(16rem,38dvh,26rem)]",
            min: "6.75rem",
            agent,
            ways,
            came: reached[0]?.count,
            own,
            onOwn: setOwn,
            onFrom: setGroup,
            chosen: [from, choose],
            stages: path.map((stage, i) => ({
              key: stage.id,
              name: stage.name,
              note: (of) => {
                const [count, all] = of ? [of.reached[i], of.count] : [reached[i].count, reached[0].count];
                const money = worth(stage.id, of);
                return [
                  i > 0 && all > 0 && tStream("reached", { percent: Math.round((count / all) * 100) }),
                  money > 0 && formatCurrencyShort(money, defaultCurrency),
                ].filter(Boolean).join(" · ");
              },
              sets: startsAt(starts, stage).map((a) => a.name).join(" · ") || undefined,
              open: stage.id === openStageId,
              // Whoever already bought has their own page.
              href: reached[i].customers ? "/customers" : undefined,
              onSelect: () => {
                leave();
                onStage(stage.id);
              },
            })),
            people,
            // Until their line is known, it is the one in front.
            lit: who && openDeal ? new Set([openDeal.id]) : (lit ?? focus),
            onLit: setLit,
            onPick: (id) => {
              const deal = dealOf(id);
              if (deal) onOpenDeal(deal);
            },
            tell: (id) => {
              const deal = dealOf(id);
              return deal && !who && <DealFacts deal={deal} file={fileOf(deal)} origin={originOf(deal)} now={now} away={isAway(deal)} />;
            },
            // A filter that leaves one is not somebody in front.
            went: (lit || who) ? (id) => {
              const deal = dealOf(id);
              const came = arrivals(path, deal?.moves ?? []);
              return path.map((stage, i) => {
                const move = came.get(i);
                return move && arrivedAt(stage, move, (deal && fileOf(deal)?.care_items) ?? []);
              });
            } : undefined,
            out: (aside.length > 0 || lost.length > 0) && (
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
                      onOpen={() => {
                        leave();
                        onStage(stage.id);
                      }}
                      onLit={(on) => setLit(on && there.length ? new Set(there.map((d) => d.id)) : null)}
                    />
                  );
                })}
                {lost.length > 0 && (
                  <li>
                    <button
                      type="button"
                      aria-expanded={openStageId === "lost"}
                      onClick={() => {
                        leave();
                        onStage("lost");
                      }}
                      className={cn(ASIDE, openStageId === "lost" && "bg-(--fill-2)")}
                    >
                      <span className="truncate text-right text-(--ink-2) max-sm:text-left">{t("said")}</span>
                      <span className="text-center tabular-nums max-sm:ml-auto">{lost.length}</span>
                    </button>
                  </li>
                )}
              </ul>
            ),
            children: path.map((stage) => (
              <StageColumn key={stage.id} stage={stage} lit={stage.id === litStageId} full={!!focus} onAdd={() => onAddDeal(stage.id)}>
                {(byStage.get(stage.id) ?? []).map(card)}
              </StageColumn>
            )),
          })}
        />
      </section>

      {thread?.below}
      {!who && open && (
        <SomePeople key={open.id} name={open.name} stageId={open.id} onClose={() => onStage(null)}>
          {(byStage.get(open.id) ?? []).map(card)}
        </SomePeople>
      )}
      {!who && out.length > 0 && (
        <SomePeople key={openStageId} name={t(openStageId === "out" ? "aside" : "said")} onClose={() => onStage(null)}>
          {out.map((deal) => <DealCard key={deal.id} {...facts(deal)} full />)}
        </SomePeople>
      )}
      {!who && arrived.length > 0 && (
        <SomePeople key={from} name={wayOf(ways, from)!.name} onClose={leave}>
          {arrived.map((deal) => <DealCard key={deal.id} {...facts(deal)} full />)}
        </SomePeople>
      )}

      <DragOverlay dropAnimation={{ duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
        {activeDeal ? (
          <DealCard
            deal={activeDeal}
            now={now}
            stopped={stopped.has(activeDeal.id)}
            onOpen={() => {}}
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

const ASIDE = "grid w-full grid-cols-[1fr_calc(var(--lead)*0.4)] items-center rounded-xl py-1.5 text-sm transition-colors pointer-coarse:min-h-11 enabled:hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:flex max-sm:gap-3 max-sm:px-3";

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
          ASIDE,
          open && "bg-(--fill-2)",
        )}
      >
        <span className="truncate text-right text-(--ink-2) max-sm:text-left">{stage.name}</span>
        <span className={cn("text-center tabular-nums max-sm:ml-auto", !count && "text-(--ink-3)")}>{count}</span>
      </button>
    </li>
  );
}

/** The people of something that was touched: a stage off the path, from where they can be dragged back to it, or a way in. */
function SomePeople({ name, stageId, onClose, children }: { name: string; stageId?: string; onClose: () => void; children: ReactNode[] }) {
  const t = useTranslations("Pipelines.people");
  const canSend = useCan("send-messages");
  const ref = useRef<HTMLElement>(null);
  useEffect(() => void ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), []);
  return (
    <section ref={ref} aria-label={name} className="rise scroll-mb-6 rounded-xl bg-card p-3 sm:px-5 sm:py-4">
      <div className="mb-2 flex items-center gap-2 px-3">
        <h2 className="text-base font-medium">{name}</h2>
        <span className="text-sm text-(--ink-2) tabular-nums">{children.length}</span>
        {canSend && stageId && (
          <Link href={`/broadcasts/new?stage=${stageId}`} className="pill ml-auto">
            <Radio aria-hidden className="size-3.5" />
            {t("write")}
          </Link>
        )}
        <Button variant="ghost" size="icon-sm" className={cn(!(canSend && stageId) && "ml-auto")} onClick={onClose} aria-label={t("close")} title={t("close")}>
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
      // The card inside is what is pressed: one stop with the keyboard, not two.
      role={undefined}
      tabIndex={-1}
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
