'use client'

import { Fragment, useState } from 'react'
import Link from 'next/link'
import { Check, Copy, PlugZap, Star } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { usePhoneHealth } from '@/components/dashboard/whatsapp-health-chip'
import { useOwnMedium, WAY_ICON } from '@/components/stream/origins'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/use-auth'
import { usePolled } from '@/hooks/use-polled'
import { chatLink, LINKED, MEDIA, SYSTEMS, type Medium } from '@/lib/contacts/media'
import type { Source } from '@/lib/engine/origin'
import { cn } from '@/lib/utils'
import { SettingsPanelHead } from './settings-panel-head'

/** What goes back to the ads: Meta hears who qualified and who bought of those it sent. Off until somebody says so. */
function TellMeta() {
  const t = useTranslations('Settings.sources.meta')
  const { account, canEditSettings } = useAuth()
  const { data } = usePolled<{ connected: boolean; on: boolean; told: number; stuck: boolean }>('/api/whatsapp/conversions', 60_000)
  const [asked, setAsked] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  if (!data) return null
  // A demo has no number of its own: it shows how it looks once it is on.
  const sample = !!account?.demo_world
  const on = asked ?? (sample || data.on)
  const stuck = on && data.stuck

  async function change(next: boolean) {
    setSaving(true)
    setAsked(next)
    const res = await fetch('/api/whatsapp/conversions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: next }),
    }).catch(() => null)
    if (!res?.ok) {
      const { error } = ((await res?.json().catch(() => null)) ?? {}) as { error?: string }
      setAsked(null)
      toast.error(error ?? t('failed'))
    }
    setSaving(false)
  }

  return (
    <li className="flex min-h-12 items-center gap-3 px-2">
      <span className="min-w-0 flex-1 py-1.5 pl-7.5">
        <span className={cn('block', !on && 'text-muted-foreground')}>{t('title')}</span>
        <span className={cn('block text-xs', stuck ? 'text-status-critical' : 'text-muted-foreground')}>
          {t(!data.connected && !sample ? 'connect' : stuck ? 'stuck' : 'help')}
        </span>
      </span>
      {on && <span className="w-8 text-right font-mono text-sm tabular-nums" title={t('told', { count: data.told })}>{data.told}</span>}
      <span className="flex w-18 shrink-0 justify-end">
        {/* Without a number connected it can still be turned off. */}
        <Switch checked={on} onCheckedChange={change} disabled={!canEditSettings || saving || (!data.connected && (sample || !on))} aria-label={t('title')} />
      </span>
    </li>
  )
}

/**
 * Every way people come in, by system: how each one is known, how many it
 * has brought and, for those WhatsApp says nothing about, the link that does.
 */
export function SourcesSettings() {
  const t = useTranslations('Settings.sources')
  const tMedia = useTranslations('Origins')
  const { data } = usePolled<{ sources: Source[] }>('/api/engine/funnel?range=90&all=1', 60_000)
  const phone = usePhoneHealth()?.displayPhoneNumber
  const [own, setOwn] = useOwnMedium()
  const [copied, setCopied] = useState<Medium | null>(null)

  const people = new Map((data?.sources ?? []).flatMap((s) => s.parts).map((p) => [p.key, p.count]))
  const most = Math.max(1, ...people.values())

  async function copy(medium: Medium) {
    try {
      await navigator.clipboard.writeText(chatLink(phone!, tMedia('hello', { medium, name: tMedia(medium) })))
      setCopied(medium)
      window.setTimeout(() => setCopied(null), 2000)
    } catch {
      toast.error(t('copyFailed'))
    }
  }

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          <Link href="/settings?tab=api" title={t('toolsHint')} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <PlugZap aria-hidden />
            {t('tools')}
          </Link>
        }
      />
      <div className="space-y-4">
        {SYSTEMS.map((system) => {
          const Icon = WAY_ICON[system]
          const media = (Object.keys(MEDIA) as Medium[]).filter((m) => MEDIA[m] === system)
          return (
            <Card key={system} className="gap-1 px-4">
              <h3 className="flex items-center gap-2 pb-1 text-base">
                <Icon aria-hidden className="size-4 text-muted-foreground" />
                {tMedia(system)}
                <span className="ml-auto font-mono text-sm text-muted-foreground tabular-nums">{media.reduce((sum, m) => sum + (people.get(m) ?? 0), 0)}</span>
              </h3>
              <ul>
                {media.map((m) => {
                  const Mark = WAY_ICON[m]
                  const count = people.get(m) ?? 0
                  const linked = (LINKED as readonly Medium[]).includes(m)
                  const starred = m === own
                  return (
                    <Fragment key={m}>
                      <li className="group/medium flex min-h-12 items-center gap-3 rounded-lg px-2 transition-colors hover:bg-muted/40">
                        <Mark aria-hidden className={cn('size-4.5 shrink-0', starred ? 'text-primary' : count > 0 ? 'text-foreground' : 'text-muted-foreground')} />
                        <span className="min-w-0 flex-1 py-1.5">
                          <span className={cn('block truncate', count === 0 && !starred && 'text-muted-foreground')}>{tMedia(m)}</span>
                          <span className="block truncate text-xs text-muted-foreground" title={t(`how.${m}`)}>{t(`how.${m}`)}</span>
                        </span>
                        <span aria-hidden className="hidden h-1 w-24 overflow-hidden rounded-full bg-(--fill-2) sm:block">
                          <span className="block h-full bg-(--ink-2) origin-left rounded-full transition-transform duration-500" style={{ transform: `scaleX(${count / most})` }} />
                        </span>
                        <span className={cn('w-8 text-right font-mono text-sm tabular-nums', count === 0 && 'text-muted-foreground')} title={t('people', { count })}>{count}</span>
                        <span className="flex w-18 shrink-0 justify-end gap-1">
                          {linked && phone && (
                            <Button variant="ghost" size="icon" aria-label={t('copy', { medium: tMedia(m) })} title={t('copy', { medium: tMedia(m) })} onClick={() => copy(m)}>
                              {copied === m ? <Check aria-hidden /> : <Copy aria-hidden />}
                            </Button>
                          )}
                          {(setOwn || starred) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              disabled={!setOwn}
                              aria-pressed={starred}
                              aria-label={tMedia(starred ? 'unstar' : 'star', { medium: tMedia(m) })}
                              title={tMedia(starred ? 'unstar' : 'star', { medium: tMedia(m) })}
                              onClick={() => setOwn?.(starred ? null : m)}
                            >
                              <Star aria-hidden />
                            </Button>
                          )}
                        </span>
                      </li>
                      {m === 'ad' && <TellMeta />}
                    </Fragment>
                  )
                })}
              </ul>
            </Card>
          )
        })}
      </div>
    </section>
  )
}
