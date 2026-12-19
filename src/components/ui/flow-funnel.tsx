import { cn } from '@/lib/utils'

export interface FunnelStage {
  key: string
  label: string
  value: number
  /** One more fact under the name, e.g. the money in it. */
  note?: string
}

const W = 100
/** Half the height a band takes when everyone got there; the halos need the rest. */
const FULL = 23

/** Every stage against the first, 0 to 1. A later stage can't exceed it. */
export const funnelShares = (stages: FunnelStage[]) =>
  stages.map((s) => (stages[0]?.value ? Math.min(1, s.value / stages[0].value) : 0))

/** The band from one stage's height to the next one's, as an SVG path. */
function band(from: number, to: number) {
  return `M0 ${50 - from}C${W / 2} ${50 - from} ${W / 2} ${50 - to} ${W} ${50 - to}V${50 + to}C${W / 2} ${50 + to} ${W / 2} ${50 + from} 0 ${50 + from}Z`
}

/** How many make it from one stage to the next, read left to right. */
export function FlowFunnel({ title, hint, stages }: { title: string; hint?: string; stages: FunnelStage[] }) {
  const shares = funnelShares(stages)
  const half = shares.map((s) => Math.max(s * FULL, 0.7))
  return (
    <section className="rise rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-medium">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="overflow-x-auto">
        <ol className="group/funnel flex min-w-full gap-1">
          {stages.map((s, i) => (
            <li
              key={s.key}
              className="relative flex h-64 min-w-20 flex-1 flex-col items-center justify-between overflow-hidden rounded-lg px-2 py-3 text-center transition-[background-color,opacity] duration-200 odd:bg-muted/50 group-hover/funnel:opacity-55 hover:bg-muted hover:opacity-100!"
            >
              <svg
                viewBox={`0 0 ${W} 100`}
                preserveAspectRatio="none"
                className={cn('absolute inset-0 size-full text-primary', s.value === 0 && 'opacity-35')}
                aria-hidden
              >
                {[1.24, 1.12, 1].map((grow, layer) => (
                  <path
                    key={grow}
                    d={band(half[i] * grow, (half[i + 1] ?? half[i]) * grow)}
                    fill="currentColor"
                    fillOpacity={[0.18, 0.32, 1][layer]}
                    className="funnel-band"
                    style={{ animationDelay: `${i * 110 + (2 - layer) * 70}ms` }}
                  />
                ))}
              </svg>
              <span className="relative rounded-full bg-card/85 px-2 text-lg font-semibold tabular-nums">{s.value.toLocaleString()}</span>
              <span className="relative rounded-full bg-foreground px-2.5 py-0.5 text-xs font-semibold text-background tabular-nums">
                {Math.round(shares[i] * 100)}%
              </span>
              <span className="relative max-w-full rounded-md bg-card/85 px-1.5">
                <span className="block truncate text-xs font-medium" title={s.label}>{s.label}</span>
                {s.note && <span className="block truncate text-xs text-muted-foreground tabular-nums">{s.note}</span>}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
