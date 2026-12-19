'use client'

import { useTranslations } from 'next-intl'
import { CircleHelp, Clock, FileText, ListChecks, MessageCircle, Tag, Zap, type LucideIcon } from 'lucide-react'

import type { AutomationStep } from '@/types'
import { cn } from '@/lib/utils'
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
}

/** What an automation does and when, as stops on a line. */
export function SequenceRail({ steps, active }: { steps: AutomationStep[]; active: boolean }) {
  const t = useTranslations('Automations.builder.steps')
  const tRail = useTranslations('Automations.rail')
  const stops = railStops(steps)
  if (stops.length === 0) return null
  return (
    <div className="overflow-x-auto border-t border-border/60 px-4 py-4">
      <ol className="flex max-sm:flex-col">
        {stops.map(({ step, wait, detail }, i) => {
          const Icon = ICONS[step.step_type] ?? Zap
          const delay = { animationDelay: `${120 + i * 160}ms` }
          return (
            <li key={step.id} className="relative min-w-40 flex-1 pr-4 pb-4 last:pb-0 max-sm:pl-10 sm:pb-0">
              {i < stops.length - 1 && (
                <span aria-hidden className="absolute overflow-hidden rounded-full bg-border max-sm:top-7 max-sm:bottom-0 max-sm:left-[13px] max-sm:w-0.5 sm:top-[13px] sm:right-0 sm:left-7 sm:h-0.5">
                  {active && <span className="rail-fill absolute inset-0 rounded-full bg-primary" style={delay} />}
                </span>
              )}
              <span
                style={delay}
                className={cn(
                  'rail-stop relative flex size-7 items-center justify-center rounded-full max-sm:absolute max-sm:top-0 max-sm:left-0',
                  active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
              </span>
              <div className="rise sm:mt-2" style={delay}>
                <p className="text-xs font-medium text-primary tabular-nums">
                  {wait ? tRail(wait.fromStart ? `at.${wait.unit}` : `after.${wait.unit}`, { count: wait.amount }) : tRail('now')}
                </p>
                <p className="text-sm font-medium">{t(step.step_type)}</p>
                {detail && <p className="line-clamp-2 text-xs text-muted-foreground">{detail}</p>}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
