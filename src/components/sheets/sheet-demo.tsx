'use client'

import { useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { Clapperboard, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { visitedSheet } from '@/hooks/use-sheet-guest'
import { DEFAULT_BRAND_ID, type BrandId } from '@/lib/brand'
import { readAccountBrand, readBrandCookie, rememberAccountBrand, writeBrandCookie } from '@/lib/brand-choice'
import { DEMO_FROM, DEMO_SHEET, INDUSTRIES, type IndustryId } from '@/lib/demo/industries'

export interface SheetDemo {
  /** It is already open for them in this browser: its pages are links. */
  ready?: boolean
  /** The industry of the call. Without one they choose. */
  world?: IndustryId
  /** The page that is on its way. */
  busy: string | null
  open: (to: string, world: IndustryId) => Promise<void>
}

/**
 * What is open in this browser: the example of whoever came in by a
 * sheet, or some example of somebody with an account (`visiting`), who
 * may not have opened it from here.
 */
export type SheetReady = boolean | 'visiting'

const never = () => () => {}
const visitedDoor = () => visitedSheet()?.door ?? null

const ask = (url: string, world: IndustryId) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ world }) }).catch(() => null)

/** The rest of the system, with an industry's made-up business in it, opened from a sheet. */
export function useSheetDemo(
  slug: string,
  about: { company?: string; world?: IndustryId; brand?: BrandId; ready?: SheetReady },
  onOut: () => void,
): SheetDemo {
  const t = useTranslations('Sheet.demo')
  const door = `/r/${slug}`
  const last = useSyncExternalStore(never, visitedDoor, () => null)
  const [busy, setBusy] = useState<string | null>(null)
  return {
    ready: about.ready === 'visiting' ? last === door : about.ready,
    world: about.world,
    busy,
    open: async (to, world) => {
      setBusy(to)
      let res = await ask(`/api/r/${slug}/demo`, world)
      // Signed in to the CRM in this browser: it opens from their own account, looking as it does to the client.
      if (res?.status === 409) {
        res = await ask('/api/demo', world)
        if (res?.ok) {
          const { from } = (await res.json()) as { from: string | null }
          if (from) {
            // Going back to their account brings its brand back.
            localStorage.setItem(DEMO_FROM, from)
            if (!readAccountBrand(from)) rememberAccountBrand(from, readBrandCookie() ?? DEFAULT_BRAND_ID)
          }
          localStorage.setItem(DEMO_SHEET, JSON.stringify({ door, company: about.company }))
          if (about.brand) writeBrandCookie(about.brand)
        }
      }
      if (res?.ok) return window.location.assign(to)
      setBusy(null)
      if (res?.status === 401) onOut()
      else toast.error(t('failed'))
    },
  }
}

/**
 * Opens a page of the system with a made-up business in it: theirs at
 * once, or the one they pick. `children` may draw it all by itself,
 * knowing whether it is on its way.
 */
export function DemoButton({
  demo,
  to,
  children,
  ...looks
}: {
  demo: SheetDemo
  to: string
  children: ReactNode | ((busy: boolean) => ReactNode)
  className: string
  title?: string
  'data-nav-item'?: boolean
  'data-active'?: boolean
  'data-on'?: ''
}) {
  const t = useTranslations('Demo.industries')
  const tSheet = useTranslations('Sheet.demo')
  const { ready, world, busy, open } = demo
  const face =
    typeof children === 'function' ? (
      children(busy === to)
    ) : (
      <>
        {busy === to ? <Loader2 className="size-4 animate-spin" /> : <Clapperboard className="size-4" />}
        {busy === to ? tSheet('busy') : children}
      </>
    )
  const shown = { title: tSheet('hint'), ...looks }
  if (ready)
    return (
      <Link href={to} aria-current={looks['data-active'] ? 'page' : undefined} {...shown}>
        {face}
      </Link>
    )
  if (world)
    return (
      <button type="button" disabled={busy !== null} onClick={() => void open(to, world)} {...shown}>
        {face}
      </button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={busy !== null} {...shown}>
        {face}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-60">
        {INDUSTRIES.map(({ id }) => (
          <DropdownMenuItem key={id} onClick={() => void open(to, id)} className="cursor-pointer py-1.5">
            {t(id)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
