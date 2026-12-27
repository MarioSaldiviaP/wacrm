"use client";

import { Suspense, useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { UNDO_MS } from "@/lib/utils";
import type { Pipeline, PipelineStage, Deal } from "@/types";
import { busiestPipelineId } from "@/lib/pipelines/busiest";
import { PipelineBoard } from "@/components/pipelines/pipeline-board";
import { PipelineSettings } from "@/components/pipelines/pipeline-settings";
import { DealForm } from "@/components/pipelines/deal-form";
import { ReasonChips } from "@/components/clients/reason-chips";
import { countReasons } from "@/lib/clients/care";
import { PipelineFigures, PipelineFunnel, inView, type DealView } from "@/components/pipelines/pipeline-analytics";
import { StagePeople, type StageStart } from "@/components/pipelines/stage-people";
import { MotionToggle } from "@/components/stream/motion-toggle";
import { StreamSummary } from "@/components/stream/stream-legend";
import { phaseOf } from "@/lib/automations/trigger-meta";
import { loadFiles, type ClientFile } from "@/lib/clients/file";
import { address } from "@/lib/address";
import { formatCurrencyShort } from "@/lib/currency";
import type { EngineData } from "@/lib/engine/flow";
import { biggestLeak } from "@/lib/engine/funnel";
import { loadOrigins, type Origin } from "@/lib/engine/origin";
import { asideIds, isAsideStage, pathFunnel, shownIn, stoppedIds, taking } from "@/lib/pipeline-path";
import { perLine } from "@/lib/stream";
import { Skeleton } from "@/components/dashboard/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Check, ChevronDown, GitBranch, Plus, Settings, X } from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { useInAddress } from "@/hooks/use-in-address";
import { useAuth } from "@/hooks/use-auth";
import { usePolled } from "@/hooks/use-polled";
import { GatedButton } from "@/components/ui/gated-button";
import { Title } from "@/components/layout/title";
import { useTranslations } from "next-intl";

// Pipeline creation is admin-class (settings-tier write under
// the new RLS); deal creation is operational and only requires
// agent+. The two CTAs gate on different `useCan` capabilities,
// not on different copy.

// Spec-defined seed. Names are message keys under
// `Pipelines.page.defaultStages` so the seeded stages come out in the UI
// language. The database asks for a colour; no screen shows it.
const STAGE_COLOR = "#00a844";
const SPEC_DEFAULT_STAGES = [["newLead", "talking"], ["qualified", "qualified"], ["proposalSent", "quoted"], ["negotiation", "quoted"], ["won", "bought"]] as const;

/** The stage with the most of those deals, and how many. */
const fullest = (stages: PipelineStage[], deals: Deal[]) =>
  stages
    .map((stage) => ({ stage, count: deals.filter((d) => d.stage_id === stage.id).length }))
    .sort((a, b) => b.count - a.count)
    .at(0);

export default function PipelinesPage() {
  return (
    <Suspense fallback={null}>
      <Pipelines />
    </Suspense>
  );
}

function Pipelines() {
  // `?stage=` lands on a column and `?deal=` opens a deal, whichever pipeline they are in.
  const params = useSearchParams();
  const asked = useRef({ stage: params.get("stage"), deal: params.get("deal") });
  const [view, setView] = useState<DealView | null>(null);
  // The lines say who is where now; the report, how many made it. `days`: back to when, 0 = always.
  const report = params.get("view") === "report";
  const days = [7, 30, 90].find((d) => String(d) === params.get("days")) ?? 0;
  const [reason, setReason] = useInAddress("why");
  const [openStageId, setOpenStageId] = useInAddress("open");
  // The one a phone starts with.
  const [startStageId, setStartStageId] = useState<string | null>(null);
  const [litStageId, setLitStageId] = useState<string | null>(null);
  const t = useTranslations("Pipelines.page");
  const tGate = useTranslations("GatedButton");
  const tEngine = useTranslations("Engine");
  const tFigures = useTranslations("Pipelines.analytics");
  const tRange = useTranslations("Dashboard.overview.header.range");
  const supabase = createClient();
  const canEditSettings = useCan("edit-settings");
  const canCreateDeals = useCan("send-messages");
  const { accountId, defaultCurrency } = useAuth();
  const { data: agent } = usePolled<EngineData>(report ? null : "/api/engine?range=30", 60_000);

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>(params.get("pipeline") ?? "");
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [stored, setDeals] = useState<Deal[]>([]);
  const deals = useMemo(() => stored.map((d) => ({ ...d, stage_id: shownIn(stages, d) })), [stored, stages]);
  const [loading, setLoading] = useState(true);
  // What is known about each contact: what they said, what was agreed.
  const [files, setFiles] = useState<ReadonlyMap<string, ClientFile>>(new Map());
  const [origins, setOrigins] = useState<ReadonlyMap<string, Origin>>(new Map());
  const [now, setNow] = useState(() => Date.now());
  const [starts, setStarts] = useState<StageStart[]>([]);
  useEffect(() => {
    void createClient()
      .from("automations")
      .select("id, name, trigger_config")
      .eq("trigger_type", "stage_reached")
      .eq("is_active", true)
      .order("created_at")
      .then(({ data }) => setStarts((data ?? []).map((a) => ({ id: a.id, name: a.name, phase: phaseOf(a.trigger_config) }))));
  }, [accountId]);

  // Dialog / sheet state
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState("");
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Whose line is open and, apart from that, a deal's data: a new one's (no deal) or theirs.
  // The address says it, so going back or reloading finds them.
  const openDealId = params.get("deal");
  const opened = useRef(false);
  const [form, setForm] = useState<{ deal: Deal | null; stageId: string } | null>(null);

  // Guard against double-seeding (React StrictMode double-effect in dev).
  const seedAttempted = useRef(false);

  const loadPipelines = useCallback(async () => {
    const { data, error } = await supabase
      .from("pipelines")
      .select("*")
      .order("created_at");
    if (error) {
      console.error("Failed to load pipelines:", error.message);
      return [];
    }
    return data ?? [];
  }, [supabase]);

  const loadStages = useCallback(
    async (pipelineId: string) => {
      const { data } = await supabase
        .from("pipeline_stages")
        .select("*")
        .eq("pipeline_id", pipelineId)
        .order("position");
      return data ?? [];
    },
    [supabase],
  );

  const loadDeals = useCallback(
    async (pipelineId: string) => {
      const { data } = await supabase
        .from("deals")
        .select("*, contact:contacts(*, conversations(last_message_at), voice_calls(started_at)), assignee:profiles!deals_assigned_to_fkey(*), moves:deal_moves(at, to_stage_id, to_phase)")
        .eq("pipeline_id", pipelineId)
        .order("created_at", { ascending: false })
        .order("at", { referencedTable: "moves" });
      return (data ?? []) as Deal[];
    },
    [supabase],
  );

  const seedDefaultPipeline = useCallback(async (): Promise<Pipeline | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return null;
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) return null;

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name: t("defaultPipelineName") })
      .select()
      .single();

    if (error || !pipeline) {
      console.error("Failed to seed pipeline:", error?.message);
      return null;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map(([key, phase], position) => ({
      pipeline_id: pipeline.id,
      name: t(`defaultStages.${key}`),
      color: STAGE_COLOR,
      position,
      phase,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    return pipeline as Pipeline;
  }, [supabase, accountId, t]);

  // Initial load + seed-if-empty
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let list = await loadPipelines();

      if (list.length === 0 && accountId && !seedAttempted.current) {
        seedAttempted.current = true;
        const seeded = await seedDefaultPipeline();
        if (seeded) list = await loadPipelines();
      }

      // Open on the pipeline that has the deals, not on whichever was
      // created first: an account's deals often live in a second one.
      let initial = list[0]?.id ?? "";
      if (list.length > 1) {
        const { data: open } = await createClient()
          .from("deals")
          .select("pipeline_id")
          .eq("status", "open")
          .limit(5000);
        initial = busiestPipelineId(list, (open ?? []) as { pipeline_id: string | null }[]) ?? initial;
      }

      const { stage, deal } = asked.current;
      if (deal || (stage && stage !== "out")) {
        const { data: home } = await createClient()
          .from(stage ? "pipeline_stages" : "deals")
          .select("pipeline_id")
          .eq("id", (stage ?? deal)!)
          .maybeSingle();
        if (list.some((p) => p.id === home?.pipeline_id)) initial = home!.pipeline_id;
      }

      if (cancelled) return;
      setPipelines(list);
      if (list.length > 0) {
        setSelectedPipelineId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : initial,
        );
      } else {
        setSelectedPipelineId("");
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadPipelines, seedDefaultPipeline, accountId]);

  // Load stages + deals whenever selected pipeline changes.
  // Clearing on no-selection is a legitimate sync with URL/prop
  // state; the load completion uses async setters inside promise
  // callbacks (not synchronous in the effect body).
  useEffect(() => {
    if (!selectedPipelineId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStages([]);
      setDeals([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const [s, d] = await Promise.all([
        loadStages(selectedPipelineId),
        loadDeals(selectedPipelineId),
      ]);
      if (cancelled) return;
      setStages(s);
      setDeals(d);
      // The columns don't fit in a phone: it starts with the people of the
      // stage asked for or, without one, of the stage that holds back the most.
      if (new URLSearchParams(window.location.search).get("view") === "report" || !window.matchMedia("(max-width: 639px)").matches) return;
      const held = stoppedIds(d, s, Date.now());
      const start = s.find((one) => one.id === asked.current.stage) ?? fullest(s, d.filter((one) => (held.size ? held.has(one.id) : one.status !== "lost")))?.stage;
      setStartStageId(start?.id ?? null);
      if (!new URLSearchParams(window.location.search).get("open")) setOpenStageId(start?.id ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPipelineId, loadStages, loadDeals]);

  const contactIds = useMemo(() => [...new Set(deals.flatMap((d) => d.contact_id ?? []))].sort().join(","), [deals]);
  // One more, and what is known about them is read again.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!contactIds) return;
    let cancelled = false;
    loadFiles(createClient(), contactIds.split(","))
      .then((list) => {
        if (cancelled) return;
        setFiles(new Map(list.map((f) => [f.id, f])));
        setNow(Date.now());
      })
      // The board works without them: the cards only lose their last line.
      .catch((err) => console.error("[pipelines] files", err));
    loadOrigins(createClient(), contactIds.split(","))
      .then((known) => !cancelled && setOrigins(known))
      .catch((err) => console.error("[pipelines] origins", err));
    return () => {
      cancelled = true;
    };
  }, [contactIds, round]);

  const openLine = useCallback((deal: Deal | null) => {
    // With nobody behind it there is no line to open: only its data.
    setForm(deal && !deal.contact_id ? { deal, stageId: deal.stage_id } : null);
    const now = new URLSearchParams(window.location.search).get("deal");
    const next = deal?.contact_id ? deal.id : null;
    if (next === now) return;
    // Closing what was opened here is going back; from one person to another there is no step to go back through.
    if (!next && opened.current) {
      opened.current = false;
      return window.history.back();
    }
    if (!now) opened.current = true;
    address({ deal: next, stage: null }, !now);
  }, []);

  const goToStage = useCallback((stageId: string) => {
    document
      .getElementById(`stage-${stageId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    // Off and on again, so asking twice lights it twice.
    setLitStageId(null);
    requestAnimationFrame(() => setLitStageId(stageId));
  }, []);

  // What the link asked for, once its pipeline is on screen.
  useEffect(() => {
    const { stage, deal } = asked.current;
    if (loading || report || stages.length === 0 || (!stage && !deal)) return;
    asked.current = { stage: null, deal: null };
    const found = deals.find((d) => d.id === deal);
    if (found) {
      openLine(found);
    } else if (stage === "out") {
      setOpenStageId(stage);
    } else if (stage) {
      goToStage(stage);
      // Off the path there is no column: its people open below.
      if (stages.some((s) => s.id === stage && isAsideStage(s))) setOpenStageId(stage);
    }
  }, [loading, report, stages, deals, goToStage, openLine]);

  const refreshPipelines = useCallback(async () => {
    const list = await loadPipelines();
    setPipelines(list);
    if (list.length === 0) setSelectedPipelineId("");
    else if (!list.some((p) => p.id === selectedPipelineId))
      setSelectedPipelineId(list[0].id);
  }, [loadPipelines, selectedPipelineId]);

  const refreshStages = useCallback(async () => {
    if (!selectedPipelineId) return;
    setStages(await loadStages(selectedPipelineId));
  }, [loadStages, selectedPipelineId]);

  const refreshDeals = useCallback(async () => {
    if (!selectedPipelineId) return;
    setDeals(await loadDeals(selectedPipelineId));
  }, [loadDeals, selectedPipelineId]);

  const changeDeal = useCallback(
    async (dealId: string, change: Partial<Deal>) => {
      // Optimistic update — board already animated; just persist.
      setDeals((prev) =>
        prev.map((d) => (d.id === dealId ? { ...d, ...change, updated_at: new Date().toISOString() } : d)),
      );
      const { error } = await supabase
        .from("deals")
        .update(change)
        .eq("id", dealId);
      if (!error) return true;
      toast.error(t("toastFailedMoveDeal"));
      refreshDeals();
      return false;
    },
    [supabase, refreshDeals, t],
  );
  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string) => {
      const before = stored.find((d) => d.id === dealId);
      const change = taking(stages, before ?? {}, newStageId);
      if (!(await changeDeal(dealId, change)) || !before) return;
      toast.success(t("moved", { name: before.contact?.name || before.title, stage: stages.find((s) => s.id === newStageId)?.name ?? "" }), {
        action: { label: t("undo"), onClick: () => void changeDeal(dealId, { stage_id: before.stage_id, status: before.status }) },
        duration: UNDO_MS,
      });
    },
    [stored, stages, changeDeal, t],
  );

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      openLine(null);
      setForm({ deal: null, stageId: stageId ?? stages[0]?.id ?? "" });
    },
    [stages, openLine],
  );

  // Twice, and it closes.
  const handleEditDeal = useCallback((deal: Deal) => setForm((now) => (now?.deal?.id === deal.id ? null : { deal, stageId: deal.stage_id })), []);

  async function handleCreatePipeline() {
    const name = newPipelineName.trim();
    if (!name) return;
    setCreating(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      setCreating(false);
      return;
    }
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) {
      toast.error(t("toastNotLinkedToAccount"));
      setCreating(false);
      return;
    }

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name })
      .select()
      .single();

    if (error || !pipeline) {
      toast.error(t("toastFailedCreatePipeline"));
      setCreating(false);
      return;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map(([key, phase], position) => ({
      pipeline_id: pipeline.id,
      name: t(`defaultStages.${key}`),
      color: STAGE_COLOR,
      position,
      phase,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    setNewPipelineName("");
    setNewPipelineOpen(false);
    setSelectedPipelineId(pipeline.id);
    await refreshPipelines();
    setCreating(false);
    toast.success(t("toastPipelineCreated"));
  }

  const counted = useMemo(
    () => (report && days ? deals.filter((d) => now - Date.parse(d.created_at) < days * 86_400_000) : deals),
    [report, days, deals, now],
  );
  const funnel = useMemo(() => pathFunnel(stages, counted), [stages, counted]);
  const openStage = funnel.find((s) => s.id === openStageId);
  // Where those still on their way are held: whoever left is not coming through.
  const underway = pathFunnel(stages, counted.filter((d) => d.status !== "lost" && !isAsideStage(stages.find((s) => s.id === d.stage_id) ?? {})));
  const leak = biggestLeak(underway);
  const showReport = (on: boolean) => {
    opened.current = false;
    address({ view: on ? "report" : null, deal: null, stage: null }, true);
  };
  // The deal furthest along says where a person is, as in the funnel.
  const stageOf = useMemo(() => {
    const at = new Map<string, PipelineStage>();
    for (const d of deals) {
      const stage = stages.find((s) => s.id === d.stage_id);
      if (!d.contact_id || !stage || d.status === "lost") continue;
      const now = at.get(d.contact_id);
      // Parked stages come last on the board, but they aren't further along.
      if (!now || isAsideStage(now) || (!isAsideStage(stage) && now.position < stage.position)) at.set(d.contact_id, stage);
    }
    return at;
  }, [stages, deals]);

  const stopped = useMemo(() => stoppedIds(deals, stages, now), [deals, stages, now]);
  const reasons = countReasons(counted.map((d) => (d.status === "won" ? null : d.lost_reason)));
  // The last one with that reason may have just left: then nobody stands out.
  const why = reasons.some(([r]) => r === reason) ? reason : null;
  const aside = useMemo(() => asideIds(stages), [stages]);
  const focus = useMemo(
    () =>
      view || why
        ? new Set(deals.filter((d) => (view ? inView(view, d, stopped, aside) : d.lost_reason === why && d.status !== "won")).map((d) => d.id))
        : null,
    [view, why, deals, stopped, aside],
  );
  const going = deals.filter((d) => d.status !== "lost");
  const onPath = going.filter((d) => !aside.has(d.stage_id));
  // Where the needle is: the stage that holds back the most.
  const holding = fullest(stages, deals.filter((d) => stopped.has(d.id)));

  const unsaid = stages.filter((s) => !s.phase);
  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId);
  const openDeal = deals.find((d) => d.id === openDealId) ?? null;
  const dealForm = form && (
    <DealForm
      open
      onOpenChange={(on) => !on && setForm(null)}
      deal={form.deal}
      pipelineId={selectedPipelineId}
      stages={stages}
      defaultStageId={form.stageId}
      reasons={reasons.map(([r]) => r)}
      onSaved={refreshDeals}
    />
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="h-[50dvh] w-full rounded-3xl" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* The pipeline names the page; the one in use is also how to change it. */}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <DropdownMenu>
            <DropdownMenuTrigger className="group flex max-w-full items-center gap-1.5 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <Title className="truncate">{selectedPipeline?.name ?? t("title")}</Title>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground group-data-popup-open:rotate-180" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64 border-border bg-popover text-popover-foreground">
              {pipelines.map((p) => (
                <DropdownMenuItem key={p.id} onClick={() => {
                  setSelectedPipelineId(p.id);
                  address({ pipeline: p.id, open: null, why: null });
                }}>
                  <Check aria-hidden className={p.id === selectedPipelineId ? "size-4 text-primary" : "size-4 opacity-0"} />
                  {p.name}
                </DropdownMenuItem>
              ))}
              {pipelines.length > 0 && <DropdownMenuSeparator className="bg-border" />}
              {selectedPipeline && (
                <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                  <Settings className="size-4" />
                  {t("managePipelines")}
                </DropdownMenuItem>
              )}
              {canEditSettings && (
                <DropdownMenuItem onClick={() => setNewPipelineOpen(true)}>
                  <Plus className="size-4" />
                  {t("addPipeline")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {report || going.length === 0 ? (
            <p className="mt-2 text-sm text-(--ink-2)">
              {going.length === 0 ? t("subtitle") : leak && tEngine("leak", { lost: leak.lost, total: underway[leak.step].count, step: underway[leak.step].name })}
            </p>
          ) : (
            <div className="mt-2 flex items-center gap-3">
            <StreamSummary
              moving={onPath.length - stopped.size}
              stopped={stopped.size}
              each={perLine(going.length)}
              held={
                holding?.count
                  ? {
                      stage: holding.stage.name,
                      go: (stage) => (
                        <button
                          type="button"
                          onClick={() => {
                            setView(null);
                            setReason(null);
                            // One is somebody: straight to them.
                            const only = stopped.size === 1 && deals.find((d) => stopped.has(d.id));
                            if (only) openLine(only);
                            else setOpenStageId(holding.stage.id);
                          }}
                          className="reach rounded text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {stage}
                        </button>
                      ),
                    }
                  : undefined
              }
            />
            <MotionToggle />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* What was picked in the report, forward in the lines. */}
          {!report && focus && (
            <button
              type="button"
              className="pill"
              data-on
              onClick={() => {
                setView(null);
                setReason(null);
              }}
            >
              {view ? tFigures(view) : why}
              <X aria-hidden className="size-3.5" />
            </button>
          )}
          {/* Whatever goes by stage waits for this one. */}
          {canEditSettings && unsaid.length > 0 && (
            <button type="button" className="pill" onClick={() => setSettingsOpen(true)}>
              {t("unsaid", { count: unsaid.length, stage: unsaid[0].name })}
            </button>
          )}
          {report && (
            <Tabs value={String(days)} onValueChange={(v) => address({ days: Number(v) ? v : null })}>
              <TabsList aria-label={t("period")} title={t("period")}>
                <TabsTrigger value="0" className="px-2.5 text-xs">{t("always")}</TabsTrigger>
                {([7, 30, 90] as const).map((d) => (
                  <TabsTrigger key={d} value={String(d)} className="px-2.5 text-xs">{tRange(`${d}`)}</TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          {pipelines.length > 0 && (
            <Tabs
              value={report ? "report" : "live"}
              onValueChange={(v) => showReport(v === "report")}
            >
              <TabsList aria-label={t("views")}>
                <TabsTrigger value="live" className="px-2.5 text-xs">{t("live")}</TabsTrigger>
                <TabsTrigger value="report" className="px-2.5 text-xs">{t("report")}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <GatedButton
            canAct={canCreateDeals}
            gateReason={tGate("reasons.createDeals")}
            disabled={!selectedPipelineId || stages.length === 0}
            onClick={() => handleAddDeal()}
            variant="outline"
            size="icon"
            title={t("addDeal")}
            aria-label={t("addDeal")}
          >
            <Plus />
          </GatedButton>
        </div>
      </div>

      {/* Board */}
      {pipelines.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-20">
          <GitBranch className="h-12 w-12 text-muted-foreground" />
          <h3 className="mt-4 text-lg font-medium text-foreground">
            {t("noPipelinesYet")}
          </h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("createToStartTracking")}
          </p>
          <GatedButton
            canAct={canEditSettings}
            gateReason={tGate("reasons.createPipelines")}
            onClick={() => setNewPipelineOpen(true)}
            className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="mr-1 h-4 w-4" />
            {t("createPipeline")}
          </GatedButton>
        </div>
      ) : (
        <>
          {report && !openDeal ? (
            <>
              {dealForm && <div className="rounded-xl bg-card p-5">{dealForm}</div>}
              <PipelineFunnel days={days} funnel={funnel} stages={stages} deals={counted} origins={origins} stageId={openStageId} onStage={(id) => setOpenStageId(id === openStageId ? null : id)}>
                <PipelineFigures
                  stages={stages}
                  deals={counted}
                  all={deals}
                  stopped={stopped}
                  view={view}
                  onView={(next) => {
                    showReport(false);
                    setReason(null);
                    setView(next === view ? null : next);
                  }}
                />
              </PipelineFunnel>
              <ReasonChips
                label={t("whyNotAll")}
                reasons={reasons}
                picked={why}
                note={(r) => {
                  const held = counted.reduce((sum, d) => (d.lost_reason === r && d.status !== "won" ? sum + Number(d.value || 0) : sum), 0);
                  return held > 0 ? formatCurrencyShort(held, defaultCurrency) : null;
                }}
                onPick={(next) => {
                  showReport(false);
                  setView(null);
                  setReason(next);
                }}
              />
            </>
          ) : (
            <PipelineBoard
              stages={stages}
              deals={deals}
              stopped={stopped}
              focus={focus}
              files={files}
              origins={origins}
              agent={agent}
              now={now}
              litStageId={litStageId}
              starts={starts}
              openStageId={openStageId}
              onStage={(id) => {
                setView(null);
                setReason(null);
                setOpenStageId(id === openStageId ? null : id);
              }}
              onDealMoved={handleDealMoved}
              onAddDeal={handleAddDeal}
              openDeal={openDeal}
              onOpenDeal={openLine}
              onEditDeal={handleEditDeal}
              onChanged={() => {
                void refreshDeals();
                setRound((n) => n + 1);
              }}
              form={dealForm}
            />
          )}
          {openStage && !openDeal && (
            <StagePeople
              stage={{ ...openStage, phase: stages.find((s) => s.id === openStage.id)?.phase ?? null }}
              starts={starts}
              settled={openStageId === startStageId}
              stopped={new Set(deals.flatMap((d) => (d.contact_id && d.stage_id === openStage.id && stopped.has(d.id) ? d.contact_id : [])))}
              stageOf={stageOf}
              onOpen={(id) => openLine(deals.find((d) => d.contact_id === id && d.stage_id === stageOf.get(id)?.id) ?? null)}
              onBoard={() => {
                if (!report) return goToStage(openStage.id);
                // The column is on screen once the lines are.
                asked.current = { stage: openStage.id, deal: null };
                showReport(false);
              }}
              onClose={() => setOpenStageId(null)}
              onChanged={refreshDeals}
            />
          )}
        </>
      )}

      {/* New Pipeline Dialog */}
      <Dialog open={newPipelineOpen} onOpenChange={setNewPipelineOpen}>
        <DialogContent className="sm:max-w-sm bg-popover border-border">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t("newPipeline")}</DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Label className="text-muted-foreground">{t("pipelineName")}</Label>
            <Input
              value={newPipelineName}
              onChange={(e) => setNewPipelineName(e.target.value)}
              placeholder={t("pipelineNamePlaceholder")}
              className="mt-2 bg-muted border-border text-foreground"
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreatePipeline();
              }}
            />
            <p className="mt-2 text-xs text-muted-foreground">
              {t("defaultStagesDesc")}
            </p>
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => setNewPipelineOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t("cancel")}
            </Button>
            <Button
              onClick={handleCreatePipeline}
              disabled={creating || !newPipelineName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {creating ? t("creating") : t("createPipelineBtn")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pipeline Settings */}
      {selectedPipeline && (
        <PipelineSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={selectedPipeline}
          stages={stages}
          onPipelinesChanged={refreshPipelines}
          onStagesChanged={refreshStages}
          onCreateNewPipeline={() => {
            setSettingsOpen(false);
            setNewPipelineOpen(true);
          }}
        />
      )}
    </div>
  );
}
