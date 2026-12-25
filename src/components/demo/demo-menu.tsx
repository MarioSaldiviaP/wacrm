'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check, Clapperboard, Loader2, Lock, LogOut, Play, RotateCcw, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuth } from '@/hooks/use-auth'
import { useErpShown } from '@/hooks/use-erp-shown'
import { useSheetGuest } from '@/hooks/use-sheet-guest'
import { demoDoor } from '@/lib/auth/demo-status'
import { readAccountBrand, writeBrandCookie } from '@/lib/brand-choice'
import { DEMO_FROM, DEMO_SHEET, INDUSTRIES } from '@/lib/demo/industries'
import { cn } from '@/lib/utils'

const post = async (url: string, body: unknown) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return res.json()
}

/** Back to the account the demo was opened from. */
export async function leaveDemo() {
  // The list leaves out every demo but the open one: the rest are real.
  const { accounts } = (await (await fetch('/api/account/mine', { cache: 'no-store' })).json()) as {
    accounts: { id: string; is_active: boolean }[]
  }
  const real = accounts.filter((a) => !a.is_active)
  const back = real.find((a) => a.id === localStorage.getItem(DEMO_FROM)) ?? real[0]
  await post('/api/account/switch', { account_id: back.id })
  const brand = readAccountBrand(back.id)
  if (brand) writeBrandCookie(brand)
  localStorage.removeItem(DEMO_SHEET)
}

/** Runs it and goes where it says: nothing of the account being left may survive. */
function useGo() {
  const t = useTranslations('Demo')
  const [busy, setBusy] = useState<string | null>(null)
  const go = async (what: string, work: () => Promise<string | void>) => {
    if (busy) return
    setBusy(what)
    try {
      window.location.assign((await work()) ?? '/dashboard')
    } catch (err) {
      console.error('[demo]', err)
      toast.error(t('failed'))
      setBusy(null)
    }
  }
  return [busy, go] as const
}

/** «Demo»: shows the CRM as it would look in each industry. Owners only. */
export function DemoMenu() {
  const t = useTranslations('Demo')
  const { account, accountRole } = useAuth()
  const [erpShown, setErpShown] = useErpShown()
  const [busy, go] = useGo()
  if (!account || accountRole !== 'owner') return null
  const open = account.demo_world
  const industry = INDUSTRIES.find((i) => i.id === open)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={t('hint')}
        className="pill h-9 shrink-0 gap-1.5 px-3 text-[13px] rail:h-11 rail:w-11 rail:justify-center rail:px-0"
        data-on={open ? '' : undefined}
      >
        <Clapperboard strokeWidth={1.5} className="size-4" />
        <span className="rail:sr-only">{t('name')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" sideOffset={6} className="w-80 max-w-[calc(100vw-2rem)]">
        {INDUSTRIES.map(({ id, erp }) => (
          <DropdownMenuItem
            key={id}
            closeOnClick={false}
            disabled={busy !== null}
            title={id === open ? t('again') : undefined}
            onClick={() =>
              void go(id, async () => {
                await post('/api/demo', { world: id })
                localStorage.removeItem(DEMO_SHEET)
                if (!open) localStorage.setItem(DEMO_FROM, account.id)
              })
            }
            className="cursor-pointer gap-2 py-1.5"
          >
            <span className="flex size-4 shrink-0 items-center justify-center">
              {busy === id ? <Loader2 className="animate-spin" /> : id === open && <Check className="text-primary" />}
            </span>
            <span className="min-w-0 flex-1 truncate">{t(`industries.${id}`)}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{erp ?? t('noErp')}</span>
            {id === open && <RotateCcw className="size-3.5! text-muted-foreground" />}
          </DropdownMenuItem>
        ))}
        {open && (
          <>
            <DropdownMenuSeparator />
            {industry?.erp && (
              <DropdownMenuCheckboxItem checked={erpShown} onCheckedChange={setErpShown} className="cursor-pointer py-1.5 pl-7.5">
                {t('withErp')}
              </DropdownMenuCheckboxItem>
            )}
            {industry && 'live' in industry && (
              <DropdownMenuItem
                closeOnClick={false}
                disabled={busy !== null}
                onClick={() =>
                  void go('live', async () => {
                    const { chat } = await post('/api/demo', { world: industry.id, live: true })
                    setErpShown(true)
                    return `/inbox?c=${chat}`
                  })
                }
                className="cursor-pointer gap-2 py-1.5"
              >
                {busy === 'live' ? <Loader2 className="animate-spin" /> : <Play />}
                {t('live', { erp: industry.erp })}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              closeOnClick={false}
              disabled={busy !== null}
              onClick={() => void go('leave', leaveDemo)}
              className="cursor-pointer gap-2 py-1.5"
            >
              {busy === 'leave' ? <Loader2 className="animate-spin" /> : <LogOut />}
              {t('back')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Says it is a demo, on every screen, and takes them back to their
 * account. To a client who came from their call sheet it says whose
 * example it is and what turns it on, and leads to what they have to do.
 */
export function DemoMark() {
  const t = useTranslations('Demo')
  const tSheet = useTranslations('Sheet')
  const { account, user } = useAuth()
  const guest = useSheetGuest()
  const [busy, go] = useGo()
  if (!account?.demo_world) return null
  const door = demoDoor(user)
  const example = guest && (
    <Link href={`${guest.door}#para-avanzar`} data-on="" className="pill ml-2 h-7 min-w-0 gap-1.5 px-3 text-xs">
      <Lock aria-hidden className="size-3 opacity-60" />
      <span className="truncate">
        {tSheet('example')}
        <span className="max-md:hidden"> · {account.name}. {tSheet('locked')}</span>
      </span>
    </Link>
  )
  if (example && !guest.visiting) return example
  const exit = (
    <button
      type="button"
      title={door ? undefined : t('back')}
      disabled={busy !== null}
      onClick={() => void go('leave', door ? async () => door : leaveDemo)}
      data-on=""
      className="pill ml-2 h-7 shrink-0 gap-1.5 pr-2 pl-3 text-xs"
    >
      {!example && (
        <>
          {t('name')}
          <span aria-hidden className="opacity-50">·</span>
        </>
      )}
      <span className={cn(example && 'xl:hidden')}>{t('exit')}</span>
      {example && <span className="max-xl:hidden">{t('back')}</span>}
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
    </button>
  )
  return (
    <>
      {example}
      {exit}
    </>
  )
}
