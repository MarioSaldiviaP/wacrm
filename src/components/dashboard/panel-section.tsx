import type { ReactNode } from 'react'
import Link from 'next/link'

import { cn } from '@/lib/utils'

/** A part of the dashboard: its name, where it leads and what it says. */
export function PanelSection({ title, hint, link, className, children }: { title: string; hint?: string; link: { href: string; label: string }; className?: string; children: ReactNode }) {
  return (
    <section className={cn('min-w-0 rounded-xl bg-card p-4 sm:px-5', className)}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-base font-medium" title={hint}>{title}</h2>
        <Link href={link.href} className="reach shrink-0 rounded text-xs text-(--ink-2) underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          {link.label}
        </Link>
      </div>
      {children}
    </section>
  )
}
