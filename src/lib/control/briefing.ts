import type { SupabaseClient } from '@supabase/supabase-js'

import { countReasons, isOverdue } from '@/lib/clients/care'
import { clientState, loadCustomers, loadService, type ClientFile } from '@/lib/clients/file'
import { isAsideStage, type Phase } from '@/lib/pipeline-path'
import { loadOverview } from '@/lib/dashboard/overview'

// What the voice control says and shows: the state of the business as a
// few stops, each with the screen that proves it.

/** Every screen the voice can open. Nothing else is reachable by voice. */
export const SCREENS = {
  panel: '/dashboard',
  inbox: '/inbox',
  pipelines: '/pipelines',
  broadcasts: '/broadcasts',
  calls: '/calls',
  customers: '/customers',
  lapsed: '/customers?view=lapsed',
  service: '/service',
  late: '/service?kind=late',
} as const
export type Screen = keyof typeof SCREENS
export const isScreen = (value: unknown): value is Screen =>
  typeof value === 'string' && Object.hasOwn(SCREENS, value)

export interface BriefingFacts {
  talked: number
  portfolio: number
  waiting: number
  oldest: { name: string; since: string; chat: string } | null
  /** Only for a portfolio with its last purchases loaded. */
  lapsed: { count: number; monthly: number; reason: string | null; reasonCount: number } | null
  open: number
  late: { count: number; title: string; who: string } | null
  deals: { count: number; value: number }
}

export type StopKey = 'panel' | 'waiting' | 'late' | 'lapsed' | 'pipelines'
export interface Stop {
  key: StopKey
  href: string
}

const nameOf = (f: Pick<ClientFile, 'name' | 'company' | 'phone'>) => f.company || f.name || f.phone || '—'

export function summarize(
  customers: ClientFile[],
  service: ClientFile[],
  now: number,
): Pick<BriefingFacts, 'portfolio' | 'lapsed' | 'open' | 'late'> {
  const gone = customers.filter((f) => clientState(f, now) === 'lapsed')
  // Counted like the reasons on that screen, so both say the same.
  const [reason, reasonCount] = countReasons(customers.map((f) => f.customer_care?.no_buy_reason))[0] ?? [null, 0]
  const items = service.flatMap((f) => f.care_items.map((item) => ({ f, item })))
  // A claim is said before anything else that is late, then the oldest.
  const late = items
    .filter(({ item }) => isOverdue(item, now))
    .sort((a, b) =>
      Number(b.item.kind === 'claim') - Number(a.item.kind === 'claim') || a.item.due_at!.localeCompare(b.item.due_at!))
  return {
    portfolio: customers.length,
    lapsed: gone.length
      ? {
          count: gone.length,
          monthly: gone.reduce((sum, f) => sum + (Number(f.customer_care?.monthly_value) || 0), 0),
          reason,
          reasonCount,
        }
      : null,
    open: items.filter(({ item }) => item.status !== 'done').length,
    late: late.length ? { count: late.length, title: late[0].item.title, who: nameOf(late[0].f) } : null,
  }
}

export async function loadBriefing(db: SupabaseClient, timeZone: string, now = Date.now()): Promise<BriefingFacts> {
  const [{ attention }, customers, service, talked, deals] = await Promise.all([
    loadOverview(db, 1, timeZone),
    loadCustomers(db),
    loadService(db),
    db.from('conversations').select('id', { count: 'exact', head: true }).gte('last_message_at', new Date(now - 86_400_000).toISOString()),
    db.from('deals').select('value, stage:pipeline_stages(phase)').eq('status', 'open').limit(1000),
  ])
  if (talked.error || deals.error) throw new Error((talked.error ?? deals.error)!.message)
  const first = attention.queue[0]
  // As in the pipeline: whoever was set aside is not in play.
  const inPlay = (deals.data as unknown as { value: number | null; stage: { phase: Phase | null } | null }[]).filter((d) => !isAsideStage(d.stage ?? {}))
  return {
    ...summarize(customers.files, service.files, now),
    talked: talked.count ?? 0,
    waiting: attention.waiting,
    oldest: first
      ? { name: first.contactName || first.contactPhone || '—', since: first.waitingSince, chat: first.conversationId }
      : null,
    deals: { count: inPlay.length, value: inPlay.reduce((sum, d) => sum + (Number(d.value) || 0), 0) },
  }
}

/** Only what has something to say, in the order it deserves attention. */
export function stopsOf(f: BriefingFacts): Stop[] {
  return [
    { key: 'panel' as const, href: SCREENS.panel },
    ...(f.oldest ? [{ key: 'waiting' as const, href: `/inbox?c=${f.oldest.chat}` }] : []),
    ...(f.late ? [{ key: 'late' as const, href: SCREENS.late }] : []),
    ...(f.lapsed ? [{ key: 'lapsed' as const, href: SCREENS.lapsed }] : []),
    ...(f.deals.count ? [{ key: 'pipelines' as const, href: SCREENS.pipelines }] : []),
  ]
}
