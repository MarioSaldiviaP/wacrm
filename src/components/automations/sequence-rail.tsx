'use client'

import { useTranslations } from 'next-intl'
import { BellRing, CircleHelp, Clock, FileText, ListChecks, ListTodo, MessageCircle, Tag, Zap, type LucideIcon } from 'lucide-react'

import { Rail } from '@/components/ui/rail'
import type { AutomationStep } from '@/types'
import { railStops } from '@/lib/automations/rail'

const ICONS: Record<string, LucideIcon> = {
  wait: Clock,
  send_message: MessageCircle,
  send_buttons: ListChecks,
  send_list: ListChecks,
  send_template: FileText,
  add_tag: Tag,
  remove_tag: Tag,
  condition: CircleHelp,
  notify_team: BellRing,
  create_task: ListTodo,
}

/** What an automation does and when, as stops on a line. */
export function SequenceRail({ steps, active }: { steps: AutomationStep[]; active: boolean }) {
  const t = useTranslations('Automations.builder.steps')
  const tRail = useTranslations('Automations.rail')
  const stops = railStops(steps)
  if (stops.length === 0) return null
  return (
    <div className="overflow-x-auto border-t border-border/60 px-4 py-4">
      <Rail
        stops={stops.map(({ step, wait, detail }) => ({
          key: step.id,
          icon: ICONS[step.step_type] ?? Zap,
          when: wait ? tRail(wait.fromStart ? `at.${wait.unit}` : `after.${wait.unit}`, { count: wait.amount }) : tRail('now'),
          title: t(step.step_type),
          detail,
          lit: active,
        }))}
      />
    </div>
  )
}
