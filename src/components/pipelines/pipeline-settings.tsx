"use client";

import { useEffect, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createClient } from "@/lib/supabase/client";
import type { Pipeline, PipelineStage } from "@/types";
import {
  buildStageUpdateRows,
  reconcileStages,
  sortByPosition,
} from "@/lib/pipelines/stage-sync";
import { isAsideStage, PATH_PHASES, type Phase } from "@/lib/pipeline-path";
import { PhaseSelect } from "@/components/pipelines/phase-select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Trash2,
  Plus,
  GripVertical,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

// The database asks each stage for a colour; no screen shows it.
const STAGE_COLOR = "#00a844";

/** The steps a sale usually takes. Being on a list, or coming back, isn't for every pipeline. */
const USUAL: readonly Phase[] = ["talking", "qualified", "booked", "quoted", "bought"];

/** Where a new step goes: before the first one that comes later on the path, or that is out of it. */
function placeOf(phase: Phase, stages: PipelineStage[]) {
  const rank = (p: Phase | null) => PATH_PHASES.findIndex((one) => one === p);
  const at = stages.findIndex((s) => isAsideStage(s) || rank(s.phase) > rank(phase));
  return at < 0 ? stages.length : at;
}

interface PipelineSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipeline: Pipeline;
  stages: PipelineStage[];
  onPipelinesChanged: () => void;
  onStagesChanged: () => void;
  onCreateNewPipeline: () => void;
}

