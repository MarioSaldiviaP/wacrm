"use client";

import { useMemo } from "react";
import type { Deal, PipelineStage } from "@/types";
import {
  DollarSign,
  TrendingUp,
  Target,
  BarChart3,
  Trophy,
  XCircle,
  Hourglass,
} from "lucide-react";
import { Bar, StatTile } from "@/components/dashboard/stat-tile";
import { FlowFunnel } from "@/components/ui/flow-funnel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { isAsideStage, pathFunnel } from "@/lib/pipeline-path";
import { useTranslations } from "next-intl";

interface PipelineAnalyticsProps {
  stages: PipelineStage[];
  deals: Deal[];
  /** The figure whose deals the board shows, if one was picked. */
  view: DealView | null;
  onView: (view: DealView) => void;
  /** The stage whose people are open, and the way to open another. */
  stageId: string | null;
  onStage: (stageId: string) => void;
}

export type DealView = "totalDeals" | "idle" | "pipelineValue" | "avgDealSize" | "weightedValue" | "wonThisMonth" | "lostThisMonth";

function changedThisMonth(d: Deal) {
  const now = new Date();
  const ts = d.updated_at ?? d.created_at;
  return !!ts && new Date(ts) >= new Date(now.getFullYear(), now.getMonth(), 1);
}

const IDLE_MS = 7 * 86_400_000;

/** Which deals a figure counts. */
export function inView(view: DealView, d: Deal) {
  if (view === "idle") return d.status === "open" && Date.now() - Date.parse(d.updated_at ?? d.created_at) > IDLE_MS;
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

export function PipelineAnalytics({ stages, deals, view, onView, stageId, onStage }: PipelineAnalyticsProps) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();
  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages],
  );

  const stats = useMemo(() => {
    const active = deals.filter((d) => d.status !== "lost");
    const openDeals = active.filter((d) => d.status !== "won");

    const totalCount = active.length;
    const totalValue = active.reduce((sum, d) => sum + Number(d.value || 0), 0);
    const avgValue = totalCount > 0 ? totalValue / totalCount : 0;

    const path = sortedStages.filter((s) => !isAsideStage(s.name));
    const stageById = new Map(sortedStages.map((s) => [s.id, s]));
    const weightedValue = openDeals.reduce((sum, d) => {
      const stage = stageById.get(d.stage_id);
      if (!stage) return sum;
      const prob = isAsideStage(stage.name) ? 0 : computeStageProbability(stage, path);
      return sum + Number(d.value || 0) * prob;
    }, 0);

    const wonThisMonth = deals.filter((d) => inView("wonThisMonth", d)).length;
    const idle = deals.filter((d) => inView("idle", d)).length;
    const lostThisMonth = deals.filter((d) => inView("lostThisMonth", d)).length;

    return {
      totalCount,
      totalValue,
      avgValue,
      weightedValue,
      idle,
      wonThisMonth,
      lostThisMonth,
    };
  }, [deals, sortedStages]);

  // A deal in a stage went through the ones before it, and a won deal
  // through all of them.
  const funnel = useMemo(() => pathFunnel(sortedStages, deals), [deals, sortedStages]);

  const money = (value: number) => formatCurrency(value, defaultCurrency);
  const tiles = [
    {
      key: "totalDeals",
      icon: BarChart3,
      value: stats.totalCount,
      // How the deals are spread over the stages, in the board's colors.
      chart: (
        <Bar
          total={stats.totalCount}
          parts={sortedStages.map((s) => [
            deals.filter((d) => d.stage_id === s.id && d.status !== "lost").length,
            s.color,
          ])}
        />
      ),
    },
    { key: "idle", icon: Hourglass, value: stats.idle, warn: stats.idle > 0 },
    { key: "pipelineValue", icon: DollarSign, value: money(stats.totalValue) },
    { key: "avgDealSize", icon: Target, value: money(stats.avgValue) },
    {
      key: "weightedValue",
      icon: TrendingUp,
      value: money(stats.weightedValue),
      chart: <Bar total={stats.totalValue} parts={[[stats.weightedValue, "bg-primary"]]} />,
    },
    { key: "wonThisMonth", icon: Trophy, value: stats.wonThisMonth },
    { key: "lostThisMonth", icon: XCircle, value: stats.lostThisMonth, warn: stats.lostThisMonth > 0 },
  ] as const;
  // Without amounts the money figures only say zero.
  const shown = stats.totalValue > 0 ? tiles : tiles.filter((tile) => !["pipelineValue", "avgDealSize", "weightedValue"].includes(tile.key));

  return (
    <TooltipProvider>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
        {shown.map(({ key, ...tile }, i) => (
          <StatTile key={key} index={i} title={t(key)} info={t(`${key}Tooltip`)} pressed={view === key} onSelect={() => onView(key)} {...tile} />
        ))}
      </div>
      {stats.totalCount > 0 && funnel.length > 1 && (
        <FlowFunnel
          title={t("funnel")}
          hint={t("funnelHint")}
          stages={funnel.map((s, i) => ({
            key: s.id,
            label: s.name,
            value: s.count,
            note: s.value > 0 ? money(s.value) : undefined,
            // The last one is where people are customers: they have their own page.
            ...(i === funnel.length - 1 ? { href: "/customers" } : { onSelect: () => onStage(s.id), selected: s.id === stageId }),
          }))}
        />
      )}
    </TooltipProvider>
  );
}
