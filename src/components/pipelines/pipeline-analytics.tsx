"use client";

import { useMemo, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { FigureLine } from "@/components/dashboard/stat-tile";
import { useOwnMedium, useWaysIn } from "@/components/stream/origins";
import { FlowFunnel } from "@/components/ui/flow-funnel";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency, formatCurrencyShort } from "@/lib/currency";
import { bestWay, sourcesOf, type Origin, type Share } from "@/lib/engine/origin";
import { asideIds, customerIds, daysIn, isAsideStage, type pathFunnel } from "@/lib/pipeline-path";
import { cn } from "@/lib/utils";
import type { Deal, PipelineStage } from "@/types";

export type DealView = "idle" | "pipelineValue" | "avgDealSize" | "weightedValue" | "wonThisMonth" | "lostThisMonth";

function changedThisMonth(d: Deal) {
  const now = new Date();
  const ts = d.updated_at ?? d.created_at;
  return !!ts && new Date(ts) >= new Date(now.getFullYear(), now.getMonth(), 1);
}

/** Which deals a figure counts. `stopped`: the ones nobody takes forward. */
export function inView(view: DealView, d: Deal, stopped: ReadonlySet<string>, aside: ReadonlySet<string>) {
  if (view === "idle") return stopped.has(d.id);
  if (view === "wonThisMonth") return d.status === "won" && changedThisMonth(d);
  if (view === "lostThisMonth") return d.status === "lost" && changedThisMonth(d);
  // What is already sold, or set aside, is not in play any more.
  return view === "avgDealSize" ? d.status !== "lost" : d.status === "open" && !aside.has(d.stage_id);
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the ones where
 * people have bought, which are 100%. Lost deals excluded; stages outside
 * the path (cold, discarded, to reactivate) weigh nothing.
 */
function computeStageProbability(
  stage: PipelineStage,
  sortedStages: PipelineStage[],
): number {
  const customers = customerIds(sortedStages);
  if (customers.has(stage.id) || sortedStages.length <= 1) return 1;
  const going = sortedStages.filter((s) => !customers.has(s.id));
  const index = going.findIndex((s) => s.id === stage.id);
  return index < 0 ? 0 : 0.1 + (index / Math.max(1, going.length - 1)) * 0.8;
}

/** The figures of a pipeline as one line of text. Picking one brings its deals forward. */
export function PipelineFigures({
  stages,
  deals,
  all,
  stopped,
  view,
  onView,
}: {
  stages: PipelineStage[];
  deals: Deal[];
  /** Everybody's: what happened this month doesn't depend on the period. */
  all: Deal[];
  /** Of those, the ones nobody takes forward. */
  stopped: ReadonlySet<string>;
  /** The figure whose deals are forward, if one was picked. */
  view: DealView | null;
  onView: (view: DealView) => void;
}) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();

  const aside = useMemo(() => asideIds(stages), [stages]);
  const stats = useMemo(() => {
    const active = deals.filter((d) => d.status !== "lost");
    const worth = (list: Deal[]) => list.reduce((sum, d) => sum + Number(d.value || 0), 0);
    const totalValue = worth(active);
    const inPlay = worth(active.filter((d) => d.status === "open" && !aside.has(d.stage_id)));
    const path = [...stages].sort((a, b) => a.position - b.position).filter((s) => !isAsideStage(s));
    const stageById = new Map(path.map((s) => [s.id, s]));
    const weightedValue = active.reduce((sum, d) => {
      const stage = stageById.get(d.stage_id);
      return !stage || d.status === "won" ? sum : sum + Number(d.value || 0) * computeStageProbability(stage, path);
    }, 0);
    return { count: active.length, totalValue, inPlay, weightedValue };
  }, [deals, stages, aside]);

  const count = (key: DealView) => ({ key, text: String((key === "idle" ? deals : all).filter((d) => inView(key, d, stopped, aside)).length), full: undefined });
  const money = (key: DealView, value: number) => ({ key, text: formatCurrencyShort(value, defaultCurrency), full: formatCurrency(value, defaultCurrency) });
  // The funnel says how many there are.
  const figures = [
    count("idle"),
    // Without amounts the money figures only say zero.
    ...(stats.totalValue > 0
      ? [
          money("pipelineValue", stats.inPlay),
          money("weightedValue", stats.weightedValue),
          money("avgDealSize", stats.count ? stats.totalValue / stats.count : 0),
        ]
      : []),
    count("wonThisMonth"),
    count("lostThisMonth"),
  ].filter((f) => f.text !== "0");

  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:flex sm:flex-wrap sm:gap-x-10">
      {figures.map(({ key, text, full }, i) => (
        <button
          key={key}
          type="button"
          aria-pressed={view === key}
          onClick={() => onView(key)}
          title={[full, t(`${key}Tooltip`)].filter(Boolean).join(" · ")}
          style={{ animationDelay: `${i * 40}ms` }}
          className="rise group rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className={cn("block text-sm transition-colors group-hover:text-foreground", view === key ? "text-foreground" : "text-muted-foreground")}>{t(key)}</span>
          <span className="mt-1 block w-fit whitespace-nowrap text-[28px] leading-tight font-light tabular-nums">{text}</span>
          <FigureLine on={view === key} />
        </button>
      ))}
    </div>
  );
}

