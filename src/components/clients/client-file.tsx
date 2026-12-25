'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleCheck, Handshake, MessageSquare, PencilLine, Phone, PhoneMissed, ShoppingBasket, Sparkles, type LucideIcon } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { InterestMeter } from '@/components/calls/call-card'
import { ContactOrigin } from '@/components/contacts/contact-referral-source'
import { initialsOf } from '@/components/dashboard/initials'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { latestCall, latestChat, mainDeal, pathOf, story, type ClientFile, type Moment, type Stage } from '@/lib/clients/file'
import { formatCurrency } from '@/lib/currency'
import { cn } from '@/lib/utils'
import { CarePanel } from './care-panel'
import { StateChip } from './client-card'
import { ErpPanel } from './erp-panel'

const ICONS: Record<Moment['kind'], LucideIcon> = {
  first: Sparkles,
  message: MessageSquare,
  call: Phone,
  missed: PhoneMissed,
  customer: Handshake,
  bought: ShoppingBasket,
  solved: CircleCheck,
}

/** The stages, lit one after the other up to where the person is. */
function Path({ file, stages }: { file: ClientFile; stages: Stage[] }) {
  const deal = mainDeal(file)
  const path = deal ? pathOf(stages, deal.pipeline_id) : []
  if (!deal || path.length < 2) return null
  const at = deal.status === 'won' ? path.length - 1 : path.findIndex((s) => s.id === deal.stage_id)
  return (
    <ol className="flex">
      {path.map((s, i) => (
        <li key={s.id} aria-current={i === at ? 'step' : undefined} className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
          {i > 0 && (
            <span className="absolute top-3 right-1/2 h-0.5 w-full bg-border" aria-hidden>
              {i <= at && <span className="rail-fill block h-full bg-primary" style={{ animationDelay: `${180 + i * 160}ms` }} />}
            </span>
          )}
          <span
            style={{ animationDelay: `${240 + i * 160}ms` }}
            data-on={i === at || undefined}
            className={cn(
              'rail-stop choice relative z-10 flex size-6 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums',
              i <= at ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            {i < at ? <Check className="size-3.5" aria-hidden /> : i + 1}
          </span>
          <span className={cn('w-full truncate px-1 text-xs', i === at ? 'font-medium text-foreground' : 'text-muted-foreground')}>{s.name}</span>
        </li>
      ))}
    </ol>
  )
}

/** A person's file: where they are, what comes next and all that happened. */
export function ClientFileDialog({
  file,
  stages,
  now,
  onClose,
  onStep,
  onEdit,
  onChanged,
}: {
  file: ClientFile
  stages: Stage[]
  now: number
  onClose: () => void
  /** To the person before (-1) or after (1). */
  onStep: (by: 1 | -1) => void
  onEdit: () => void
  onChanged: () => void
}) {
  // While the control is open the file sits above it, and both can be used.
  const [beside] = useState(() => !!document.querySelector('.control-dock.flex'))
  const t = useTranslations('Clients')
  const format = useFormatter()
  const { defaultCurrency } = useAuth()
  const chat = latestChat(file)
  const call = latestCall(file)
  const deal = mainDeal(file)

  useEffect(() => {
    // While capturing: the dialog keeps the arrows to itself.
    const onKey = (e: KeyboardEvent) => {
      // Inside a field the arrows belong to the text.
      if ((e.target as HTMLElement).closest('input, select, textarea')) return
      if (e.key === 'ArrowRight') onStep(1)
      if (e.key === 'ArrowLeft') onStep(-1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onStep])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} modal={!beside} disablePointerDismissal={beside}>
      <DialogContent
        style={{ viewTransitionName: `client-${file.id}` }}
        className={cn(
          'client-morph flex max-h-[calc(100dvh-2rem)] animate-none! flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl',
          beside && 'client-beside top-3 max-h-[calc(54dvh-1.75rem)] translate-y-0 shadow-lg',
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-5 pr-12">
          <Avatar className="size-14">
            <AvatarFallback className="text-lg">{initialsOf(file.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-40 flex-1">
            <DialogTitle className="truncate text-xl font-semibold">{file.name || file.phone}</DialogTitle>
            <DialogDescription className="truncate">{file.company || file.phone}</DialogDescription>
            <ContactOrigin contact={file} className="mt-1" />
          </div>
          <StateChip file={file} now={now} />
          {deal && (
            <p className="shrink-0 text-right text-xl font-semibold tabular-nums">
              {formatCurrency(Number(deal.value || 0), deal.currency ?? defaultCurrency)}
            </p>
          )}
        </div>

        <div key={file.id} className="flex-1 space-y-5 overflow-y-auto px-5 pt-1 pb-5">
          <Path file={file} stages={stages} />

          {(call?.next_step || call?.pain) && (
            <div className="rise rounded-xl bg-primary-soft p-4" style={{ animationDelay: '160ms' }}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-medium text-primary">{t('next')}</p>
                {call.interest && <InterestMeter interest={call.interest} />}
              </div>
              {call.next_step && <p className="mt-1 text-base font-medium text-foreground">{call.next_step}</p>}
              {call.pain && <p className="mt-2 text-sm text-muted-foreground">«{call.pain}»</p>}
            </div>
          )}

          <CarePanel file={file} now={now} onChanged={onChanged} />
          <ErpPanel contactId={file.id} phone={file.phone} />

          <section>
            <h3 className="mb-3 text-sm font-medium">{t('story')}</h3>
            <ol className="space-y-1">
              {story(file, stages).map((m, i) => {
                const Icon = ICONS[m.kind]
                return (
                  <li key={m.id} className="rise" style={{ animationDelay: `${220 + Math.min(i, 8) * 55}ms` }}>
                    <Link href={m.href ?? `/contacts?id=${file.id}`} className="flex items-start gap-3 rounded-lg p-2 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full bg-muted', m.kind === 'customer' ? 'text-primary' : 'text-muted-foreground')}>
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{t(`moments.${m.kind}`)}</span>
                        {m.text && <span className="line-clamp-2 text-sm text-muted-foreground">{m.text}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{format.relativeTime(new Date(m.at), new Date(now))}</span>
                    </Link>
                  </li>
                )
              })}
            </ol>
          </section>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border p-3">
          <Button variant="ghost" size="icon-sm" onClick={() => onStep(-1)} aria-label={t('previous')} title={t('previous')}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => onStep(1)} aria-label={t('following')} title={t('following')}>
            <ChevronRight />
          </Button>
          <Button variant="outline" className="ml-auto" onClick={onEdit}>
            <PencilLine />
            {t('edit')}
          </Button>
          {chat && (
            <Link href={`/inbox?c=${chat.id}`} className={buttonVariants()}>
              <MessageSquare />
              {t('openChat')}
            </Link>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
