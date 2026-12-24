'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/hooks/use-auth'
import { useErpShown } from '@/hooks/use-erp-shown'
import { formatCurrency } from '@/lib/currency'
import { INDUSTRIES } from '@/lib/demo/industries'
import type { ErpContext } from '@/lib/demo/world'
import { cn } from '@/lib/utils'

/**
 * What the company's ERP says of this customer, to read before answering.
 * Read only. Today only the demos have it, with sample data.
 */
export function ErpPanel({ phone }: { phone: string | null }) {
  const t = useTranslations('Demo.erp')
  const { account, defaultCurrency } = useAuth()
  const [shown] = useErpShown()
  const [erp, setErp] = useState<ErpContext | null>(null)
  const industry = INDUSTRIES.find((i) => i.id === account?.demo_world)
  const world = shown && industry?.erp ? industry.id : null

  useEffect(() => {
    if (!world) return
    let gone = false
    void import('@/lib/demo/worlds').then(({ WORLDS, demoErp }) => {
      if (!gone) setErp(demoErp(WORLDS[world], phone))
    })
    return () => {
      gone = true
    }
  }, [world, phone])

  if (!world || !erp) return null
  const money = (n: number) => formatCurrency(n, defaultCurrency)
  const used = erp.credit && erp.credit.used / erp.credit.limit
  const tight = !!used && used >= 0.8

  return (
    <section className="rise" style={{ animationDelay: '150ms' }}>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
        {industry!.erp}
        <Badge variant="secondary">{t('sample')}</Badge>
      </h3>
      <div className="space-y-3 rounded-xl bg-card-2 p-4 ring-1 ring-foreground/10">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [t('code'), erp.code],
            [t('priceList'), erp.priceList],
            [t('last'), erp.document],
            [t('total'), money(erp.total)],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="truncate text-sm font-medium tabular-nums" title={value}>{value}</dd>
            </div>
          ))}
        </dl>
        {erp.credit && (
          <div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn('rail-fill block h-full rounded-full', tight ? 'bg-status-warning' : 'bg-primary')} style={{ width: `${Math.min(100, used! * 100)}%` }} />
            </div>
            <p className={cn('mt-1.5 text-xs tabular-nums', tight ? 'font-medium text-status-warning' : 'text-muted-foreground')}>
              {t('credit', { used: money(erp.credit.used), limit: money(erp.credit.limit) })}
            </p>
          </div>
        )}
        <div>
          <p className="mb-1 text-xs text-muted-foreground">{t('usual')}</p>
          <ul className="divide-y divide-border text-sm">
            {erp.usual.map((item) => (
              <li key={item.code} className="flex items-baseline gap-3 py-1.5">
                <span className="min-w-0 flex-1" title={item.code}>
                  <span className="font-medium tabular-nums">{item.quantity} {item.unit}</span> · {item.name}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{money(item.netPrice)}</span>
                <span className={cn('w-24 shrink-0 text-right text-xs tabular-nums', item.stock < item.quantity ? 'font-medium text-status-warning' : 'text-muted-foreground')}>
                  {t('stock', { count: item.stock })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
