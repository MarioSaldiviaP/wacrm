"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  BellRing,
  PackageCheck,
  Zap,
  Plus,
  MoreVertical,
  Copy,
  Pencil,
  Trash2,
  FileText,
  MessageCircle,
  Clock,
  Users,
  PhoneCall,
  Loader2,
  Workflow,
} from "lucide-react"

import { createClient } from "@/lib/supabase/client"
import { useCan } from "@/hooks/use-can"
import { readDraft } from "@/hooks/use-draft"
import { useTranslations } from "next-intl"
import type { Automation, AutomationStep } from "@/types"
import { SequenceRail } from "@/components/automations/sequence-rail"
import { VisitsCard } from "@/components/automations/visits-card"
import { Skeleton } from "@/components/dashboard/skeleton"
import { Button, buttonVariants } from "@/components/ui/button"
import { GatedButton } from "@/components/ui/gated-button"
import { Switch } from "@/components/ui/switch"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { AUTOMATION_TEMPLATES, type TemplateSlug } from "@/lib/automations/templates"
import { formatRelative, isKnownTrigger, phaseOf } from "@/lib/automations/trigger-meta"
import { countSequenceRules, readSequenceRules } from "@/lib/automations/sequence-rules"
import { EmptyState } from "@/components/dashboard/empty-state";
import { cn, UNDO_MS } from "@/lib/utils"
import { Title } from "@/components/layout/title"

const TEMPLATE_ORDER: TemplateSlug[] = [
  "quote_follow_up",
  "qualified_now",
  "bought_care",
  "welcome_message",
  "out_of_office",
  "lead_qualifier",
  "follow_up_reminder",
]

const TEMPLATE_ICON: Record<TemplateSlug, typeof Zap> = {
  quote_follow_up: FileText,
  qualified_now: BellRing,
  bought_care: PackageCheck,
  welcome_message: MessageCircle,
  out_of_office: Clock,
  lead_qualifier: Users,
  follow_up_reminder: PhoneCall,
}

