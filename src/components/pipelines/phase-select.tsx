"use client";

import { useTranslations } from "next-intl";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PHASES, type Phase } from "@/lib/pipeline-path";

/** Picks a step of the path every sale takes, each with what it means. */
export function PhaseSelect({
  value,
  onChange,
  label,
  placeholder,
  ...trigger
}: {
  value: Phase | null;
  onChange: (phase: Phase) => void;
  label: string;
  placeholder: string;
} & Pick<React.ComponentProps<typeof SelectTrigger>, "size" | "className">) {
  const t = useTranslations("Pipelines.phases");
  return (
    <Select
      items={PHASES.map((phase) => ({ value: phase, label: t(phase) }))}
      value={value}
      onValueChange={(phase) => phase && onChange(phase)}
    >
      <SelectTrigger {...trigger} aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false} className="w-72 max-w-[calc(100vw-2rem)]">
        {PHASES.map((phase) => (
          <SelectItem key={phase} value={phase}>
            <span className="w-20 shrink-0">{t(phase)}</span>
            <span className="truncate text-xs leading-5 text-muted-foreground">{t(`what.${phase}`)}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
