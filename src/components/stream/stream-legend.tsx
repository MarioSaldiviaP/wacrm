import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { cn } from '@/lib/utils'

/** Where a line ends: full if it goes on, hollow if it stopped. */
export function LineEnd({ still = false }: { still?: boolean }) {
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-full', still ? 'ring-[1.5px] ring-muted-foreground ring-inset' : 'bg-primary')} />
}

/** The two lines there are, drawn small: one that runs and one that stopped. */
function LineMark({ still = false }: { still?: boolean }) {
  return (
    <span aria-hidden className="mr-2 inline-flex items-center align-middle">
      <span className={cn('h-[1.5px] w-5', still ? 'bg-muted-foreground/60' : 'bg-primary')} />
      <LineEnd still={still} />
    </span>
  )
}

/** How many go on and how many stopped: the text that says what each line means, so nothing else has to. */
export function StreamSummary({ moving, stopped, held, each = 1, className }: { moving: number; stopped: number; /** Where most of those are, and how to go there. */ held?: { stage: string; go: (stage: ReactNode) => ReactNode }; /** How many people each line stands for. */ each?: number; className?: string }) {
  const t = useTranslations('Stream')
  return (
    <p className={cn('text-sm text-(--ink-2)', className)}>
      {t.rich('now', {
        moving,
        stopped,
        on: (chunks) => <span className="mr-5 whitespace-nowrap"><LineMark />{chunks}</span>,
        off: (chunks) => <span className="whitespace-nowrap"><LineMark still />{chunks}</span>,
      })}
      {held && t.rich('held', { stopped, ...held })}
      {each > 1 && <span className="ml-5">{t('each', { count: each })}</span>}
    </p>
  )
}

/** The same where they mean something else. */
export function StreamLegend({ moving, still }: { moving: string; still: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
      <span><LineMark />{moving}</span>
      <span><LineMark still />{still}</span>
    </p>
  )
}
