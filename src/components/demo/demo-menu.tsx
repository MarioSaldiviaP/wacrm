'use client'

import { useState } from 'react'
import { Check, Loader2, Play, RotateCcw } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { DropdownMenuCheckboxItem, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/hooks/use-auth'
import { useErpShown } from '@/hooks/use-erp-shown'
import { readAccountBrand, writeBrandCookie } from '@/lib/brand-choice'
import { DEMO_FROM, DEMO_SHEET, INDUSTRIES } from '@/lib/demo/industries'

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

/**
 * The industries the system can be seen in, inside the menu of businesses:
 * each one is another business to open, and you leave it by opening yours.
 */
export function DemoItems() {
  const t = useTranslations('Demo')
  const { account } = useAuth()
  const [erpShown, setErpShown] = useErpShown()
  const [busy, go] = useGo()
  if (!account) return null
  const open = account.demo_world
  const industry = INDUSTRIES.find((i) => i.id === open)

  return (
    <>
      <p className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">{t('hint')}</p>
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
            {busy === id ? <Loader2 className="animate-spin" /> : id === open && <Check />}
          </span>
          <span className="min-w-0 flex-1 truncate">{t(`industries.${id}`)}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{erp ?? t('noErp')}</span>
          {id === open && <RotateCcw className="size-3.5! text-muted-foreground" />}
        </DropdownMenuItem>
      ))}
      {industry?.erp && (
        <DropdownMenuCheckboxItem checked={erpShown} onCheckedChange={setErpShown} className="cursor-pointer py-1.5 pl-8">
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
    </>
  )
}
