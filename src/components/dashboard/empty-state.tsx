import { BarChart3 } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import { cn } from '@/lib/utils'

import { useTranslations } from 'next-intl'

/** Nothing here yet: why, and the one thing to do about it (`children`). */
export function EmptyState({
  title,
  hint,
  icon: Icon = BarChart3,
  className,
  children,
}: {
  title?: string
  hint?: string
  icon?: ComponentType<{ className?: string }>
  className?: string
  children?: ReactNode
}) {
  const t = useTranslations('Dashboard.emptyState')
  const defaultTitle = t('title')
  
  return (
    <div
      className={cn(
        'flex h-full min-h-56 flex-col items-center justify-center gap-2 px-4 py-6 text-center',
        className,
      )}
    >
      <Icon aria-hidden className="mb-1 size-6 text-(--ink-3)" />
      <p className="font-medium">{title || defaultTitle}</p>
      {hint && <p className="max-w-sm text-sm text-(--ink-2)">{hint}</p>}
      {children && <div className="mt-3">{children}</div>}
    </div>
  )
}
