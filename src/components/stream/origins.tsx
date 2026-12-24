'use client'

import { useState } from 'react'
import { DoorOpen, Globe, Magnet, Mail, Megaphone, Phone, Radio, Send, Share2, UsersRound, Zap, type LucideIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { useAuth } from '@/hooks/use-auth'
import { isMedium, MEDIA, type Medium } from '@/lib/contacts/media'
import type { MediumShare, Origin, Source, WayKey } from '@/lib/engine/origin'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { Facebook, Google, Instagram, Linkedin, Youtube } from './media-icons'

/** What is also in the menu is drawn as it is there. */
export const WAY_ICON: Record<WayKey, LucideIcon> = {
  inbound: Magnet, outbound: Send, system: Zap,
  instagram: Instagram, facebook: Facebook, linkedin: Linkedin, youtube: Youtube, google: Google,
  ad: Megaphone, social: Share2, web: Globe, direct: DoorOpen,
  broadcast: Radio, email: Mail, call: Phone, team: UsersRound, automation: Zap,
}

type Shown<T> = T & { name: string; icon: LucideIcon }
export type PartIn = Shown<MediumShare>
/** A way into a process: a system, or a medium, with its name and its mark. */
export type WayIn = Shown<Omit<Source, 'parts'>> & { parts: PartIn[] }

export function useWaysIn(sources: Source[]): WayIn[] {
  const t = useTranslations('Origins')
  const shown = <T extends { key: WayKey }>(way: T): Shown<T> => ({ ...way, name: t(way.key), icon: WAY_ICON[way.key] })
  return sources.map((s) => ({ ...shown(s), parts: s.parts.map(shown) }))
}

/** The way in being looked at: the one under the hand or, with none there, the one chosen. */
export function usePicked(ways: WayIn[], onPick?: (media: Medium[] | null) => void) {
  const [over, setOver] = useState<WayKey | null>(null)
  const [pin, setPin] = useState<WayKey | null>(null)
  const parts = ways.flatMap((w) => w.parts).sort((a, b) => b.count - a.count)
  const find = (key: WayKey | null): WayIn | PartIn | undefined => ways.find((w) => w.key === key) ?? parts.find((p) => p.key === key)
  const way = find(over ?? pin)
  const point = (key: WayKey | null) => {
    setOver(key)
    onPick?.(find(key ?? pin)?.media ?? null)
  }
  return {
    way,
    pin,
    /** Every medium, whoever brought more first. */
    parts,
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

/** What brought somebody in: its mark and, unless there is no room, which one it was. */
export function CameFrom({ origin, bare = false, className }: { origin: Origin; bare?: boolean; className?: string }) {
  const t = useTranslations('Origins')
  const Icon = WAY_ICON[origin.key]
  const name = t(origin.key)
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={[t(MEDIA[origin.key]), name, origin.what].filter(Boolean).join(' · ')}>
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className={cn('truncate', bare && 'sr-only')}>{origin.what ?? name}</span>
    </span>
  )
}
