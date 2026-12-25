import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

export interface RailStop {
  key: string
  icon: LucideIcon
  /** When. */
  when: ReactNode
  /** What. */
  title: ReactNode
  detail?: ReactNode
  /** Done, or working. */
  lit: boolean
  /** It could not be done. */
  failed?: boolean
}

/** What happens and when, as stops on a line. It stands up where there is no room. */
export function Rail({ stops, dense }: { stops: RailStop[]; dense?: boolean }) {
  return (
    <div className="@container">
      <ol className="flex @max-lg:flex-col">
        {stops.map(({ key, icon: Icon, when, title, detail, lit, failed }, i) => {
          const delay = { animationDelay: `${120 + i * 160}ms` }
          return (
            <li key={key} className={cn('relative flex-1 pb-4 last:pb-0 @max-lg:pl-10 @lg:pb-0', dense ? 'min-w-24 pr-2' : 'min-w-40 pr-4')}>
              {i < stops.length - 1 && (
                <span aria-hidden className="absolute overflow-hidden rounded-full bg-border @max-lg:top-7 @max-lg:bottom-0 @max-lg:left-[13px] @max-lg:w-0.5 @lg:top-[13px] @lg:right-0 @lg:left-7 @lg:h-0.5">
                  {stops[i + 1].lit && <span className="rail-fill absolute inset-0 rounded-full bg-primary" style={delay} />}
                </span>
              )}
              <span
                style={delay}
                className={cn(
                  'rail-stop relative flex size-7 items-center justify-center rounded-full bg-muted @max-lg:absolute @max-lg:top-0 @max-lg:left-0',
                  failed ? 'text-status-warning' : lit ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
              </span>
              <div className="rise @lg:mt-2" style={delay}>
                <p className={cn('text-xs font-medium tabular-nums', failed ? 'text-status-warning' : 'text-primary')}>{when}</p>
                <p className="text-sm font-medium">{title}</p>
                {detail && <p className="line-clamp-2 text-xs text-muted-foreground">{detail}</p>}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
