import type { AutomationStep } from '@/types'

export interface RailStop {
  step: AutomationStep
  /** How long after the start, or after the stop before it. Absent = at once. */
  wait?: { amount: number; unit: 'minutes' | 'hours' | 'days'; fromStart: boolean }
  detail?: string
}

/** The main line of an automation: each action with the wait that precedes it. */
export function railStops(steps: AutomationStep[]): RailStop[] {
  const stops: RailStop[] = []
  let wait: RailStop['wait']
  let last: AutomationStep | undefined
  for (const step of steps.filter((s) => !s.parent_step_id).sort((a, b) => a.position - b.position)) {
    const c = step.step_config as Record<string, unknown>
    if (step.step_type === 'wait') {
      wait = { amount: Number(c.amount), unit: c.unit as 'minutes', fromStart: c.from === 'start' }
      last = step
      continue
    }
    const detail = [c.text, c.body, typeof c.template_name === 'string' && c.template_name.replace(/_/g, ' ').replace(/^./, (l) => l.toUpperCase()), c.title].find((v) => typeof v === 'string' && v)
    stops.push({ step, ...(wait && { wait }), ...(detail ? { detail: detail as string } : {}) })
    wait = last = undefined
  }
  // A wait with nothing after it still shows, or the line would hide it.
  if (last) stops.push({ step: last, wait })
  return stops
}
