'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { Briefcase, MessageSquare, MessageSquareCode, Radio, Search, UserPlus, Zap, type LucideIcon } from 'lucide-react'

import { digitIndex, likeTerm, matches } from '@/lib/command/match'
import { looseText } from '@/lib/contacts/search-filter'
import { named } from '@/lib/control/pick'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { bottomNavItems, innerNavItems, navItems } from './nav'

// One place to search a client or go anywhere, without the mouse:
// Ctrl+K or "/" opens it, Alt+number goes straight to a section.

const CREATE = [
  { key: 'newContact', href: '/contacts', icon: UserPlus },
  { key: 'newDeal', href: '/pipelines', icon: Briefcase },
  { key: 'newBroadcast', href: '/broadcasts/new', icon: Radio },
  { key: 'newAutomation', href: '/automations/new', icon: Zap },
] as const

type Group = 'recent' | 'people' | 'go' | 'create'
interface Item {
  id: string
  group: Group
  label: string
  detail?: string
  icon: LucideIcon
  kbd?: string
  unread?: boolean
  run: () => void
}
interface Person {
  id: string
  label: string
  detail?: string
  unread?: boolean
  href: string
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))

export function CommandMenu({
  open,
  onOpenChange,
  onOpenControl,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenControl: () => void
}) {
  const router = useRouter()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') {
        e.preventDefault()
        onOpenChange(!open)
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyJ') {
        // Straight to the bar, from wherever the hand is.
        e.preventDefault()
        onOpenChange(false)
        onOpenControl()
      } else if (e.key === '/' && !open && !typing(e.target)) {
        e.preventDefault()
        onOpenChange(true)
      } else if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const place = navItems[digitIndex(e.code) ?? -1]
        if (!place) return
        e.preventDefault()
        onOpenChange(false)
        router.push(place.href)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange, onOpenControl, router])

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup className="command-in fixed top-[12vh] left-1/2 z-50 w-[min(40rem,calc(100%-1.5rem))] -translate-x-1/2 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-2xl ring-1 ring-foreground/10 outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
          <Palette close={() => onOpenChange(false)} onOpenControl={onOpenControl} />
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** Mounted only while open, so every opening starts clean. */
function Palette({ close, onOpenControl }: { close: () => void; onOpenControl: () => void }) {
  const t = useTranslations('CommandMenu')
  const tNav = useTranslations('Sidebar')
  const tNew = useTranslations('Dashboard.overview.header')
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<Person[]>([])
  const [found, setFound] = useState<{ query: string; people: Person[] }>({ query: '', people: [] })
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const glowRef = useRef<HTMLDivElement>(null)
  const term = query.trim()

  useEffect(() => {
    let alive = true
    createClient()
      .from('conversations')
      .select('id, unread_count, last_message_text, contact:contacts(name, phone)')
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(5)
      .then(({ data }) => {
        if (!alive || !data) return
        type Row = { id: string; unread_count: number; last_message_text: string | null; contact: { name: string | null; phone: string | null } | null }
        setRecent(
          (data as unknown as Row[]).map((c) => ({
            id: c.id,
            label: c.contact?.name || c.contact?.phone || '—',
            detail: c.last_message_text ?? undefined,
            unread: c.unread_count > 0,
            href: `/inbox?c=${c.id}`,
          })),
        )
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (term.length < 2) return
    let alive = true
    const like = likeTerm(term)
    const loose = looseText(term)
    const wait = setTimeout(async () => {
      const contacts = () => createClient().from('contacts').select('id, name, company, phone, conversations(id)')
      const { data } = await contacts()
        .or(`name.imatch."${loose}",company.imatch."${loose}",phone.ilike.${like}`)
        .limit(6)
      type Row = { id: string; name: string | null; company: string | null; phone: string | null; conversations: { id: string }[] | null }
      // Nobody as it was typed: whoever it is a letter or two away from.
      const near = data?.length === 0 && term.length > 3 ? named(term, ((await contacts().order('updated_at', { ascending: false }).limit(1000)).data ?? []) as unknown as Row[]).slice(0, 6) : null
      if (!alive) return
      setFound({
        query: term,
        people: (near ?? ((data ?? []) as unknown as Row[])).map((c) => ({
          id: c.id,
          label: c.name || c.phone || '—',
          detail: [c.company, c.name ? c.phone : null].filter(Boolean).join(' · ') || undefined,
          href: c.conversations?.[0] ? `/inbox?c=${c.conversations[0].id}` : '/contacts',
        })),
      })
    }, 160)
    return () => {
      alive = false
      clearTimeout(wait)
    }
  }, [term])

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => {
      close()
      router.push(href)
    }
    const person = (group: Group) => (p: Person): Item => ({ ...p, id: `${group}-${p.id}`, group, icon: MessageSquare, run: go(p.href) })
    const fixed: Item[] = [
      ...[...navItems, ...bottomNavItems, ...innerNavItems].map((n, i): Item => ({
        id: n.href,
        group: 'go',
        label: tNav(n.labelKey as string),
        icon: n.icon,
        kbd: i < Math.min(navItems.length, 10) ? `Alt ${(i + 1) % 10}` : undefined,
        run: go(n.href),
      })),
      { id: 'control', group: 'go', label: t('control'), icon: MessageSquareCode, run: () => (close(), onOpenControl()) },
      ...CREATE.map((c): Item => ({ id: c.key, group: 'create', label: tNew(c.key), icon: c.icon, run: go(c.href) })),
    ]
    if (!term) return [...recent.map(person('recent')), ...fixed]
    return [...(found.query === term ? found.people.map(person('people')) : []), ...fixed.filter((i) => matches(term, i.label))]
  }, [term, recent, found, close, router, onOpenControl, t, tNav, tNew])

  const at = Math.min(active, Math.max(items.length - 1, 0))

  // One highlight that travels between rows instead of blinking from one to the next.
  useLayoutEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)
    const glow = glowRef.current
    if (!glow) return
    glow.style.opacity = row ? '1' : '0'
    if (!row) return
    glow.style.transform = `translateY(${row.offsetTop}px)`
    glow.style.height = `${row.offsetHeight}px`
    row.scrollIntoView({ block: 'nearest' })
  }, [at, items])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (items.length) setActive((at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      items[at]?.run()
    }
  }

  return (
    <div onKeyDown={onKeyDown}>
      <DialogPrimitive.Title className="sr-only">{t('title')}</DialogPrimitive.Title>
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          placeholder={t('placeholder')}
          role="combobox"
          aria-expanded
          aria-controls="command-list"
          aria-activedescendant={items[at] ? `command-${at}` : undefined}
          className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:block">Esc</kbd>
      </div>

      <div ref={listRef} id="command-list" role="listbox" className="relative max-h-[min(26rem,60vh)] overflow-y-auto p-2">
        <div ref={glowRef} aria-hidden className="pointer-events-none absolute inset-x-2 top-0 rounded-lg bg-primary/10 opacity-0 transition-[transform,height,opacity] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)]" />
        {items.length === 0 && <p className="px-3 py-8 text-center text-sm text-muted-foreground">{t('empty', { query: term })}</p>}
        {items.map((item, i) => (
          <div key={item.id}>
            {item.group !== items[i - 1]?.group && (
              <p className="px-3 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{t(`groups.${item.group}`)}</p>
            )}
            <button
              type="button"
              role="option"
              id={`command-${i}`}
              data-index={i}
              aria-selected={i === at}
              tabIndex={-1}
              onPointerMove={() => setActive(i)}
              onClick={item.run}
              style={{ animationDelay: `${Math.min(i, 10) * 18}ms` }}
              className="rise relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm"
            >
              <item.icon className={cn('size-4 shrink-0 transition-colors', i === at ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium">{item.label}</span>
                  {item.unread && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label={t('unread')} />}
                </span>
                {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
              </span>
              {item.kbd && <kbd className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:block">{item.kbd}</kbd>}
            </button>
          </div>
        ))}
      </div>

      <p className="hidden items-center gap-4 border-t border-border px-4 py-2 text-[11px] text-muted-foreground sm:flex">
        <span>↑↓ {t('move')}</span>
        <span>Enter {t('select')}</span>
        <span className="ml-auto">{t('jump')}</span>
      </p>
    </div>
  )
}