export default function AutomationsPage() {
  const router = useRouter()
  const canCreate = useCan("send-messages")
  const t = useTranslations("Automations.list")
  const tGate = useTranslations("GatedButton")
  const [automations, setAutomations] = useState<(Automation & { automation_steps?: AutomationStep[] })[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Automation | null>(null)
  const [deleting, setDeleting] = useState(false)

  async function load() {
    try {
      const supabase = createClient()
      const { data, error: fetchErr } = await supabase
        .from("automations")
        .select("*, automation_steps(*)")
        .order("created_at", { ascending: false })
      if (fetchErr) throw fetchErr
      setAutomations((data ?? []) as (Automation & { automation_steps?: AutomationStep[] })[])
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadFailed"))
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function toggleActive(a: Automation, next: boolean, undo = true) {
    // Optimistic flip so the switch feels instant.
    setAutomations((prev) =>
      prev?.map((x) => (x.id === a.id ? { ...x, is_active: next } : x)) ?? prev,
    )
    const res = await fetch(`/api/automations/${a.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ is_active: next }),
    })
    if (!res.ok) {
      // Roll back on error.
      setAutomations((prev) =>
        prev?.map((x) => (x.id === a.id ? { ...x, is_active: !next } : x)) ?? prev,
      )
      const body = await res.json().catch(() => ({}))
      toast.error(body?.issues?.[0]?.message ?? body?.error ?? t("toasts.updateError"))
      return
    }
    toast.success(next ? t("toasts.activated") : t("toasts.paused"), undo ? { action: { label: t("undo"), onClick: () => void toggleActive(a, !next, false) }, duration: UNDO_MS } : undefined)
  }

  async function duplicate(a: Automation) {
    const res = await fetch(`/api/automations/${a.id}/duplicate`, { method: "POST" })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.duplicateError"))
      return
    }
    toast.success(t("toasts.duplicated"))
    load()
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    setDeleting(true)
    const res = await fetch(`/api/automations/${pendingDelete.id}`, { method: "DELETE" })
    setDeleting(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.deleteError"))
      return
    }
    toast.success(t("toasts.deleted"))
    setPendingDelete(null)
    load()
  }

  async function startFromTemplate(slug: TemplateSlug) {
    router.push(`/automations/new?template=${slug}`)
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-red-400">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t("retry")}
        </Button>
      </div>
    )
  }

  if (automations === null) {
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-14 w-72" />
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-44 rounded-xl" />
        ))}
      </div>
    )
  }

  // The ones a stage starts are offered until that stage has its own.
  const covered = new Set(automations.filter((a) => a.trigger_type === "stage_reached").map((a) => phaseOf(a.trigger_config)))
  const starters = TEMPLATE_ORDER.filter((slug) => {
    const phase = phaseOf(AUTOMATION_TEMPLATES[slug].trigger_config)
    return phase ? !covered.has(phase) : automations.length < 3
  })

  // Half built and never saved: it is nowhere else.
  const halfBuilt = (JSON.parse(readDraft("draft:automation:new") || "null") as { href?: string } | null)?.href

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Title>{t("title")}</Title>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/flows" className={buttonVariants({ variant: "outline" })}>
            <Workflow className="h-4 w-4" />
            {t("flows")}
          </Link>
          <GatedButton
            canAct={canCreate}
            gateReason={tGate("reasons.createAutomations")}
            onClick={() => router.push("/automations/new")}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            {t("create")}
          </GatedButton>
        </div>
      </div>

      {/* What runs comes first; what could, after it. */}
      <div className="flex flex-col gap-3">
      {halfBuilt && (
        <Link href={halfBuilt} className={cn(buttonVariants({ variant: "outline" }), "self-start")}>
          <Pencil className="size-4" />
          {t("halfBuilt")}
        </Link>
      )}
      {automations.length === 0 ? (
        <EmptyState icon={Zap} title={t("emptyTitle")} hint={t("emptyDesc")} />
      ) : (
        <ul className="space-y-3">
          {automations.map((a, i) => (
            <AutomationCard
              index={i}
              key={a.id}
              automation={a}
              onToggle={(next) => toggleActive(a, next)}
              onEdit={() => router.push(`/automations/${a.id}/edit`)}
              onDuplicate={() => duplicate(a)}
              onLogs={() => router.push(`/automations/${a.id}/logs`)}
              onDelete={() => setPendingDelete(a)}
              t={t}
            />
          ))}
        </ul>
      )}
      <VisitsCard />
      {starters.length > 0 && (
        <section className="mt-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-2 text-sm text-(--ink-2)">{t("templatesTitle")}</h2>
          {starters.map((slug) => {
            const { name, description } = AUTOMATION_TEMPLATES[slug]
            const Icon = TEMPLATE_ICON[slug]
            return (
              <button key={slug} type="button" title={description} onClick={() => startFromTemplate(slug)} className="pill">
                <Icon aria-hidden className="size-4" />
                {name}
              </button>
            )
          })}
        </section>
      )}
      </div>

      <Dialog open={!!pendingDelete} onOpenChange={(v) => !v && setPendingDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("deleteDesc", { name: pendingDelete?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AutomationCard({
  index,
  automation,
  onToggle,
  onEdit,
  onDuplicate,
  onLogs,
  onDelete,
  t,
}: {
  index: number
  automation: Automation & { automation_steps?: AutomationStep[] }
  onToggle: (next: boolean) => void
  onEdit: () => void
  onDuplicate: () => void
  onLogs: () => void
  onDelete: () => void
  t: ReturnType<typeof useTranslations>
}) {
  const tTriggers = useTranslations("Automations.builder.triggers")
  const tPhases = useTranslations("Pipelines.phases")
  const tRelative = useTranslations("Automations.relative")
  const tRules = useTranslations("Automations.builder.rules")
  const ruleCount = countSequenceRules(readSequenceRules(automation.trigger_config))
  const phase = phaseOf(automation.trigger_config)
  const triggerLabel = automation.trigger_type === "stage_reached" && phase
    ? tTriggers("stage_reached.to", { phase: tPhases(phase) })
    : isKnownTrigger(automation.trigger_type)
      ? tTriggers(`${automation.trigger_type}.label`)
      : automation.trigger_type
  return (
    <li data-slot="card" style={{ animationDelay: `${index * 50}ms` }} className="rise overflow-hidden bg-card">
      <div className="flex items-center gap-4 p-4">
        <button
          type="button"
          onClick={onEdit}
          className="min-w-0 flex-1 text-left"
        >
          <span className="block truncate text-base font-medium text-foreground">
            {automation.name}
          </span>
          {automation.description && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{automation.description}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {readDraft(`draft:automation:${automation.id}`) && <span className="font-medium text-foreground">{t("unsaved")}</span>}
            <span>{triggerLabel}</span>
            <span aria-hidden>·</span>
            {ruleCount > 0 && (
              <span
                className="inline-flex items-center rounded-full border border-primary/20 bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary"
                data-sequence-pill
              >
                {tRules("active", { count: ruleCount })}
              </span>
            )}
            <span className="tabular-nums">
              {automation.execution_count === 1
                ? t("runs", { count: automation.execution_count })
                : t("runsPlural", { count: automation.execution_count })}
            </span>
            <span aria-hidden>·</span>
            <span>{t("lastRun", { time: formatRelative(automation.last_executed_at, tRelative) })}</span>
          </div>
        </button>

        <div className="flex items-center gap-3">
          <Switch
            checked={automation.is_active}
            onCheckedChange={(v) => onToggle(!!v)}
            aria-label={automation.is_active ? t("deactivate") : t("activate")}
          />

          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("openMenu")}
              className="reach inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[popup-open]:bg-muted"
            >
              <MoreVertical className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil className="h-4 w-4" />
                {t("edit")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onDuplicate}>
                <Copy className="h-4 w-4" />
                {t("duplicate")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onLogs}>
                <FileText className="h-4 w-4" />
                {t("viewLogs")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <Trash2 className="h-4 w-4" />
                {t("delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <SequenceRail steps={automation.automation_steps ?? []} active={automation.is_active} />
    </li>
  )
}
