'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

import { createClient } from '@/lib/supabase/client'
import { PanelSection } from './panel-section'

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
    <PanelSection title={t('today')} link={{ href: '/service', label: t('goService') }}>
      <div className="-mx-3 grid grid-cols-2 gap-1 sm:grid-cols-5">
        {facts.map((f) => (
          <Link key={f.key} href={f.href} className="group rounded-[13px] p-3 transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span className="block text-[28px] leading-none font-light tabular-nums">{f.value}</span>
            <span className="mt-2 block text-sm text-(--ink-2)">{t(`day.${f.key}`)}</span>
          </Link>
        ))}
      </div>
    </PanelSection>
  )
}
