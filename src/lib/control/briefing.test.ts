import { describe, expect, it } from 'vitest'

import type { ClientFile } from '@/lib/clients/file'
import { isScreen, stopsOf, summarize, type BriefingFacts } from './briefing'

const NOW = new Date(2026, 11, 23, 12).getTime()
const file = (over: Record<string, unknown>) =>
  ({ id: 'x', name: 'Ana', company: 'Almacén', phone: '1', conversations: [], deals: [], voice_calls: [], care_items: [], customer_care: null, ...over }) as unknown as ClientFile
const care = (last_order_at: string, no_buy_reason: string | null = null) => ({ last_order_at, order_every_days: 7, monthly_value: '100', no_buy_reason })
const item = (kind: string, due_at: string, status = 'todo') => ({ kind, due_at, status, title: `${kind} ${due_at}` })

const none: BriefingFacts = { talked: 0, portfolio: 0, waiting: 0, oldest: null, lapsed: null, open: 0, late: null, deals: { count: 0, value: 0 } }

describe('briefing', () => {
  it('adds up who stopped buying and why', () => {
    const { lapsed, portfolio } = summarize(
      [file({ customer_care: care('2026-12-22') }), file({ customer_care: care('2026-11-01', 'Precio') }), file({ customer_care: care('2026-11-01', 'Precio') }), file({ customer_care: care('2026-11-01', 'Stock') })],
      [], NOW)
    expect(portfolio).toBe(4)
    expect(lapsed).toEqual({ count: 3, monthly: 300, reason: 'Precio', reasonCount: 2 })
  })

  it('says a late claim before an older late errand, and ignores what is done', () => {
    const { late, open } = summarize([], [file({ care_items: [item('task', '2026-12-01'), item('claim', '2026-12-20'), item('visit', '2026-12-30'), item('claim', '2026-11-01', 'done')] })], NOW)
    expect(late).toEqual({ count: 2, title: 'claim 2026-12-20', who: 'Almacén' })
    expect(open).toBe(3)
  })

  it('stops only where there is something to say', () => {
    expect(stopsOf(none).map((s) => s.key)).toEqual(['panel'])
    expect(stopsOf({ ...none, oldest: { name: 'Ana', since: '', chat: 'c1' }, deals: { count: 1, value: 2 } })).toEqual([
      { key: 'panel', href: '/dashboard' },
      { key: 'waiting', href: '/inbox?c=c1' },
      { key: 'pipelines', href: '/pipelines' },
    ])
  })

  it('opens only its own screens', () => {
    expect(isScreen('late')).toBe(true)
    for (const other of ['/settings', 'toString', '__proto__', null]) expect(isScreen(other)).toBe(false)
  })
})
