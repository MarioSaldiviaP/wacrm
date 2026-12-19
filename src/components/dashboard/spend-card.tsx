'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { AudioLines, PhoneCall, Server, Sparkles, Wallet } from 'lucide-react'

import { Bar, StatTile } from '@/components/dashboard/stat-tile'
import { Card } from '@/components/ui/card'

type Failed = { error: string }
interface Spend {
  twilio: { balance: number; currency: string; monthCost: number; monthMinutes: number } | Failed | null
  elevenlabs: { used: number; limit: number; resetAt: string | null; planUsd: number } | Failed | null
  ai: { usd: number; calls: number; unpriced: number } | Failed
  fixedInfraUsd: number
}

const usd = (n: number) => `US$${n.toFixed(2)}`

// Operator-only strip: renders nothing unless /api/spend answers (it 404s
// for every account but the one in SPEND_ACCOUNT_ID).
export function SpendCard() {
  const t = useTranslations('Dashboard.overview.spend')
  const [data, setData] = useState<Spend | null>(null)

  useEffect(() => {
    fetch('/api/spend')
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null))
  }, [])

  if (!data) return null

  const tw = data.twilio
  const el = data.elevenlabs
  const ai = data.ai
  const twCost = tw && !('error' in tw) ? tw.monthCost : null
  const elCost = el && !('error' in el) ? el.planUsd : null
  const aiCost = 'error' in ai ? null : ai.usd
  const total = data.fixedInfraUsd + (twCost ?? 0) + (elCost ?? 0) + (aiCost ?? 0)
  // A source that didn't answer must not pass for a source that cost nothing.
  const missing = [
    twCost === null && t('twilio'),
    elCost === null && t('voice'),
    (aiCost === null || (!('error' in ai) && ai.unpriced > 0)) && t('ai'),
  ].filter(Boolean)
  const tiles = [
    {
      icon: PhoneCall,
      title: t('twilio'),
      value: !tw ? t('notConfigured') : 'error' in tw ? t('failed') : usd(tw.monthCost),
      foot:
        tw && !('error' in tw)
          ? t('twilioFoot', { minutes: Math.round(tw.monthMinutes), balance: usd(tw.balance) })
          : '',
    },
    {
      icon: AudioLines,
      title: t('voice'),
      value: !el ? t('notConfigured') : 'error' in el ? t('failed') : el.used.toLocaleString(),
      chart:
        el && !('error' in el) ? (
          <Bar total={el.limit} parts={[[el.used, 'bg-primary']]} />
        ) : undefined,
      foot:
        el && !('error' in el)
          ? t('voiceFoot', {
              plan: usd(el.planUsd),
              percent: el.limit ? Math.round((el.used / el.limit) * 100) : 0,
              reset: el.resetAt ? new Date(el.resetAt).toLocaleDateString() : '—',
            })
          : '',
    },
    {
      icon: Sparkles,
      title: t('ai'),
      value: 'error' in ai ? t('failed') : usd(ai.usd),
      foot: 'error' in ai ? '' : t('aiFoot', { calls: ai.calls }),
    },
    { icon: Server, title: t('infra'), value: usd(data.fixedInfraUsd), foot: t('infraFoot') },
    {
      icon: Wallet,
      title: t('total'),
      value: usd(total),
      foot: missing.length ? t('totalPartial', { missing: missing.join(', ') }) : t('totalFoot'),
    },
  ]

  return (
    <Card className="p-4">
      <h2 className="text-base font-medium">{t('title')}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tiles.map((tile, i) => (
          <StatTile key={tile.title} index={i} flat {...tile} />
        ))}
      </div>
    </Card>
  )
}
