import { useTranslations } from 'next-intl'

import { cn } from '@/lib/utils'

/** The two lines there are, drawn: one that runs and one that stopped. */
export function StreamLegend({ moving, still, each = 1, className }: { moving?: string; still?: string; /** How many people each line stands for. */ each?: number; className?: string }) {
  const t = useTranslations('Stream')
  return (
    <p className={cn('flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground', className)}>
      <span className="flex items-center">
        <span aria-hidden className="aurora-live h-[1.5px] w-7" />
        <span aria-hidden className="mr-2 size-2 rounded-full bg-primary" />
        {moving ?? t('moving')}
      </span>
      <span className="flex items-center">
        <span aria-hidden className="h-px w-7 bg-muted-foreground/60" />
        <span aria-hidden className="mr-2 size-2 rounded-full ring-[1.5px] ring-muted-foreground ring-inset" />
        {still ?? t('still')}
      </span>
      {each > 1 && <span className="tabular-nums">{t('each', { count: each })}</span>}
    </p>
  )
}
