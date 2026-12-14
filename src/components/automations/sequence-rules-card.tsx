"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, ShieldCheck } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  countSequenceRules,
  draftSequenceRules,
  readSequenceRules,
  withSequenceRules,
  type SequenceRules,
} from "@/lib/automations/sequence-rules"
import { browserTimeZone, listTimeZones } from "@/lib/automations/time-of-day"

// ------------------------------------------------------------
// "Sequence rules" card of the automation builder.
//
// Sits between the trigger and the steps. Everything it edits lives in
// `trigger_config.rules`; the engine reads it every time one of the
// automation's waits comes due (src/lib/automations/sequence-rules.ts).
// ------------------------------------------------------------

export interface RuleTag {
  id: string
  name: string
  color?: string | null
}

export interface RuleStage {
  id: string
  name: string
  pipeline_id: string
}

export interface RulePipeline {
  id: string
  name: string
}

const DEFAULT_HOURS = "09:00-20:30"

type ToggleKey =
  | "stop_on_reply"
  | "stop_on_human"
  | "open_question_only"
  | "service_window_only"

const TOGGLES: { key: ToggleKey; label: string }[] = [
  { key: "stop_on_reply", label: "stopOnReply" },
  { key: "stop_on_human", label: "stopOnHuman" },
  { key: "open_question_only", label: "openQuestion" },
  { key: "service_window_only", label: "serviceWindow" },
]

export function SequenceRulesCard({
  config,
  onChange,
  tags,
  pipelines,
  stages,
}: {
  config: Record<string, unknown>
  onChange: (c: Record<string, unknown>) => void
  tags: RuleTag[]
  pipelines: RulePipeline[]
  stages: RuleStage[]
}) {
  const t = useTranslations("Automations.builder.rules")
  const [open, setOpen] = useState(false)
  const rules = draftSequenceRules(config)
  // The summary counts what the engine will actually apply.
  const active = countSequenceRules(readSequenceRules(config))

  function patch(next: Partial<SequenceRules>) {
    onChange(withSequenceRules(config, { ...rules, ...next }))
  }

  function toggleId(key: "skip_tag_ids" | "skip_stage_ids", id: string) {
    const current = rules[key] ?? []
    patch({
      [key]: current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    })
  }

  const [from, to] = (rules.hours ?? DEFAULT_HOURS).split("-")
  const zone = rules.timezone ?? browserTimeZone()

  return (
    <div className="z-10 w-full max-w-[320px] sm:w-80" data-sequence-rules>
      <div className="rounded-lg border border-border border-l-4 border-l-violet-500 bg-card shadow-lg">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex w-full items-center gap-3 px-4 py-3 text-left"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-500/10 text-violet-400">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-wide text-violet-300">
              {t("title")}
            </div>
            <div className="truncate text-sm font-medium text-foreground">
              {active === 0 ? t("none") : t("active", { count: active })}
            </div>
          </div>
          <ChevronDown
            className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")}
          />
        </button>
        {open && (
          <div className="space-y-3 border-t border-border px-4 py-3">
            <p className="text-[11px] text-muted-foreground">{t("intro")}</p>

            {TOGGLES.map(({ key, label }) => (
              <label key={key} className="flex items-start gap-3">
                <Switch
                  checked={rules[key] === true}
                  onCheckedChange={(v) => patch({ [key]: !!v })}
                  aria-label={t(label)}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-foreground">{t(label)}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {t(`${label}Hint`)}
                  </span>
                </span>
              </label>
            ))}

            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">
                {t("skipTags")}
              </div>
              {tags.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">{t("noTags")}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((tag) => (
                    <Chip
                      key={tag.id}
                      on={(rules.skip_tag_ids ?? []).includes(tag.id)}
                      onClick={() => toggleId("skip_tag_ids", tag.id)}
                    >
                      {tag.name}
                    </Chip>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">
                {t("skipStages")}
              </div>
              {stages.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">{t("noStages")}</p>
              ) : (
                <div className="space-y-2">
                  {pipelines
                    .filter((p) => stages.some((s) => s.pipeline_id === p.id))
                    .map((p) => (
                      <div key={p.id}>
                        <div className="mb-1 text-[11px] text-muted-foreground">{p.name}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {stages
                            .filter((s) => s.pipeline_id === p.id)
                            .map((s) => (
                              <Chip
                                key={s.id}
                                on={(rules.skip_stage_ids ?? []).includes(s.id)}
                                onClick={() => toggleId("skip_stage_ids", s.id)}
                              >
                                {s.name}
                              </Chip>
                            ))}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div>
              <label className="flex items-start gap-3">
                <Switch
                  checked={Boolean(rules.hours)}
                  onCheckedChange={(v) =>
                    patch(
                      v
                        ? { hours: DEFAULT_HOURS, timezone: zone }
                        : { hours: undefined, timezone: undefined },
                    )
                  }
                  aria-label={t("hours")}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-foreground">{t("hours")}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {t("hoursHint")}
                  </span>
                </span>
              </label>
              {rules.hours && (
                <div className="mt-2 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        {t("from")}
                      </label>
                      <Input
                        type="time"
                        value={from ?? ""}
                        onChange={(e) =>
                          patch({ hours: `${e.target.value}-${to ?? ""}`, timezone: zone })
                        }
                        className="bg-muted text-foreground"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        {t("to")}
                      </label>
                      <Input
                        type="time"
                        value={to ?? ""}
                        onChange={(e) =>
                          patch({ hours: `${from ?? ""}-${e.target.value}`, timezone: zone })
                        }
                        className="bg-muted text-foreground"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      {t("timezone")}
                    </label>
                    <select
                      value={zone}
                      onChange={(e) => patch({ timezone: e.target.value })}
                      className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
                    >
                      {listTimeZones(zone).map((z) => (
                        <option key={z} value={z}>
                          {z}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        on
          ? "border-primary bg-primary/15 text-primary"
          : "border-border bg-muted text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  )
}
