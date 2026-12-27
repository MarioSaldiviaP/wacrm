import type { CSSProperties } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { cn } from '@/lib/utils'

/** A stage's name and who is in it: the top of its stretch of the current. */
export function StageHead({
  name,
  here = 0,
  mark,
  stopped = 0,
  note,
  sets,
  share,
  focus = false,
  open = false,
  quiet = false,
  href,
  onSelect,
  onLit,
  className,
}: {
  name: string
  here?: number
  /** What stands in the place of how many are here: a day, a word. */
  mark?: string
  /** Of those, how many nobody touched in a week. */
  stopped?: number
  note?: string
  /** What getting here starts. */
  sets?: string
  /** How many of those who came in got this far, 0 to 1. */
  share?: number
  /** It is the one you are on. */
  focus?: boolean
  /** What it leads to is open. */
  open?: boolean
  /** Its name and how many; the rest is there for whoever points at it. */
  quiet?: boolean
  /** Where it leads: a page, or something to do on this one. */
  href?: string
  onSelect?: () => void
  onLit?: (on: boolean) => void
  className?: string
}) {
  const t = useTranslations('Pipelines.board')
  const held = stopped > 0 && (
    <span className="flex items-center gap-1.5 truncate text-xs text-foreground/85">
      <span aria-hidden className="size-2 shrink-0 rounded-full ring-[1.5px] ring-muted-foreground ring-inset" />
      {t('stopped', { count: stopped })}
    </span>
  )
  const inside = (
    <>
      <span className={cn('text-sm', quiet ? 'line-clamp-2 leading-tight text-(--ink-2) max-sm:text-[11px] max-sm:tracking-tight max-sm:hyphens-auto max-sm:wrap-anywhere' : 'block truncate font-medium')} title={name}>{name}</span>
      {(href || onSelect) && (
        <ArrowUpRight
          aria-hidden
          className={cn(
            'absolute top-3 right-2 size-4 rounded text-foreground opacity-0 transition duration-200 group-hover:opacity-100 group-focus-visible:opacity-100',
            open && 'rotate-90 opacity-100',
            // On a phone it would stand on the name, and there is no hand to point with.
            quiet && 'max-sm:hidden',
          )}
        />
      )}
      <span className={cn('mt-1 flex items-baseline gap-2', quiet && 'h-8 items-end')}>
        {mark ? (
          <span className={cn('leading-none font-light tracking-tight whitespace-nowrap tabular-nums', String(mark).length > 7 ? 'text-base' : 'text-2xl')}>{mark}</span>
        ) : (
          <span className={cn('text-[32px] leading-none font-light tracking-tight tabular-nums', !here && 'text-(--ink-3)')}>
            <span className="sr-only">{here}</span>
            <span aria-hidden className="count" style={{ '--n': here } as CSSProperties} />
          </span>
        )}
        {!quiet && held}
        {sets && (
          <span title={t('sets', { what: sets })} className="shrink-0 max-sm:hidden">
            <Zap aria-hidden className="size-3.5 text-primary" />
            <span className="sr-only">{t('sets', { what: sets })}</span>
          </span>
        )}
      </span>
      {quiet ? (
        <span className={cn('mt-2 flex h-4 flex-wrap items-center gap-x-2 overflow-hidden text-xs text-(--ink-2) tabular-nums transition-opacity duration-200 group-focus-visible:opacity-100 max-sm:hidden', !focus && 'opacity-0')}>
          {held}
          <span className="truncate">{note}</span>
        </span>
      ) : (
        note !== undefined && <span className="mt-1.5 block min-h-4 truncate text-xs text-muted-foreground tabular-nums">{note}</span>
      )}
      {share !== undefined && !quiet && (
        <span aria-hidden className="mt-2 block h-0.5 rounded-full bg-(--fill-2)">
          <span className={cn('block h-full origin-left rounded-full transition-transform duration-500 ease-out', focus ? 'bg-primary' : 'bg-(--ink-3)')} style={{ transform: `scaleX(${share})` }} />
        </span>
      )}
    </>
  )
  const props = {
    onPointerEnter: onLit && (() => onLit(true)),
    onPointerLeave: onLit && (() => onLit(false)),
    className: cn(
      'group relative px-3 pt-4 pb-3 text-left transition-opacity duration-220',
      // Whatever its name takes, every figure stands on the same line.
      quiet ? 'flex flex-col justify-end max-sm:px-(--side,0.25rem)' : 'block',
      (href || onSelect) && 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
      open && 'rounded-2xl bg-(--fill)',
      className,
    ),
  }
  if (href) return <Link href={href} {...props}>{inside}</Link>
  if (onSelect) return <button type="button" aria-pressed={open} onClick={onSelect} {...props}>{inside}</button>
  return <div {...props}>{inside}</div>
}
