'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import type { PhoneHealth } from '@/lib/whatsapp/phone-health'
import { cn } from '@/lib/utils'

const DOT_CLASS: Partial<Record<PhoneHealth['quality'] | PhoneHealth['state'], string>> = {
  YELLOW: 'bg-status-warning',
  RED: 'bg-status-critical',
  disconnected: 'bg-status-critical',
  unavailable: 'bg-muted-foreground/60',
}

/**
 * Where the chip asks. The answer is cached by the browser for five
 * minutes (it costs a call to Meta), and a browser caches by address —
 * so the address names the business. Without that, switching business
 * kept showing the previous one's number, or "not connected", until
 * the cache ran out.
 */
export function healthUrl(accountId: string): string {
  return `/api/whatsapp/health?account=${encodeURIComponent(accountId.slice(0, 8))}`
}

/** A demo has no number of its own (migration 085): it shows a healthy one. */
const SAMPLE: PhoneHealth = {
  state: 'connected',
  displayPhoneNumber: '+56 9 0000 0100',
  quality: 'GREEN',
  limit: { kind: 'tier', perDay: 10_000 },
}

/** The number the business writes from, as Meta sees it. */
export function usePhoneHealth(): PhoneHealth | null {
  const { accountId, account } = useAuth()
  const [real, setHealth] = useState<PhoneHealth | null>(null)

  useEffect(() => {
    if (!accountId) return
    let cancelled = false
    fetch(healthUrl(accountId))
      .then((res) => (res.ok ? (res.json() as Promise<PhoneHealth>) : null))
      .then((body) => {
        if (!cancelled && body) setHealth(body)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [accountId])

  return account?.demo_world ? SAMPLE : real
}

/** Says something only when that number needs a look: a healthy one is just how it should be. */
export function WhatsAppHealthChip({ className }: { className?: string }) {
  const t = useTranslations('Dashboard.overview.health')
  const format = useFormatter()
  const health = usePhoneHealth()

  const dot = health && DOT_CLASS[health.state === 'connected' ? health.quality : health.state]
  if (!health || !dot) return null

  const limit =
    health.limit?.kind === 'unlimited'
      ? t('unlimited')
      : health.limit
        ? t('perDay', { count: format.number(health.limit.perDay, { notation: 'compact' }) })
        : null

  const label =
    health.state === 'disconnected'
      ? t('disconnected')
      : health.state === 'unavailable'
        ? t('unavailable')
        : [health.displayPhoneNumber, t(`quality.${health.quality}`), limit].filter(Boolean).join(' · ')

  return (
    <Link
      href="/settings?tab=whatsapp"
      title={t('title')}
      className={cn('inline-flex max-w-full items-center gap-2', className)}
    >
      <span className={cn('size-2 shrink-0 rounded-full', dot)} aria-hidden />
      <span className="truncate">{label}</span>
    </Link>
  )
}
