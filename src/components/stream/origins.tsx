'use client'

import { Fragment, useState, type CSSProperties } from 'react'
import { Globe, Magnet, Mail, Newspaper, Phone, Radio, Send, Share2, Star, Tent, UserRoundPlus, UsersRound, Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { isMedium, MEDIA, type Medium } from '@/lib/contacts/media'
import type { MediumShare, Origin, Source, WayKey } from '@/lib/engine/origin'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { Facebook, Google, Instagram, Linkedin, Meta, Whatsapp, Youtube, type Mark } from './media-icons'

/** A brand's medium carries its mark: whoever comes on their own does it by WhatsApp, and the ads it tells about are Meta's. The rest, as the menu draws it. */
export const WAY_ICON: Record<WayKey, Mark> = {
  inbound: Magnet, outbound: Send, system: Zap,
  instagram: Instagram, facebook: Facebook, linkedin: Linkedin, youtube: Youtube, google: Google,
  ad: Meta, social: Share2, web: Globe, referral: UserRoundPlus, event: Tent, offline: Newspaper, direct: Whatsapp,
  broadcast: Radio, email: Mail, call: Phone, team: UsersRound, automation: Zap,
}

type Shown<T> = T & { name: string; icon: Mark }
export type PartIn = Shown<MediumShare>
/** A way into a process: a system, or a medium, with its name and its mark. */
export type WayIn = Shown<Omit<Source, 'parts'>> & { parts: PartIn[] }

export function useWaysIn(sources: Source[]): WayIn[] {
  const t = useTranslations('Origins')
  const shown = <T extends { key: WayKey }>(way: T): Shown<T> => ({ ...way, name: t(way.key), icon: WAY_ICON[way.key] })
  return sources.map((s) => ({ ...shown(s), parts: s.parts.map(shown) }))
}

/** A way in by its key: the systems first, then each medium. */
export const wayOf = (ways: WayIn[], key: WayKey | null): WayIn | PartIn | undefined =>
  ways.find((w) => w.key === key) ?? ways.flatMap((w) => w.parts).find((p) => p.key === key)

/** The way in being looked at: the one under the hand or, with none there, the one chosen. `chosen`: what is chosen, when the page keeps it. */
export function usePicked(ways: WayIn[], onPick?: (media: Medium[] | null) => void, chosen?: [WayKey | null, (key: WayKey | null) => void]) {
  const [over, setOver] = useState<WayKey | null>(null)
  const mine = useState<WayKey | null>(null)
  const [pin, setPin] = chosen ?? mine
  const find = (key: WayKey | null) => wayOf(ways, key)
  const way = find(over ?? pin)
  const point = (key: WayKey | null) => {
    setOver(key)
    onPick?.(find(key ?? pin)?.media ?? null)
  }
  return {
    way,
    handles: (key: WayKey) => ({
      type: 'button' as const,
      'aria-pressed': pin === key,
      onPointerEnter: () => point(key),
      onPointerLeave: () => point(null),
      onFocus: () => point(key),
      onBlur: () => point(null),
      onClick: () => {
        const next = pin === key ? null : key
        setPin(next)
        onPick?.(find(over ?? next)?.media ?? null)
      },
    }),
    /** In front of the others while its people are the ones looked at. */
    forward: (media: Medium[]) => way && (media.some((m) => way.media.includes(m)) ? 'text-foreground' : 'opacity-45'),
  }
}

/** The medium this account puts forward and, for whoever may, the way to choose another. */
export function useOwnMedium(): [Medium | null, ((medium: Medium | null) => Promise<void>) | undefined] {
  const { account, canEditSettings, refreshProfile } = useAuth()
  const own = isMedium(account?.own_medium) ? account.own_medium : null
  if (!account || !canEditSettings) return [own, undefined]
  return [
    own,
    async (medium) => {
      const { error } = await createClient().from('accounts').update({ own_medium: medium }).eq('id', account.id)
      if (error) console.error('[origins] own medium', error)
      else await refreshProfile()
    },
  ]
}

/**
 * What brings people in, from top to bottom: the medium the account puts
 * forward, then each system with its own. The same list beside the lines
 * and beside the funnel. Without `picked` it only tells.
 */
export function WaysIn({
  ways,
  picked,
  own,
  onOwn,
  className,
  style,
}: {
  ways: WayIn[]
  picked?: ReturnType<typeof usePicked>
  own?: Medium | null
  onOwn?: (medium: Medium | null) => void
  className?: string
  style?: CSSProperties
}) {
  const t = useTranslations('Origins')
  const medium = (p: PartIn, first: boolean) => (
    <li key={p.key} data-gate className={cn('group/medium relative flex max-h-9 min-h-0 pointer-coarse:max-h-11 flex-1 items-center', first && 'font-medium')}>
      <button
        {...(picked ? picked.handles(p.key) : { type: 'button', disabled: true })}
        title={[p.name, ...p.which.map((one) => `${one.what} ${one.count}`)].join(' · ')}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md py-1 text-left text-xs transition pointer-coarse:h-full pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:-left-2 pointer-coarse:after:-right-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          picked?.forward(p.media),
        )}
      >
        <p.icon aria-hidden className="size-4.5 shrink-0" />
        <span className="truncate max-sm:sr-only">{p.name}</span>
        {picked && <span className="ml-auto tabular-nums max-sm:sr-only">{p.count}</span>}
      </button>
      {onOwn && (
        <button
          type="button"
          aria-pressed={p.key === own}
          aria-label={t(p.key === own ? 'unstar' : 'star', { medium: p.name })}
          title={t(p.key === own ? 'unstar' : 'star', { medium: p.name })}
          onClick={() => onOwn(p.key === own ? null : p.key)}
          className="absolute right-6 grid size-6 place-items-center rounded-md bg-background text-(--ink-2) opacity-0 transition group-hover/medium:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:hidden"
        >
          <Star aria-hidden className={cn('size-3.5', p.key === own && 'fill-current')} />
        </button>
      )}
    </li>
  )
  return (
    <ul aria-label={t('title')} className={cn('flex flex-col justify-center', className)} style={style}>
      {ways.map((w) =>
        w.parts[0]?.key === w.key ? (
          medium(w.parts[0], true)
        ) : (
          <Fragment key={w.key}>
            <li className="mt-2 flex max-h-7 min-h-0 flex-1 items-center first:mt-0 max-sm:hidden">
              <button
                {...(picked ? picked.handles(w.key) : { type: 'button', disabled: true })}
                className={cn('flex w-full items-center rounded-md py-0.5 text-left text-xs text-(--ink-2) transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', picked?.forward(w.media))}
              >
                <span className="truncate">{w.name}</span>
                <span className="ml-auto tabular-nums">{w.count}</span>
              </button>
            </li>
            {w.parts.map((p) => medium(p, false))}
          </Fragment>
        ),
      )}
    </ul>
  )
}

/** What brought somebody in: its mark, and which one it was. */
export function CameFrom({ origin, className }: { origin: Origin; className?: string }) {
  const t = useTranslations('Origins')
  const Icon = WAY_ICON[origin.key]
  const name = t(origin.key)
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={[t(MEDIA[origin.key]), name, origin.what].filter(Boolean).join(' · ')}>
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{origin.what ?? name}</span>
    </span>
  )
}
