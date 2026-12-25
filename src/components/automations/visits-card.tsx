'use client'

import { useCallback, useEffect, useState } from 'react'
import { BellRing, Loader2, MessageCircle, MessageCircleQuestion, PhoneCall, PhoneOutgoing, Store, type LucideIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { stateOf, type TemplateState } from '@/components/settings/agent-alert-field'
import { Button } from '@/components/ui/button'
import { Rail } from '@/components/ui/rail'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/use-auth'
import { useVisits } from '@/hooks/use-visits'
import { createClient } from '@/lib/supabase/client'
import { VISIT_STEPS, type VisitStep } from '@/lib/visits/plan'
import { VISIT_MESSAGES, VISIT_TEMPLATE, visitTemplatePayload, type VisitMessage } from '@/lib/visits/templates'

export const STEP_ICON: Record<VisitStep, LucideIcon> = {
  confirm: MessageCircle,
  remind: BellRing,
  ask: MessageCircleQuestion,
  seller: PhoneOutgoing,
  customer: PhoneCall,
}

/** Visits as one more automation: what they get, when, and what is still missing for it. */
export function VisitsCard() {
  const t = useTranslations('Visits')
  const locale = useLocale()
  const { accountId, canEditSettings } = useAuth()
  const { visits, reload } = useVisits()
  const [templates, setTemplates] = useState<Record<VisitMessage, TemplateState> | null>(null)
  const [busy, setBusy] = useState(false)

  const loadTemplates = useCallback(async () => {
    if (!accountId) return
    const { data } = await createClient()
      .from('message_templates')
      .select('name, status')
      .eq('account_id', accountId)
      .in('name', Object.values(VISIT_TEMPLATE))
    const state = (m: VisitMessage) =>
      stateOf((data ?? []).filter((row) => row.name === VISIT_TEMPLATE[m]).map((row) => String(row.status ?? '')))
    setTemplates({ confirm: state('confirm'), remind: state('remind'), ask: state('ask') })
  }, [accountId])
  useEffect(() => {
    void loadTemplates()
  }, [loadTemplates])

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  const post = async (url: string, body: unknown, failed: string) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || failed)
  }
  const save = (patch: { on?: boolean; calls?: boolean }) =>
    run(async () => {
      await post('/api/visits/settings', patch, t('saveFailed'))
      await reload()
    })

  if (!visits) return null
  const missing = templates ? VISIT_MESSAGES.filter((m) => templates[m] === 'missing') : []
  const createTemplates = () =>
    run(async () => {
      for (const m of missing) await post('/api/whatsapp/templates/submit', visitTemplatePayload(locale, m), t('templatesFailed'))
      toast.success(t('templatesSent'))
      await loadTemplates()
    })
  const isMessage = (step: VisitStep): step is VisitMessage => step in VISIT_TEMPLATE

  return (
    <section className="rise overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10" data-visits>
      <div className="flex items-center gap-4 p-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10" aria-hidden>
          <Store className="size-5 text-primary" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t('title')}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {!visits.on && visits.waiting > 0 ? t('waiting', { count: visits.waiting }) : t('subtitle')}
          </p>
        </div>
        <Switch checked={visits.on} onCheckedChange={(on) => void save({ on })} disabled={!canEditSettings || busy} aria-label={t('turnOn')} />
      </div>
      <div className="overflow-x-auto border-t border-border/60 px-4 py-4">
        <Rail
          stops={VISIT_STEPS.map((step) => {
            const template = isMessage(step) ? templates?.[step] : undefined
            const waits = visits.on && !!template && template !== 'approved'
            return {
              key: step,
              icon: STEP_ICON[step],
              when: t(`when.${step}`),
              title: t(`steps.${step}`),
              detail: waits ? t(`template.${template === 'loading' ? 'pending' : template}`) : t(`detail.${step}`),
              lit: visits.on && (isMessage(step) || visits.calls),
              failed: waits && template !== 'pending',
            }
          })}
        />
      </div>
      {visits.on && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border/60 px-4 py-3">
          <label className="flex min-w-60 flex-1 items-center gap-3">
            <Switch checked={visits.calls} onCheckedChange={(calls) => void save({ calls })} disabled={!canEditSettings || busy || visits.demo} />
            <span>
              <span className="block text-sm font-medium">{t('calls')}</span>
              <span className="block text-xs text-muted-foreground">{t(visits.calls ? 'callsHint' : 'callsOff')}</span>
            </span>
          </label>
          {missing.length > 0 && canEditSettings && (
            <Button size="sm" onClick={() => void createTemplates()} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t('createTemplates')}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
