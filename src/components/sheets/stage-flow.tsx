'use client'

import type { CSSProperties, ReactNode } from 'react'

import { ProcessStream } from '@/components/stream/process-stream'
import type { Traveler } from '@/lib/stream'

export interface FlowStage {
  key: string
  head: ReactNode
  /** Before the stage's name, and after the current. */
  above?: ReactNode
  below?: ReactNode
}

/**
 * A process with something to read at each stage. Where there is room its
 * stages stand side by side and the current runs across; where there is
 * not, they stack and the same current runs down beside them. It answers
 * to the `@container` it sits in, not to the screen.
 */
export function StageFlow({
  stages,
  people,
  lit = null,
  onLit,
  tell,
  tall,
  bar,
}: {
  stages: FlowStage[]
  people: Traveler[]
  lit?: ReadonlySet<string> | null
  onLit?: (ids: ReadonlySet<string> | null) => void
  tell?: (id: string) => ReactNode
  /** The height of the current when it runs across. */
  tall: string
  /** Between what goes above and the stages. */
  bar?: ReactNode
}) {
  return (
    <div
      className="grid grid-cols-[4.25rem_minmax(0,1fr)] grid-rows-[auto_repeat(var(--stages),minmax(0,1fr))] @4xl:grid-cols-[repeat(var(--stages),minmax(0,1fr))] @4xl:grid-rows-[auto_auto_auto_var(--tall)_auto]"
      style={{ '--stages': stages.length, '--tall': tall } as CSSProperties}
    >
      <div className="col-span-full row-start-1 @4xl:row-start-2">{bar}</div>
      <div className="relative col-start-1 row-start-2 -row-end-1 @4xl:col-span-full @4xl:row-start-4 @4xl:row-end-auto">
        <ProcessStream className="absolute inset-0 h-auto" people={people} stages={stages.length} lit={lit} onLit={onLit} tell={tell} />
      </div>
      {stages.map((stage, i) => (
        <section
          key={stage.key}
          style={{ '--here': i + 1, '--row': i + 2 } as CSSProperties}
          className="col-start-2 row-start-(--row) flex min-w-0 flex-col justify-center py-3 @4xl:contents"
        >
          <div className="min-w-0 @4xl:col-start-(--here) @4xl:row-start-1">{stage.above}</div>
          <div className="min-w-0 @4xl:col-start-(--here) @4xl:row-start-3">{stage.head}</div>
          <div className="min-w-0 @4xl:col-start-(--here) @4xl:row-start-5">{stage.below}</div>
        </section>
      ))}
    </div>
  )
}