/** How many deals made it to each stage, what they are worth and what brought them in. */
export function PipelineFunnel({
  days: since,
  funnel,
  stages,
  deals,
  origins,
  stageId,
  onStage,
  children,
}: {
  /** Only the deals created in these days; 0 = all of them. */
  days: number;
  funnel: ReturnType<typeof pathFunnel>;
  /** The pipeline's, in order. */
  stages: PipelineStage[];
  /** The ones it counts. */
  deals: Deal[];
  /** What brought each contact in, by id. */
  origins: ReadonlyMap<string, Origin>;
  /** The stage whose people are open, and the way to open another. */
  stageId: string | null;
  onStage: (stageId: string) => void;
  /** The figures, at its foot. */
  children?: ReactNode;
}) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();
  const [own] = useOwnMedium();
  const { sources, worth, days } = useMemo(() => {
    const byId = new Map(deals.map((d) => [d.id, d]));
    const from = (id: string) => origins.get(byId.get(id)?.contact_id ?? "");
    return {
      sources: sourcesOf(funnel.map((s) => ({ reached: s.ids, here: [] })), from, own),
      days: daysIn(stages.filter((s) => !isAsideStage(s)), deals.map((d) => d.moves ?? [])),
      worth: (ids: string[], way?: Share) =>
        ids.reduce((sum, id) => {
          const medium = from(id)?.key;
          // Whoever said no came in, but brings nothing.
          if (byId.get(id)?.status === "lost" || (way && !(medium && way.media.includes(medium)))) return sum;
          return sum + Number(byId.get(id)?.value || 0);
        }, 0),
    };
  }, [funnel, stages, deals, origins, own]);
  const ways = useWaysIn(sources);
  const best = bestWay(funnel.map((s) => s.count), sources);
  if (!funnel[0]?.count) {
    return <p className="py-20 text-center text-sm text-(--ink-2)">{t("funnelEmpty")}</p>;
  }
  return (
    <FlowFunnel
      title={since ? t("funnelSince", { days: since }) : t("funnel")}
      hint={
        best
          ? t("best", { way: ways.find((w) => w.key === best.key)!.name, start: Math.round(best.start * 100), end: Math.round(best.end * 100), stage: funnel[best.stage].name })
          : t("funnelHint")
      }
      className="h-76 sm:h-[clamp(18.5rem,38dvh,21rem)]"
      ways={ways}
      stages={funnel.map((s, i) => ({
        key: s.id,
        label: s.name,
        value: s.count,
        note: (way) => {
          const money = worth(s.ids, way);
          const stay = days[i];
          return [money > 0 && formatCurrencyShort(money, defaultCurrency), stay !== null && t("days", { days: Math.round(stay) })].filter(Boolean).join(" · ");
        },
        // Whoever already bought has their own page.
        ...(s.customers ? { href: "/customers" } : { onSelect: () => onStage(s.id), selected: s.id === stageId }),
      }))}
    >
      {children}
    </FlowFunnel>
  );
}
