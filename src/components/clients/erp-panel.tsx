'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Database, FileCheck, Package, ShieldCheck, UserCheck } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Rail } from '@/components/ui/rail'
import { useAuth } from '@/hooks/use-auth'
import { useErpShown } from '@/hooks/use-erp-shown'
import { formatCurrency } from '@/lib/currency'
import { INDUSTRIES } from '@/lib/demo/industries'
import type { ErpContext } from '@/lib/demo/world'
import type { ErpLine, ErpOrder } from '@/lib/erp/types'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

const NAMES: Record<string, string> = { sap_b1: 'SAP Business One', random: 'Random ERP' }

interface OrderRow {
  contact_id: string | null
  provider: string
  status: ErpOrder['status']
  customer_code: string
  lines: ErpLine[]
  net_total: number
  number: string | null
  error: string | null
  updated_at: string
}

/**
 * What the company's ERP says of this customer, to read before answering:
 * their last order from the chat and what the ERP did with it. The record
 * above it is sample data that only the demos have. `beside`: next to the
 * chat, where it looks again every time the chat moves (`movedAt`).
 */
export function ErpPanel({ contactId, phone, beside, movedAt }: { contactId: string; phone: string | null; beside?: boolean; movedAt?: string | null }) {
  const t = useTranslations('Demo.erp')
  const format = useFormatter()
  const { account, defaultCurrency } = useAuth()
  const [shown] = useErpShown()
  const [seen, setSeen] = useState<{ order?: OrderRow; erp: ErpContext | null } | null>(null)
  const industry = INDUSTRIES.find((i) => i.id === account?.demo_world)
  const world = industry?.erp ? industry.id : null
  const accountId = account && (!account.demo_world || (world && shown)) ? account.id : null

  useEffect(() => {
    if (!accountId) return
    let gone = false
    void (async () => {
      // In a demo, everybody's: what one customer takes, the next can't have.
      const rows = createClient().from('erp_orders').select('*').neq('status', 'replaced').order('created_at', { ascending: false }).limit(50)
      const { data } = await (world ? rows.eq('account_id', accountId) : rows.eq('contact_id', contactId))
      const orders = (data ?? []) as OrderRow[]
      const demo = world && (await import('@/lib/demo/worlds'))
      if (gone) return
      const placed = orders
        .filter((o) => o.status === 'created')
        .map((o) => ({ customerCode: o.customer_code, lines: o.lines, netTotal: Number(o.net_total), number: o.number }))
      setSeen({ order: orders.find((o) => o.contact_id === contactId), erp: demo ? demo.demoErp(demo.WORLDS[world], phone, placed) : null })
    })()
    return () => {
      gone = true
    }
  }, [accountId, world, contactId, phone, movedAt])

  if (!accountId || !seen || !(seen.order || seen.erp)) return null
  const { order, erp } = seen
  const money = (n: number) => formatCurrency(n, defaultCurrency)
  const used = erp?.credit && erp.credit.used / erp.credit.limit
  const tight = !!used && used >= 0.8

  return (
    <section className={cn('@container', beside ? 'mt-4 border-t border-border pt-4' : 'rise')} style={beside ? undefined : { animationDelay: '150ms' }}>
      <h3 className={cn('mb-2 flex items-center font-medium whitespace-nowrap', beside ? 'gap-1.5 px-1 text-xs text-muted-foreground' : 'gap-2 text-sm')}>
        {beside && <Database className="size-3" aria-hidden />}
        {industry?.erp ?? NAMES[order!.provider]}
        {world && <Badge variant="secondary">{t('sample')}</Badge>}
      </h3>
      <div className={cn('space-y-3', beside ? 'px-1' : 'rounded-xl bg-card-2 p-4 ring-1 ring-foreground/10')}>
        {order && <OrderRail order={order} checked={!!world} money={money} when={format.dateTime(new Date(order.updated_at), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} />}
        {erp && (
          <>
            <dl className="grid grid-cols-2 gap-3 @lg:grid-cols-4">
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
                  <span className={cn('rail-fill block h-full rounded-full transition-[width] duration-700', tight ? 'bg-status-warning' : 'bg-primary')} style={{ width: `${Math.min(100, used! * 100)}%` }} />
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
                    <span className="shrink-0 text-muted-foreground tabular-nums @max-lg:hidden">{money(item.netPrice)}</span>
                    <span className={cn('shrink-0 text-right text-xs tabular-nums @lg:w-24', item.stock < item.quantity ? 'font-medium text-status-warning' : 'text-muted-foreground')}>
                      {t('stock', { count: item.stock })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

/** How far an order got: who asks, at what price, whether the ERP lets it in and with which number. */
function OrderRail({ order, checked, money, when }: { order: OrderRow; checked: boolean; money: (n: number) => string; when: string }) {
  const t = useTranslations('Demo.erp.order')
  const { status, number, error } = order
  const refused = status === 'rejected'
  const unclear = status === 'sending' || status === 'unknown'
  // Read-only connections quote without asking the ERP: only what got past it is approved.
  const approved = status === 'created' || unclear || (status === 'quoted' && checked)
  const next = refused ? 'person' : unclear ? 'unclear' : status === 'review' ? 'review' : 'quoted'
  return (
    <>
      <Rail
        dense
        stops={[
          { key: 'customer', icon: UserCheck, when: t('customer'), title: t('known'), detail: !checked && order.customer_code, lit: true },
          { key: 'prices', icon: Package, when: t('prices'), title: money(Number(order.net_total)), detail: t('net', { count: order.lines.length }), lit: true },
          { key: 'credit', icon: ShieldCheck, when: t('credit'), title: t(refused ? 'refused' : approved ? 'approved' : 'unchecked'), lit: approved, failed: refused },
          { key: 'number', icon: FileCheck, when: t('number'), title: number ?? t(next), detail: number && when, lit: status === 'created', failed: unclear },
        ]}
      />
      {error && <p className="text-sm text-status-warning first-letter:uppercase">{error}</p>}
    </>
  )
}
