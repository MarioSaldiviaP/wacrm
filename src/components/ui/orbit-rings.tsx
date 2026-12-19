export interface Ring {
  key: string
  label: string
  value: number
  total: number
}

const SHADES = ['text-primary', 'text-primary/60', 'text-primary/35']
const DOTS = ['bg-primary', 'bg-primary/60', 'bg-primary/35']

/** Up to three rates of one same total, one ring each, with their figures. */
export function OrbitRings({ rings }: { rings: Ring[] }) {
  const share = (r: Ring) => (r.total ? Math.min(1, r.value / r.total) : 0)
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 120 120" className="size-28 shrink-0 -rotate-90" aria-hidden>
        {rings.map((r, i) => {
          const radius = 52 - i * 14
          return (
            <g key={r.key} fill="none" strokeWidth="9" strokeLinecap="round" className={SHADES[i]}>
              <circle cx="60" cy="60" r={radius} className="stroke-muted" />
              {share(r) > 0 && (
                <circle
                  cx="60"
                  cy="60"
                  r={radius}
                  pathLength="100"
                  stroke="currentColor"
                  strokeDasharray={`${share(r) * 100} 100`}
                  className="ring-draw"
                  style={{ animationDelay: `${120 + i * 120}ms` }}
                />
              )}
            </g>
          )
        })}
      </svg>
      <dl className="min-w-0 flex-1 space-y-2">
        {rings.map((r, i) => (
          <div key={r.key} className="flex items-center gap-2 text-sm">
            <span className={`size-2 shrink-0 rounded-full ${DOTS[i]}`} aria-hidden />
            <dt className="min-w-0 flex-1 text-xs text-muted-foreground">{r.label}</dt>
            <dd className="font-semibold tabular-nums">
              {r.total ? `${Math.round(share(r) * 100)}%` : '—'}
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">{r.value}/{r.total}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
