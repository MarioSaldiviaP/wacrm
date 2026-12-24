'use client'

import { useState, type ReactNode } from 'react'
import { Clapperboard, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DEMO_FROM, INDUSTRIES, type IndustryId } from '@/lib/demo/industries'

export interface SheetDemo {
  /** The industry of the call. Without one they choose. */
  world?: IndustryId
  /** The page that is on its way. */
  busy: string | null
  open: (to: string, world: IndustryId) => Promise<void>
}

const ask = (url: string, world: IndustryId) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ world }) }).catch(() => null)

/** The CRM itself, with an industry's made-up business in it, opened from a sheet. */
export function useSheetDemo(slug: string, world: IndustryId | undefined, onOut: () => void): SheetDemo {
  const t = useTranslations('Sheet.demo')
  const [busy, setBusy] = useState<string | null>(null)
  return {
    world,
    busy,
    open: async (to, world) => {
      setBusy(to)
      let res = await ask(`/api/r/${slug}/demo`, world)
      // Signed in to the CRM in this browser: it opens from their own account.
      if (res?.status === 409) {
        res = await ask('/api/demo', world)
        if (res?.ok) localStorage.setItem(DEMO_FROM, (await res.json()).from)
      }
      if (res?.ok) return window.location.assign(to)
      setBusy(null)
      if (res?.status === 401) onOut()
      else toast.error(t('failed'))
    },
  }
}

/** Opens a page of the CRM as a demo: theirs at once, or the one they pick. */
export function DemoButton({ demo, to, className, children }: { demo: SheetDemo; to: string; className: string; children: ReactNode }) {
  const t = useTranslations('Demo.industries')
  const tSheet = useTranslations('Sheet.demo')
  const { world, busy, open } = demo
  const face = (
    <>
      {busy === to ? <Loader2 className="size-4 animate-spin" /> : <Clapperboard className="size-4" />}
      {busy === to ? tSheet('busy') : children}
    </>
  )
  if (world)
    return (
      <button type="button" disabled={busy !== null} onClick={() => void open(to, world)} title={tSheet('hint')} className={className}>
        {face}
      </button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={busy !== null} title={tSheet('hint')} className={className}>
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
