'use client'

import { useEffect, useState } from 'react'

/** Something is being worked out: a small moving grid, what it is, and for how long. */
export function Thinking({ label }: { label: string }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <span role="status" className="rise inline-flex items-center gap-2 text-sm">
      <span className="thinking-grid grid grid-cols-3 gap-0.5" aria-hidden>
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="size-1 rounded-[1px] bg-primary" style={{ animationDelay: `${((i % 3) + Math.floor(i / 3)) * 110}ms` }} />
        ))}
      </span>
      <span className="thinking-label">{label}</span>
      {seconds > 0 && <span className="text-xs text-muted-foreground tabular-nums" aria-hidden>{seconds} s</span>}
    </span>
  )
}
