'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Card } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'

/** The last day of an account that looks after a portfolio. Nothing for one that doesn't. */
export function CareStrip() {
  const t = useTranslations('Care')
  const [day, setDay] = useState<{ customers: number; talked: number; kinds: Record<string, number> } | null>(null)

  useEffect(() => {
    const db = createClient()
    // The last 24 hours, not since midnight: whoever opens it early sees yesterday's work.
    const from = new Date(Date.now() - 86_400_000).toISOString()
    Promise.all([
      db.from('customer_care').select('contact_id', { count: 'exact', head: true }),
      db.from('conversations').select('id', { count: 'exact', head: true }).gte('last_message_at', from),
      db.from('care_items').select('kind').gte('created_at', from).limit(1000),
    ]).then(([customers, talked, items]) => {
      const error = customers.error ?? talked.error ?? items.error
      if (error) return console.error('[care strip]', error.message)
      const kinds: Record<string, number> = {}
      for (const { kind } of items.data ?? []) kinds[kind] = (kinds[kind] ?? 0) + 1
      setDay({ customers: customers.count ?? 0, talked: talked.count ?? 0, kinds })
    })
  }, [])

  if (!day?.customers) return null
  const facts = [
    { key: 'customers', value: day.customers, href: '/customers' },
    { key: 'talked', value: day.talked, href: '/inbox' },
    { key: 'orders', value: day.kinds.order ?? 0, href: '/service?kind=order' },
    { key: 'visits', value: day.kinds.visit ?? 0, href: '/service?kind=visit' },
    { key: 'claims', value: day.kinds.claim ?? 0, href: '/service?kind=claim' },
  ]
  return (
    <Card data-spot className="rise gap-0 py-0">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="text-[11px] text-(--ink-2) uppercase">{t('today')}</h2>
        <Link href="/service" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">{t('goService')}<ArrowRight className="size-3" aria-hidden /></Link>
      </div>
      <div className="grid grid-cols-2 gap-1 p-2 sm:grid-cols-5">
        {facts.map((f) => (
          <Link key={f.key} href={f.href} className="group rounded-[13px] p-3 transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span className="block w-fit text-[28px] leading-none font-light tabular-nums group-hover:text-primary">{f.value}</span>
            <span className="mt-1.5 block text-xs text-muted-foreground">{t(`day.${f.key}`)}</span>
          </Link>
        ))}
      </div>
    </Card>
  )
}
