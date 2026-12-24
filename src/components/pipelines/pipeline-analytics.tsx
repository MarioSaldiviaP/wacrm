"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";

import { FigureLine } from "@/components/dashboard/stat-tile";
import { useOwnMedium, useWaysIn } from "@/components/stream/origins";
import { FlowFunnel } from "@/components/ui/flow-funnel";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency, formatCurrencyShort } from "@/lib/currency";
import { sourcesOf, type Origin, type Share } from "@/lib/engine/origin";
import { isAsideStage, type pathFunnel } from "@/lib/pipeline-path";
import { STOPPED_MS } from "@/lib/stream";
import { cn } from "@/lib/utils";
import type { Deal, PipelineStage } from "@/types";

export type DealView = "totalDeals" | "idle" | "pipelineValue" | "avgDealSize" | "weightedValue" | "wonThisMonth" | "lostThisMonth";

function changedThisMonth(d: Deal) {
  const now = new Date();
  const ts = d.updated_at ?? d.created_at;
  return !!ts && new Date(ts) >= new Date(now.getFullYear(), now.getMonth(), 1);
}

/** Which deals a figure counts. */
export function inView(view: DealView, d: Deal) {
  if (view === "idle") return d.status === "open" && Date.now() - Date.parse(d.updated_at ?? d.created_at) > STOPPED_MS;
  if (view === "wonThisMonth") return d.status === "won" && changedThisMonth(d);
  if (view === "lostThisMonth") return d.status === "lost" && changedThisMonth(d);
  return d.status !== "lost" && (view !== "weightedValue" || d.status !== "won");
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the final stage,
 * final stage (Won) = 100%. Lost deals excluded; stages outside the path
 * (cold, discarded, to reactivate) weigh nothing.
 */
function computeStageProbability(
  stage: PipelineStage,
  sortedStages: PipelineStage[],
): number {
  const n = sortedStages.length;
  if (n <= 1) return 1;
  const index = sortedStages.findIndex((s) => s.id === stage.id);
  if (index < 0) return 0;
  if (index === n - 1) return 1;
  const slots = n - 1;
  if (slots <= 1) return 0.1;
  const t = index / (slots - 1);
  return 0.1 + t * (0.9 - 0.1);
}

/** The figures of a pipeline as one line of text. Picking one brings its deals forward. */
export function PipelineFigures({
  stages,
  deals,
  view,
  onView,
}: {
  stages: PipelineStage[];
  deals: Deal[];
  /** The figure whose deals are forward, if one was picked. */
  view: DealView | null;
  onView: (view: DealView) => void;
}) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();

  const stats = useMemo(() => {
    const active = deals.filter((d) => d.status !== "lost");
    const totalValue = active.reduce((sum, d) => sum + Number(d.value || 0), 0);
    const path = [...stages].sort((a, b) => a.position - b.position).filter((s) => !isAsideStage(s.name));
    const stageById = new Map(path.map((s) => [s.id, s]));
    const weightedValue = active.reduce((sum, d) => {
      const stage = stageById.get(d.stage_id);
      return !stage || d.status === "won" ? sum : sum + Number(d.value || 0) * computeStageProbability(stage, path);
    }, 0);
    return { count: active.length, totalValue, weightedValue };
  }, [deals, stages]);

  const count = (key: DealView) => ({ key, text: String(deals.filter((d) => inView(key, d)).length), full: undefined });
  const money = (key: DealView, value: number) => ({ key, text: formatCurrencyShort(value, defaultCurrency), full: formatCurrency(value, defaultCurrency) });
  const figures = [
    count("totalDeals"),
    count("idle"),
    // Without amounts the money figures only say zero.
    ...(stats.totalValue > 0
      ? [
          money("pipelineValue", stats.totalValue),
          money("weightedValue", stats.weightedValue),
          money("avgDealSize", stats.count ? stats.totalValue / stats.count : 0),
        ]
      : []),
    count("wonThisMonth"),
    count("lostThisMonth"),
  ];

  return (
    <div className="flex flex-wrap gap-x-4 gap-y-4 min-[1100px]:gap-x-6 xl:gap-x-9">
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
          <span className={cn("block w-fit text-2xl leading-tight xl:text-[28px] font-light tracking-tight tabular-nums group-hover:text-primary", view === key && "text-primary")}>{text}</span>
          <span className={cn("block text-xs transition-colors group-hover:text-foreground", view === key ? "text-foreground" : "text-muted-foreground")}>{t(key)}</span>
          <FigureLine on={view === key} />
        </button>
      ))}
    </div>
  );
}

/** How many deals made it to each stage, what they are worth and what brought them in. */
export function PipelineFunnel({
  funnel,
  deals,
  origins,
  stageId,
  onStage,
}: {
  funnel: ReturnType<typeof pathFunnel>;
  /** The ones it counts. */
  deals: Deal[];
  /** What brought each contact in, by id. */
  origins: ReadonlyMap<string, Origin>;
  /** The stage whose people are open, and the way to open another. */
  stageId: string | null;
  onStage: (stageId: string) => void;
}) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();
  const [own] = useOwnMedium();
  const { sources, worth } = useMemo(() => {
    const byId = new Map(deals.map((d) => [d.id, d]));
    const from = (id: string) => origins.get(byId.get(id)?.contact_id ?? "");
    return {
      sources: sourcesOf(funnel.map((s) => ({ reached: s.ids, here: [] })), from, own),
      worth: (ids: string[], way?: Share) =>
        ids.reduce((sum, id) => {
          const medium = from(id)?.key;
          return way && !(medium && way.media.includes(medium)) ? sum : sum + Number(byId.get(id)?.value || 0);
        }, 0),
    };
  }, [funnel, deals, origins, own]);
  const ways = useWaysIn(sources);
  if (!funnel[0]?.count) {
    return <p className="rounded-xl bg-card py-20 text-center text-sm text-muted-foreground ring-1 ring-foreground/10">{t("funnelEmpty")}</p>;
  }
  return (
    <FlowFunnel
      title={t("funnel")}
      hint={t("funnelHint")}
      ways={ways}
      stages={funnel.map((s, i) => ({
        key: s.id,
        label: s.name,
        value: s.count,
        note: (way) => {
          const money = worth(s.ids, way);
          return money > 0 ? formatCurrencyShort(money, defaultCurrency) : "";
        },
        // The last one is where people are customers: they have their own page.
        ...(i === funnel.length - 1 ? { href: "/customers" } : { onSelect: () => onStage(s.id), selected: s.id === stageId }),
      }))}
    />
  );
}
