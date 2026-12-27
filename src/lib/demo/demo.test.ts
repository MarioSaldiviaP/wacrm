import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isLapsed, rhythm, type Care, type CareItem } from '@/lib/clients/care'
import { arrivedAt } from '@/lib/clients/file'
import { MEDIA } from '@/lib/contacts/media'
import { firstOrigin } from '@/lib/engine/origin'
import { isAsideStage } from '@/lib/pipeline-path'
import { STOPPED_MS } from '@/lib/stream'
import type { Visit } from '@/lib/visits/plan'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { INDUSTRIES } from './industries'
import { WORLDS, demoErp, demoReply, demoRows } from './worlds'

// Thursday 24 December 2026, mid-afternoon in Chile: tomorrow is a holiday, then a weekend.
const NOW = Date.parse('2026-12-24T15:10:00-03:00')

describe.each(INDUSTRIES.map((i) => [i.id, i.erp] as const))('%s', (id, erp) => {
  const world = WORLDS[id]
  const rows = demoRows(world, 'acct', 'user', NOW)
  const of = (table: keyof typeof rows, contact: unknown) => rows[table].filter((r) => r.contact_id === contact)
  const text = JSON.stringify(rows)

  it('tells a whole story', () => {
    const stage = new Map(rows.pipeline_stages.map((s) => [s.id, s.name as string]))
    expect(new Set(rows.deals.map((d) => stage.get(d.stage_id))), 'a deal in every stage').toEqual(new Set(world.stages.map(([name]) => name)))
    expect(rows.pipeline_stages.filter(isAsideStage)).toHaveLength(1)
    expect(new Set(rows.deals.map((d) => d.status))).toEqual(new Set(['open', 'won', 'lost']))
    expect(rows.deals.filter((d) => d.status === 'lost').every((d) => d.lost_reason)).toBe(true)
    expect(rows.deals.some((d) => d.status === 'open' && d.lost_reason), 'the assistant noted a reason').toBe(true)
    expect(rows.deals.some((d) => d.status === 'open' && NOW - Date.parse(String(d.updated_at)) > STOPPED_MS), 'somebody to push').toBe(true)
    // Without what they buy in a month, Clientes would count the sale as if it came every month.
    expect(rows.deals.filter((d) => d.status === 'won').every((d) => of('customer_care', d.contact_id).length)).toBe(true)
    expect(rows.conversations.filter((c) => c.ai_handoff_summary), 'one thing only a person can decide').toHaveLength(1)
    expect(rows.conversations.filter((c) => c.assigned_agent_id), 'the assistant has every other chat').toHaveLength(1)
    expect(rows.notifications.some((n) => n.type === 'ai_agent_hot_lead')).toBe(true)
    // What the system wrote on its own, and which of it came from its automation.
    expect(rows.messages.filter((m) => m.sender_type === 'bot' && !m.ai_generated).length).toBeGreaterThan(5)
    expect(rows.automation_logs.length).toBeGreaterThan(1)
    expect(rows.voice_calls.some((c) => c.status === 'done' && c.interest === 'high')).toBe(true)
    expect(rows.voice_calls.some((c) => c.status === 'failed')).toBe(true)
    // Somebody whose turn it is to buy again, and who just did.
    const again = rows.customer_care.filter((c) => Math.abs((rhythm(c as unknown as Care, NOW) ?? 0) - 1) < 0.15)
    expect(again.some((c) => of('care_items', c.contact_id).some((i) => i.kind === 'order' && i.source === 'agent'))).toBe(true)
    expect(rows.customer_care.some((c) => isLapsed(c as unknown as Care, NOW) && c.no_buy_reason)).toBe(true)
    // They are asked in the words of their business: nobody buys from a broker every month.
    expect(rows.messages.some((m) => String(m.content_text).endsWith(world.ask))).toBe(true)
    expect(rows.voice_calls.some((c) => JSON.stringify(c).includes(world.ask))).toBe(true)
  })

  it('shows people coming in every way', () => {
    const ways = rows.deals.map((d) => firstOrigin({
      referral_source: rows.contacts.find((c) => c.id === d.contact_id)!.referral_source,
      conversations: of('conversations', d.contact_id),
      voice_calls: of('voice_calls', d.contact_id),
      broadcast_recipients: of('broadcast_recipients', d.contact_id).map((r) => ({ ...r, broadcast: rows.broadcasts[0] })),
    } as unknown as Parameters<typeof firstOrigin>[0]).key)
    for (const way of [world.own, 'broadcast', 'call', 'direct']) expect(ways, id).toContain(way)
    expect(new Set(ways.filter((way) => MEDIA[way] === 'inbound')).size, id).toBeGreaterThan(3)
    // Nobody answers what hasn't been sent.
    for (const r of rows.broadcast_recipients) if (r.replied_at) expect(String(r.replied_at) > String(r.sent_at)).toBe(true)
    const states = rows.broadcast_recipients.map((r) => r.status)
    expect(new Set(states)).toEqual(new Set(['delivered', 'read', 'replied']))
  })

  it('is always recent, and in order', () => {
    // Early, midday, late, a Monday and New Year's Day.
    for (const now of [NOW, ...['2027-01-04T08:20', '2027-03-15T10:05', '2027-07-09T23:50', '2027-01-01T00:30'].map((d) => Date.parse(`${d}:00-04:00`))]) {
      const r = demoRows(world, 'acct', 'user', now)
      for (const chat of r.conversations) {
        const times = r.messages.filter((m) => m.conversation_id === chat.id).map((m) => String(m.created_at))
        expect(times).toEqual([...new Set(times)].sort())
        expect(Date.parse(times.at(-1)!)).toBeLessThanOrEqual(now)
      }
      expect(r.messages.some((m) => now - Date.parse(String(m.created_at)) < 3_600_000)).toBe(true)
      // Each one's way is walked in order, and it never says something else than their visit.
      const name = new Map(r.pipeline_stages.map((s) => [s.id, String(s.name)]))
      for (const deal of r.deals) {
        const items = r.care_items.filter((i) => i.contact_id === deal.contact_id) as unknown as CareItem[]
        const way = r.deal_moves.filter((m) => m.deal_id === deal.id)
          .map((m) => ({ stage: name.get(m.to_stage_id)!, phase: m.to_phase, at: Date.parse(arrivedAt({ name: name.get(m.to_stage_id)! }, { at: String(m.at) }, items)) }))
        const who = `${r.contacts.find((c) => c.id === deal.contact_id)!.name} · ${new Date(now).toISOString()}`
        expect(way.map((m) => m.at), who).toEqual(way.map((m) => m.at).sort((a, b) => a - b))
        expect(way.at(-1)!.at, who).toBeLessThanOrEqual(now)
        // In one sitting they write and, at most, order: no quote, visit or sample fits in between.
        if (way.at(-1)!.at - way[0].at < 3_600_000) expect(way.length, who).toBeLessThanOrEqual(2)
        const visit = items.find((i) => i.kind === 'visit' && i.confirmed_at)
        if (!visit) continue
        const [agreed, made] = way.filter((m) => m.phase === 'booked')
        expect(agreed.at, who).toBe(Date.parse(visit.confirmed_at!))
        if (made) expect(made.at, who).toBe(Date.parse(visit.starts_at!))
      }
      // Nobody receives two people at once.
      const taken = r.care_items.filter((i) => i.kind === 'visit' && i.starts_at).map((i) => `${i.seller} ${i.starts_at}`)
      expect(new Set(taken).size).toBe(taken.length)
    }
    // Working days only, and never «el» twice or a day left blank.
    expect(rows.care_items.filter((i) => i.status !== 'done').map((i) => i.due_at)).not.toContain('2026-12-25')
    expect(text.includes('el lunes')).toBe(true)
    expect(text.match(/.{0,40}((?<!\{)\{\d\}|\{n\}| de el | del mañana| el mañana| el el ).{0,20}/)?.[0]).toBeUndefined()
  })

  it('belongs to its account, with the same keys in every row', () => {
    for (const [table, list] of Object.entries(rows)) {
      expect(list.length, table).toBeGreaterThan(0)
      for (const row of list) {
        expect(Object.keys(row), table).toEqual(Object.keys(list[0]))
        if ('account_id' in row) expect(row.account_id).toBe('acct')
      }
    }
    expect(new Set(rows.contacts.map((c) => c.phone)).size).toBe(rows.contacts.length)
    // Numbers that can't ring: no Chilean mobile starts with a zero.
    expect(rows.contacts.every((c) => /^5690\d{7}$/.test(String(c.phone)))).toBe(true)
  })

  it('leaves nobody waiting, and asks nothing twice', () => {
    for (const chat of rows.conversations) {
      const name = String(rows.contacts.find((c) => c.id === chat.contact_id)!.name)
      const said = rows.messages.filter((m) => m.conversation_id === chat.id)
      expect(said.at(-1)!.sender_type, name).not.toBe('customer')
      expect(chat.unread_count, name).toBe(0)
      // What they said on the phone isn't asked again in the chat.
      const call = of('voice_calls', chat.contact_id).find((c) => c.status === 'done')
      if (call) expect(said.filter((m) => String(m.created_at) > String(call.started_at) && /¿Qué pasó\?/.test(String(m.content_text))), name).toEqual([])
    }
    // What a person has to decide is somebody's task, and the team knows.
    for (const chat of rows.conversations.filter((c) => c.ai_handoff_summary)) {
      expect(of('care_items', chat.contact_id).some((i) => i.status !== 'done' && i.waits_on === 'us')).toBe(true)
      expect(of('notifications', chat.contact_id).some((n) => n.type === 'ai_agent_handoff')).toBe(true)
    }
  })

  it('has a team that answers at once, whenever it is opened', () => {
    for (const now of [NOW, ...['2027-01-04T09:20', '2027-03-15T13:05', '2027-07-09T23:50'].map((d) => Date.parse(`${d}:00-04:00`))]) {
      const r = demoRows(world, 'acct', 'user', now)
      // As the dashboard measures it: from the first thing they wrote since a person last did.
      const waits = r.conversations.flatMap((chat) => {
        let asked: number | null = null
        return r.messages.filter((m) => m.conversation_id === chat.id).flatMap((m) => {
          const at = Date.parse(String(m.created_at))
          if (m.sender_type === 'customer') asked ??= at
          if (m.sender_type !== 'agent' || asked === null) return []
          const minutes = (at - asked) / 60_000
          asked = null
          return [minutes]
        })
      })
      expect(waits.length).toBeGreaterThan(0)
      // Under the five minutes every account starts with as its target.
      expect(Math.max(...waits)).toBeLessThan(5)
    }
  })

  it('has an answer ready for whoever goes to a person', () => {
    for (const chat of rows.conversations.filter((c) => c.ai_handoff_summary)) {
      const phone = String(rows.contacts.find((c) => c.id === chat.contact_id)!.phone)
      expect(demoReply(world, phone, NOW)).toBeTruthy()
    }
    expect(demoReply(world, '56911111111', NOW)).toBeNull()
  })

  it(erp ? 'shows the ERP of whoever buys' : 'stands without an ERP', () => {
    const seen = rows.contacts.map((c) => [c, demoErp(world, String(c.phone))] as const)
    if (!erp) return expect(seen.every(([, e]) => e === null)).toBe(true)
    for (const [c, e] of seen) {
      const care = of('customer_care', c.id)[0]
      expect(!!e).toBe(!!care?.last_order_at)
      if (!e) continue
      // What they usually take adds up to what they buy in a month.
      const month = (e.total * 30) / Number(care.order_every_days)
      expect(month / Number(care.monthly_value), String(c.name)).toBeGreaterThan(0.75)
      expect(month / Number(care.monthly_value), String(c.name)).toBeLessThan(1.25)
      if (e.credit) expect(e.credit.used).toBeLessThanOrEqual(e.credit.limit)
    }
    // Short of stock only where the story says so.
    const short = seen.filter(([, e]) => e?.usual.some((u) => u.stock < u.quantity)).map(([c]) => c.name)
    expect(short).toEqual({ alimentos: ['Jorge Lillo'], clinicos: ['Teresa Cid'] }[id as string] ?? [])
  })
})

// Any day it is opened: early, late, a weekend, after a long one.
it.each(['2026-12-24T15:10', '2026-12-25T09:30', '2026-12-28T08:20', '2026-12-31T10:00', '2027-01-04T08:20', '2027-03-13T12:00', '2027-07-09T23:50', '2027-09-20T09:05'])(
  'shows visits looked after just as the system does, on %s', (day) => {
    const now = Date.parse(`${day}:00-03:00`)
    const rows = demoRows(WORLDS.corredora, 'acct', 'user', now)
    const visits = rows.care_items.filter((i) => i.kind === 'visit') as unknown as (Visit & { contact_id: string; done_at: string | null })[]
    const calls = new Map(rows.voice_calls.map((c) => [c.id, c]))
    expect(new Set(visits.map((v) => v.outcome))).toEqual(new Set([null, 'interested', 'thinking', 'declined']))
    expect(visits.filter((v) => v.status === 'todo').length, 'somebody has to confirm one').toBeGreaterThan(0)
    expect(visits.some((v) => v.status === 'doing' && v.attending_at && Date.parse(v.starts_at!) > now), 'one ahead').toBe(true)
    for (const v of visits.filter((x) => x.confirmed_at)) {
      // The visit falls between its reminder and its question, and nothing is still to come.
      const steps = [v.confirmed_at, v.reminded_at, v.starts_at, v.asked_at, v.seller_called_at, v.customer_called_at].filter(Boolean) as string[]
      expect(steps).toEqual([...steps].sort())
      if (!v.outcome) continue
      expect(Date.parse(v.done_at!)).toBeLessThanOrEqual(now)
      expect(v.asked_at! < v.done_at!, 'nobody answers before being asked').toBe(true)
      const call = calls.get(v.call_id)
      expect(call ? [call.status, call.contact_id === v.contact_id, !!call.callee] : v.outcome_by).toEqual(call ? ['done', v.outcome_by === 'customer', v.outcome_by === 'seller'] : 'customer')
    }
    expect(new Set(visits.filter((v) => v.call_id).map((v) => v.outcome_by))).toEqual(new Set(['seller', 'customer']))
    // The reminder was answered before the visit, and the message is in the chat.
    const going = visits.find((v) => v.outcome && v.attending_at)!
    expect([going.reminded_at! < going.attending_at!, going.attending_at! < going.starts_at!]).toEqual([true, true])
    expect(rows.messages.filter((m) => String(m.content_text).includes('te recuerdo tu visita')).length).toBeGreaterThan(3)
    expect(rows.message_templates.map((m) => m.name)).toEqual(expect.arrayContaining(['visita_confirmada', 'visita_recordatorio', 'visita_seguimiento']))
  },
)

describe('a demo sends nothing', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** One row per table; what gets written is kept. */
  function fakeDb(rows: Record<string, unknown>, written: Record<string, unknown> = {}) {
    const from = (table: string) => {
      const answer = { data: rows[table] ?? null, error: rows[table] ? null : { message: 'no rows' } }
      const chain: Record<string, unknown> = { then: (done: (a: unknown) => unknown) => Promise.resolve({ error: null }).then(done) }
      for (const step of ['select', 'eq', 'update']) chain[step] = () => chain
      chain.insert = (row: unknown) => ((written[table] = row), chain)
      chain.single = chain.maybeSingle = async () => (written[table] ? { data: { id: 'm1' }, error: null } : answer)
      return chain
    }
    return { from } as unknown as SupabaseClient
  }
  const chat = { conversations: { id: 'cv', contact: { id: 'c', phone: '56900000101' } } }
  const reply = { conversationId: 'cv', messageType: 'text', contentText: 'Hola' }

  it('keeps the answer in the chat and never calls WhatsApp', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const written: Record<string, unknown> = {}
    const sent = await sendMessageToConversation(fakeDb({ ...chat, accounts: { demo_world: 'alimentos' } }, written), 'acct', reply)
    expect(sent.whatsappMessageId).toMatch(/^demo-/)
    expect(written.messages).toMatchObject({ sender_type: 'agent', content_text: 'Hola' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('leaves a real account without a number as it was', async () => {
    const written: Record<string, unknown> = {}
    await expect(sendMessageToConversation(fakeDb({ ...chat, accounts: { demo_world: null } }, written), 'acct', reply)).rejects.toThrow(/not configured/)
    expect(written).toEqual({})
  })
})