export function PipelineSettings({
  open,
  onOpenChange,
  pipeline,
  stages,
  onPipelinesChanged,
  onStagesChanged,
  onCreateNewPipeline,
}: PipelineSettingsProps) {
  const t = useTranslations("Pipelines.settings");
  const tPhase = useTranslations("Pipelines.phases");
  const supabase = createClient();

  const [name, setName] = useState(pipeline.name);
  const [localStages, setLocalStages] = useState<PipelineStage[]>(stages);
  const [newStageName, setNewStageName] = useState("");
  const [saving, setSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const wasOpen = useRef(false);
  /** The stages somebody here said the meaning of. */
  const said = useRef(new Set<string>());

  // Reset form state when the dialog opens or its prop inputs change
  // — legitimate prop-driven sync.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (wasOpen.current) {
      setLocalStages((current) => reconcileStages(current, stages));
      return;
    }
    wasOpen.current = true;
    said.current.clear();
    setName(pipeline.name);
    setLocalStages(sortByPosition(stages));
    setShowDeleteConfirm(false);
  }, [open, pipeline, stages]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  function handleReorder(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = localStages.findIndex((s) => s.id === active.id);
    const newIndex = localStages.findIndex((s) => s.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setLocalStages(arrayMove(localStages, oldIndex, newIndex));
  }

  async function handleSave() {
    setSaving(true);

    const existing = await supabase
      .from("pipeline_stages")
      .select("id")
      .eq("pipeline_id", pipeline.id);
    if (existing.error) {
      setSaving(false);
      toast.error(t("toastFailedSave"));
      return;
    }
    const existingIds = new Set((existing.data ?? []).map((row) => row.id as string));

    // One upsert for all stages — batches N stage writes into a single
    // round-trip. Previous implementation did N sequential UPDATEs which
    // latency-scaled linearly with stage count.
    // Saving straight from the field, a new name hasn't been read yet.
    const stageRows = buildStageUpdateRows(await Promise.all(localStages.map(readName)), existingIds);

    const [renameRes, stagesRes] = await Promise.all([
      supabase
        .from("pipelines")
        .update({ name: name.trim() })
        .eq("id", pipeline.id),
      supabase.from("pipeline_stages").upsert(stageRows, { onConflict: "id" }),
    ]);

    setSaving(false);

    if (renameRes.error || stagesRes.error) {
      toast.error(t("toastFailedSave"));
      return;
    }

    onOpenChange(false);
    onPipelinesChanged();
    onStagesChanged();
    toast.success(t("toastSaved"));
  }

  const change = (id: string, patch: Partial<PipelineStage>) =>
    setLocalStages((current) => current.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  /** A stage with what its new name means, unless somebody said it by hand. The database reads it, as wherever else a stage is written. */
  async function readName(stage: PipelineStage): Promise<PipelineStage> {
    if (said.current.has(stage.id) || !stage.name.trim() || stages.find((s) => s.id === stage.id)?.name === stage.name) return stage;
    const { data } = await supabase.rpc("stage_phase", { stage: stage.name });
    return data && !said.current.has(stage.id) ? { ...stage, phase: data as Phase } : stage;
  }

  async function addTyped() {
    const trimmed = newStageName.trim();
    if (trimmed && (await addStage(trimmed))) setNewStageName("");
  }

  const missing = USUAL.filter((phase) => !localStages.some((s) => s.phase === phase));

  /** Without a phase its name says it, and it goes last. Returns whether it was added. */
  async function addStage(stageName: string, phase?: Phase): Promise<boolean> {
    if (adding) return false;
    setAdding(true);
    const added = await insertStage(stageName, phase);
    setAdding(false);
    return added;
  }

  async function insertStage(stageName: string, phase?: Phase): Promise<boolean> {
    const saved = sortByPosition(stages);
    const at = phase ? placeOf(phase, saved) : localStages.length;
    const { data, error } = await supabase
      .from("pipeline_stages")
      .insert({ pipeline_id: pipeline.id, name: stageName, color: STAGE_COLOR, position: at, phase: phase ?? null })
      .select()
      .single();
    if (error || !data) {
      toast.error(t("toastFailedAddStage"));
      return false;
    }
    const after = saved.slice(at).map((s, i) => ({ ...s, position: at + 1 + i }));
    if (after.length > 0) {
      const moved = await supabase.from("pipeline_stages").upsert(after, { onConflict: "id" });
      if (moved.error) toast.error(t("toastFailedSave"));
    }
    setLocalStages((current) => {
      const i = phase ? placeOf(phase, current) : current.length;
      return [...current.slice(0, i), data as PipelineStage, ...current.slice(i)];
    });
    onStagesChanged();
    return true;
  }

  async function handleRemoveStage(stageId: string) {
    // Refuse to delete if deals still reference the stage (FK would fail).
    const { count } = await supabase
      .from("deals")
      .select("id", { count: "exact", head: true })
      .eq("stage_id", stageId);
    if (count && count > 0) {
      toast.error(t("toastMoveOrDeleteDeals"));
      return;
    }
    const { error } = await supabase
      .from("pipeline_stages")
      .delete()
      .eq("id", stageId);
    if (error) {
      toast.error(t("toastFailedDeleteStage"));
      return;
    }
    setLocalStages((current) => current.filter((s) => s.id !== stageId));
    onStagesChanged();
  }

  async function handleDeletePipeline() {
    setDeleting(true);
    // ON DELETE CASCADE handles deals + stages.
    const { error } = await supabase
      .from("pipelines")
      .delete()
      .eq("id", pipeline.id);
    setDeleting(false);
    if (error) {
      toast.error(t("toastFailedDeletePipeline"));
      return;
    }
    onOpenChange(false);
    onPipelinesChanged();
    toast.success(t("toastDeleted"));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg bg-popover border-border max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-popover-foreground">{t("managePipeline")}</DialogTitle>
        </DialogHeader>

        {showDeleteConfirm ? (
          <div className="py-4">
            <div className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
              <AlertTriangle className="h-5 w-5 shrink-0 text-red-400" />
              <div>
                <p className="text-sm font-medium text-red-400">
                  {t("deletePipeline")}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("deletePipelineDesc")}
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setShowDeleteConfirm(false)}
                className="border-border bg-transparent text-muted-foreground hover:bg-muted"
              >
                {t("cancel")}
              </Button>
              <Button
                onClick={handleDeletePipeline}
                disabled={deleting}
                className="bg-red-600 text-white hover:bg-red-700"
              >
                {deleting ? t("deleting") : t("deletePipelineBtn")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label className="text-muted-foreground">{t("pipelineName")}</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="border-border bg-muted text-foreground"
                />
              </div>

              <div className="grid gap-2">
                <div className="flex items-end justify-between gap-2">
                  <Label className="text-muted-foreground">{t("stages")}</Label>
                  {/* Over the column of the selects: the bin and the gap are to its right. */}
                  <span aria-hidden className="mr-[41px] w-32 text-xs text-muted-foreground">{t("means")}</span>
                </div>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleReorder}
                >
                  <SortableContext
                    items={localStages.map((s) => s.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-2">
                      {localStages.map((stage) => (
                        <SortableStageRow
                          key={stage.id}
                          stage={stage}
                          onName={(name) => change(stage.id, { name })}
                          onNamed={() => void readName(stage).then((read) => read !== stage && change(stage.id, { phase: read.phase }))}
                          onPhase={(phase) => {
                            said.current.add(stage.id);
                            change(stage.id, { phase });
                          }}
                          onRemove={() => handleRemoveStage(stage.id)}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>

                {/* Add new stage */}
                <div className="flex items-center gap-2">
                  <Input
                    value={newStageName}
                    onChange={(e) => setNewStageName(e.target.value)}
                    placeholder={t("newStageNamePlaceholder")}
                    className="border-border bg-muted text-sm text-foreground"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addTyped();
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void addTyped()}
                    disabled={adding || !newStageName.trim()}
                    className="shrink-0 border-border bg-transparent text-muted-foreground hover:bg-muted"
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    {t("add")}
                  </Button>
                </div>

                {missing.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
                    {t("missing")}
                    {missing.map((phase) => (
                      <Button
                        key={phase}
                        variant="outline"
                        size="xs"
                        disabled={adding}
                        title={`${t("addPhase", { phase: tPhase(phase) })} · ${tPhase(`what.${phase}`)}`}
                        onClick={() => void addStage(tPhase(phase), phase)}
                      >
                        <Plus />
                        {tPhase(phase)}
                      </Button>
                    ))}
                  </div>
                )}
              </div>

              <Button
                variant="outline"
                onClick={onCreateNewPipeline}
                className="w-full border-border bg-transparent text-muted-foreground hover:bg-muted"
              >
                <Plus className="mr-1 h-3 w-3" />
                {t("createNewPipeline")}
              </Button>
            </div>

            <DialogFooter className="border-border bg-popover/50">
              <Button
                onClick={() => setShowDeleteConfirm(true)}
                className="mr-auto bg-red-600 text-white hover:bg-red-700"
              >
                {t("deletePipeline")}
              </Button>
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="border-border bg-transparent text-muted-foreground hover:bg-muted"
              >
                {t("cancel")}
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving || !name.trim()}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {saving ? t("saving") : t("saveChanges")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SortableStageRow({
  stage,
  onName,
  onNamed,
  onPhase,
  onRemove,
}: {
  stage: PipelineStage;
  onName: (name: string) => void;
  /** They finished typing it. */
  onNamed: () => void;
  onPhase: (phase: Phase) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Pipelines.settings");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: stage.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 rounded-lg border border-border bg-muted p-2"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
        aria-label={t("dragToReorder")}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <Input
        value={stage.name}
        onChange={(e) => onName(e.target.value)}
        onBlur={onNamed}
        className="h-7 min-w-0 flex-1 border-transparent bg-transparent text-sm text-foreground focus:border-border"
      />
      <PhaseSelect
        size="sm"
        className="w-32 shrink-0"
        value={stage.phase}
        onChange={onPhase}
        label={t("meansOf", { stage: stage.name })}
        placeholder={t("unsaid")}
      />
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onRemove}
        className="text-muted-foreground hover:text-red-400"
      >
        <Trash2 className="h-3 w-3" />
      </Button>
    </div>
  );
}
