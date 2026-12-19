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
} from "lucide-react";
import { Bar, StatTile } from "@/components/dashboard/stat-tile";
import { FlowFunnel } from "@/components/ui/flow-funnel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { useTranslations } from "next-intl";

interface PipelineAnalyticsProps {
  stages: PipelineStage[];
  deals: Deal[];
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the final stage,
 * final stage (Won) = 100%. Lost deals excluded.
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

export function PipelineAnalytics({ stages, deals }: PipelineAnalyticsProps) {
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

    const stageById = new Map(sortedStages.map((s) => [s.id, s]));
    const weightedValue = openDeals.reduce((sum, d) => {
      const stage = stageById.get(d.stage_id);
      if (!stage) return sum;
      const prob = computeStageProbability(stage, sortedStages);
      return sum + Number(d.value || 0) * prob;
    }, 0);

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonth = (d: Deal) => {
      const ts = d.updated_at ?? d.created_at;
      return ts ? new Date(ts) >= monthStart : false;
    };
    const wonThisMonth = deals.filter(
      (d) => d.status === "won" && thisMonth(d),
    ).length;
    const lostThisMonth = deals.filter(
      (d) => d.status === "lost" && thisMonth(d),
    ).length;

    return {
      totalCount,
      totalValue,
      avgValue,
      weightedValue,
      wonThisMonth,
      lostThisMonth,
    };
  }, [deals, sortedStages]);

  // A deal in a stage went through the ones before it, and a won deal
  // through all of them.
  const funnel = useMemo(() => {
    const place = new Map(sortedStages.map((s, i) => [s.id, i]));
    const reached = deals
      .filter((d) => d.status !== "lost")
      .map((d) => ({
        at: d.status === "won" ? sortedStages.length : (place.get(d.stage_id) ?? -1),
        value: Number(d.value || 0),
      }));
    return sortedStages.map((s, i) => {
      const here = reached.filter((d) => d.at >= i);
      return { id: s.id, name: s.name, count: here.length, value: here.reduce((sum, d) => sum + d.value, 0) };
    });
  }, [deals, sortedStages]);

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

  return (
    <TooltipProvider>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map(({ key, ...tile }, i) => (
          <StatTile key={key} index={i} title={t(key)} info={t(`${key}Tooltip`)} {...tile} />
        ))}
      </div>
      {stats.totalCount > 0 && funnel.length > 1 && (
        <FlowFunnel
          title={t("funnel")}
          hint={t("funnelHint")}
          stages={funnel.map((s) => ({ key: s.id, label: s.name, value: s.count, note: money(s.value) }))}
        />
      )}
    </TooltipProvider>
  );
}
