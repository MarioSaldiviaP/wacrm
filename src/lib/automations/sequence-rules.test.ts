import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  NO_FACTS,
  SEQUENCE_RULE_LIMITS,
  SERVICE_WINDOW_MS,
  countSequenceRules,
  draftSequenceRules,
  endsWithQuestion,
  isValidHours,
  judgeSequence,
  loadSequenceFacts,
  nextOpening,
  readSequenceRules,
  withSequenceRules,
  type SequenceFacts,
  type SequenceRules,
} from './sequence-rules'
import { createMemoryDb, type MemoryTables } from './memory-db.test-helper'

const HOUR = 3_600_000
const ZONE = 'America/Santiago' // UTC-3 in December

/** 2026-12-14 at the given Santiago clock time. */
function santiago(hhmm: string, dayOffset = 0): Date {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(2026, 11, 14 + dayOffset, h + 3, m))
}

function facts(over: Partial<SequenceFacts> = {}): SequenceFacts {
  return { ...NO_FACTS, tagIds: [], openStageIds: [], ...over }
}

describe('isValidHours', () => {
  it('accepts a start and an end on the clock', () => {
    expect(isValidHours('09:00-20:30')).toBe(true)
    expect(isValidHours('22:00-06:00')).toBe(true)
  })
  it('refuses anything else', () => {
    for (const v of ['9:00-20:30', '09:00', '09:00-24:00', '09:60-10:00', '09:00-09:00', '', null, 5]) {
      expect(isValidHours(v)).toBe(false)
    }
  })
})

describe('readSequenceRules', () => {
  it('is null for an automation without rules — every automation that existed before', () => {
    expect(readSequenceRules({})).toBeNull()
    expect(readSequenceRules(null)).toBeNull()
    expect(readSequenceRules({ keywords: ['precio'], match_type: 'contains' })).toBeNull()
    expect(readSequenceRules({ rules: {} })).toBeNull()
    expect(readSequenceRules({ rules: [] })).toBeNull()
    expect(readSequenceRules({ rules: 'stop' })).toBeNull()
  })

  it('keeps only switches that are exactly true', () => {
    expect(
      readSequenceRules({
        rules: { stop_on_reply: true, stop_on_human: 'yes', open_question_only: 1, service_window_only: false },
      }),
    ).toEqual({ stop_on_reply: true })
  })

  it('cleans the id lists: strings only, trimmed, no repeats, capped', () => {
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`)
    const rules = readSequenceRules({
      rules: { skip_tag_ids: [' a ', 'a', '', 7, null, 'b'], skip_stage_ids: many },
    })
    expect(rules?.skip_tag_ids).toEqual(['a', 'b'])
    expect(rules?.skip_stage_ids).toHaveLength(SEQUENCE_RULE_LIMITS.maxIds)
  })

  it('takes the hours only together with a real time zone', () => {
    expect(readSequenceRules({ rules: { hours: '09:00-20:30', timezone: ZONE } })).toEqual({
      hours: '09:00-20:30',
      timezone: ZONE,
    })
    // No zone would mean reading the clock in UTC: three hours off in Chile.
    expect(readSequenceRules({ rules: { hours: '09:00-20:30' } })).toBeNull()
    expect(readSequenceRules({ rules: { hours: '09:00-20:30', timezone: 'Mars/Olympus' } })).toBeNull()
    expect(readSequenceRules({ rules: { hours: 'mañana', timezone: ZONE } })).toBeNull()
  })
})

describe('endsWithQuestion', () => {
  it('sees a question left hanging', () => {
    expect(endsWithQuestion('¿Le vendes a otras empresas o a público final?')).toBe(true)
    expect(endsWithQuestion('Perfecto. ¿Te acomoda mañana en la tarde?  ')).toBe(true)
    expect(endsWithQuestion('¿Seguimos? 🙂')).toBe(true)
    expect(endsWithQuestion('*¿Te serviría así?*')).toBe(true)
    expect(endsWithQuestion('(¿hablamos mañana?)')).toBe(true)
    expect(endsWithQuestion('どうですか？')).toBe(true)
  })
  it('does not mistake a closing line for one', () => {
    expect(endsWithQuestion('Listo, el equipo te confirma por aquí. ¡Gracias!')).toBe(false)
    expect(endsWithQuestion('¿Sabes qué? Cuando te acomode, me escribes por aquí.')).toBe(false)
    expect(endsWithQuestion('¡Mucho éxito! 🙌')).toBe(false)
    expect(endsWithQuestion('')).toBe(false)
    expect(endsWithQuestion(null)).toBe(false)
    expect(endsWithQuestion('???')).toBe(true)
    expect(endsWithQuestion('🙂')).toBe(false)
  })
})

describe('nextOpening', () => {
  it('is now when the clock is already inside the hours', () => {
    const now = santiago('15:20')
    expect(nextOpening(now, '09:00-20:30', ZONE)).toBe(now)
  })
  it('is this morning when it is before opening', () => {
    expect(nextOpening(santiago('03:10'), '09:00-20:30', ZONE).toISOString()).toBe(
      santiago('09:00').toISOString(),
    )
  })
  it('is tomorrow morning when it is after closing', () => {
    expect(nextOpening(santiago('23:58'), '09:00-20:30', ZONE).toISOString()).toBe(
      santiago('09:00', 1).toISOString(),
    )
  })
  it('treats the closing minute as closed', () => {
    expect(nextOpening(santiago('20:30'), '09:00-20:30', ZONE).toISOString()).toBe(
      santiago('09:00', 1).toISOString(),
    )
  })
  it('handles hours that run past midnight', () => {
    const late = santiago('23:00')
    expect(nextOpening(late, '22:00-06:00', ZONE)).toBe(late)
    expect(nextOpening(santiago('12:00'), '22:00-06:00', ZONE).toISOString()).toBe(
      santiago('22:00').toISOString(),
    )
  })
  it('drops the seconds so the run wakes on the minute', () => {
    const now = new Date(santiago('08:59').getTime() + 42_000)
    expect(nextOpening(now, '09:00-20:30', ZONE).toISOString()).toBe(santiago('09:00').toISOString())
  })
})

describe('judgeSequence', () => {
  const now = santiago('15:00')
  const start = now.getTime() - 3 * HOUR

  // A chat the team filed as a demo is a test of the system: no
  // sequence follows it up, even one with no rule against anything.
  it('stops for a demo chat, before any other rule is looked at', () => {
    const stop = { kind: 'stop', reason: 'demo_chat' }
    expect(judgeSequence({}, facts({ demoChat: true }), now)).toEqual(stop)
    expect(
      judgeSequence(
        { stop_on_reply: true, hours: '09:00-10:00', timezone: 'America/Santiago' },
        facts({ demoChat: true, startedAt: start, lastInboundAt: start + 1 }),
        now,
      ),
    ).toEqual(stop)
    expect(judgeSequence({}, facts({ demoChat: false }), now)).toEqual({ kind: 'go' })
  })

  it('lets a run go on when no rule objects', () => {
    const all: SequenceRules = {
      stop_on_reply: true,
      stop_on_human: true,
      open_question_only: true,
      service_window_only: true,
      skip_tag_ids: ['baja'],
      skip_stage_ids: ['demo'],
      hours: '09:00-20:30',
      timezone: ZONE,
    }
    const verdict = judgeSequence(
      all,
      facts({
        startedAt: start,
        lastInboundAt: start - 1000,
        lastMessage: { fromCustomer: false, text: '¿Te acomoda mañana?' },
        tagIds: ['otra'],
        openStageIds: ['tibio'],
      }),
      now,
    )
    expect(verdict).toEqual({ kind: 'go' })
  })

  describe('stop_on_reply', () => {
    const rules: SequenceRules = { stop_on_reply: true }
    it('stops when the contact wrote after the run started', () => {
      expect(judgeSequence(rules, facts({ startedAt: start, lastInboundAt: start + 60_000 }), now)).toEqual({
        kind: 'stop',
        reason: 'replied',
      })
    })
    it('does not count the message that started the run', () => {
      expect(judgeSequence(rules, facts({ startedAt: start, lastInboundAt: start - 500 }), now)).toEqual({
        kind: 'go',
      })
    })
    it('goes on when the start of the run is unknown rather than guess', () => {
      expect(judgeSequence(rules, facts({ startedAt: null, lastInboundAt: now.getTime() }), now)).toEqual({
        kind: 'go',
      })
    })
    it('is off unless asked for', () => {
      expect(judgeSequence({}, facts({ startedAt: start, lastInboundAt: start + 60_000 }), now)).toEqual({
        kind: 'go',
      })
    })
  })

  describe('stop_on_human', () => {
    const rules: SequenceRules = { stop_on_human: true }
    const stop = { kind: 'stop', reason: 'human' }
    it('stops on an assigned chat', () => {
      expect(judgeSequence(rules, facts({ assigned: true }), now)).toEqual(stop)
    })
    it('stops when the bot is off on the thread (taken over, or opted out)', () => {
      expect(judgeSequence(rules, facts({ botOff: true }), now)).toEqual(stop)
    })
    it('stops while a teammate pause runs, and not after it ended', () => {
      expect(judgeSequence(rules, facts({ pausedUntil: now.getTime() + HOUR }), now)).toEqual(stop)
      expect(judgeSequence(rules, facts({ pausedUntil: now.getTime() - HOUR }), now)).toEqual({ kind: 'go' })
    })
    it('stops when a teammate wrote after the run started, not before', () => {
      expect(judgeSequence(rules, facts({ startedAt: start, lastHumanAt: start + 1 }), now)).toEqual(stop)
      expect(judgeSequence(rules, facts({ startedAt: start, lastHumanAt: start - 1 }), now)).toEqual({
        kind: 'go',
      })
    })
  })

  it('stops on an excluded tag or an open deal in an excluded stage', () => {
    expect(judgeSequence({ skip_tag_ids: ['baja', 'cliente'] }, facts({ tagIds: ['x', 'cliente'] }), now)).toEqual({
      kind: 'stop',
      reason: 'tag',
    })
    expect(judgeSequence({ skip_stage_ids: ['demo'] }, facts({ openStageIds: ['demo'] }), now)).toEqual({
      kind: 'stop',
      reason: 'stage',
    })
    expect(judgeSequence({ skip_tag_ids: ['baja'], skip_stage_ids: ['demo'] }, facts({ tagIds: ['x'] }), now)).toEqual({
      kind: 'go',
    })
  })

  describe('open_question_only', () => {
    const rules: SequenceRules = { open_question_only: true }
    const stop = { kind: 'stop', reason: 'no_open_question' }
    it('goes on when our last message asked something', () => {
      expect(
        judgeSequence(rules, facts({ lastMessage: { fromCustomer: false, text: '¿Cómo te llegan hoy los pedidos?' } }), now),
      ).toEqual({ kind: 'go' })
    })
    it('stops when we closed the conversation ourselves', () => {
      expect(
        judgeSequence(rules, facts({ lastMessage: { fromCustomer: false, text: 'Listo, el equipo te confirma. ¡Gracias!' } }), now),
      ).toEqual(stop)
    })
    it('does not ask again once an earlier wait of the run confirmed it', () => {
      // By the second touch the newest message is the first touch itself.
      const afterFirstTouch = facts({
        questionConfirmed: true,
        lastMessage: { fromCustomer: false, text: 'Te escribo de nuevo por si se te pasó.' },
      })
      expect(judgeSequence(rules, afterFirstTouch, now)).toEqual({ kind: 'go' })
    })
    it('stops when the last word was theirs, or the thread is empty', () => {
      expect(judgeSequence(rules, facts({ lastMessage: { fromCustomer: true, text: '¿y el precio?' } }), now)).toEqual(stop)
      expect(judgeSequence(rules, facts({ lastMessage: null }), now)).toEqual(stop)
    })
  })

  describe('service_window_only', () => {
    const rules: SequenceRules = { service_window_only: true }
    const stop = { kind: 'stop', reason: 'window_closed' }
    it('goes on inside the 24 hours', () => {
      expect(judgeSequence(rules, facts({ lastInboundAt: now.getTime() - 20 * HOUR }), now)).toEqual({ kind: 'go' })
    })
    it('stops after them, and in the last minutes before', () => {
      expect(judgeSequence(rules, facts({ lastInboundAt: now.getTime() - SERVICE_WINDOW_MS - 1 }), now)).toEqual(stop)
      expect(
        judgeSequence(
          rules,
          facts({ lastInboundAt: now.getTime() - SERVICE_WINDOW_MS + SEQUENCE_RULE_LIMITS.windowMarginMs - 1 }),
          now,
        ),
      ).toEqual(stop)
    })
    it('stops when the contact never wrote: there is no window to speak of', () => {
      expect(judgeSequence(rules, facts(), now)).toEqual(stop)
    })
  })

  describe('hours', () => {
    const rules: SequenceRules = { hours: '09:00-20:30', timezone: ZONE }
    it('holds a night-time run until the morning', () => {
      const night = santiago('02:58')
      expect(judgeSequence(rules, facts(), night)).toEqual({ kind: 'postpone', until: santiago('09:00') })
    })
    it('goes on during the day', () => {
      expect(judgeSequence(rules, facts(), santiago('09:00'))).toEqual({ kind: 'go' })
    })
    it('ends the run now when morning would be past the 24 hours', () => {
      // They wrote at 02:00 yesterday; it is 23:00. 09:00 tomorrow is 31 hours later.
      const night = santiago('23:00')
      const wrote = santiago('02:00').getTime()
      expect(
        judgeSequence({ ...rules, service_window_only: true }, facts({ lastInboundAt: wrote }), night),
      ).toEqual({ kind: 'stop', reason: 'window_closed' })
    })
    it('holds it when morning is still inside the 24 hours', () => {
      // They wrote at 23:58; it is 02:58. 09:00 is nine hours after their message.
      const wrote = santiago('23:58', -1).getTime()
      expect(
        judgeSequence({ ...rules, service_window_only: true }, facts({ lastInboundAt: wrote }), santiago('02:58')),
      ).toEqual({ kind: 'postpone', until: santiago('09:00') })
    })
  })

  it('checks the reasons to stop before the clock', () => {
    const verdict = judgeSequence(
      { stop_on_reply: true, hours: '09:00-20:30', timezone: ZONE },
      facts({ startedAt: 1, lastInboundAt: 2 }),
      santiago('03:00'),
    )
    expect(verdict).toEqual({ kind: 'stop', reason: 'replied' })
  })
})

describe('builder helpers', () => {
  it('counts the rules that are on', () => {
    expect(countSequenceRules(null)).toBe(0)
    expect(
      countSequenceRules({ stop_on_reply: true, skip_tag_ids: ['a', 'b'], hours: '09:00-20:30', timezone: ZONE }),
    ).toBe(3)
  })

  it('writes rules into the trigger config without touching the rest of it', () => {
    const config = { keywords: ['precio'], match_type: 'contains' }
    const next = withSequenceRules(config, { stop_on_reply: true, stop_on_human: false, skip_tag_ids: [] })
    expect(next).toEqual({ keywords: ['precio'], match_type: 'contains', rules: { stop_on_reply: true } })
    expect(config).toEqual({ keywords: ['precio'], match_type: 'contains' })
  })

  it('removes the key when the last rule is switched off', () => {
    const next = withSequenceRules({ tag_id: 't1', rules: { stop_on_reply: true } }, { stop_on_reply: false })
    expect(next).toEqual({ tag_id: 't1' })
  })

  it('round-trips through the reader', () => {
    const rules: SequenceRules = {
      stop_on_reply: true,
      stop_on_human: true,
      open_question_only: true,
      service_window_only: true,
      skip_tag_ids: ['a'],
      skip_stage_ids: ['s'],
      hours: '09:00-20:30',
      timezone: ZONE,
    }
    expect(readSequenceRules(withSequenceRules({}, rules))).toEqual(rules)
  })

  it('keeps a half-typed schedule for the fields, which the engine would not use', () => {
    const config = withSequenceRules({}, { stop_on_reply: true, hours: '09:00-', timezone: ZONE })
    expect(draftSequenceRules(config)).toEqual({ stop_on_reply: true, hours: '09:00-', timezone: ZONE })
    expect(readSequenceRules(config)).toEqual({ stop_on_reply: true })
  })
})

describe('loadSequenceFacts', () => {
  const ACCOUNT = 'acct-1'
  const t0 = Date.UTC(2026, 11, 14, 12, 0, 0)
  const iso = (offsetMin: number) => new Date(t0 + offsetMin * 60_000).toISOString()

  function tables(): MemoryTables {
    return {
      automation_logs: [
        { id: 'log-1', account_id: ACCOUNT, created_at: iso(0) },
        { id: 'log-x', account_id: 'other', created_at: iso(-999) },
      ],
      conversations: [
        {
          id: 'conv-1',
          account_id: ACCOUNT,
          contact_id: 'c1',
          assigned_agent_id: null,
          ai_autoreply_disabled: false,
          ai_paused_until: iso(90),
          last_inbound_at: iso(-1),
          updated_at: iso(5),
        },
        {
          id: 'conv-old',
          account_id: ACCOUNT,
          contact_id: 'c1',
          assigned_agent_id: 'u9',
          ai_autoreply_disabled: true,
          ai_paused_until: null,
          last_inbound_at: iso(-5000),
          updated_at: iso(-5000),
        },
        // Same contact id in another account must never be read.
        {
          id: 'conv-foreign',
          account_id: 'other',
          contact_id: 'c1',
          assigned_agent_id: 'u1',
          ai_autoreply_disabled: true,
          ai_paused_until: null,
          last_inbound_at: iso(999),
          updated_at: iso(999),
        },
      ],
      messages: [
        { id: 'm1', conversation_id: 'conv-1', sender_type: 'customer', content_text: 'Hola', created_at: iso(-1) },
        { id: 'm2', conversation_id: 'conv-1', sender_type: 'agent', content_text: 'Te llamo', created_at: iso(2) },
        { id: 'm3', conversation_id: 'conv-1', sender_type: 'bot', content_text: '¿Seguimos?', created_at: iso(4) },
        { id: 'm9', conversation_id: 'conv-old', sender_type: 'customer', content_text: 'viejo', created_at: iso(-5000) },
      ],
      contact_tags: [
        { id: 'ct1', contact_id: 'c1', tag_id: 'tag-baja' },
        { id: 'ct2', contact_id: 'c2', tag_id: 'tag-otro' },
      ],
      deals: [
        { id: 'd1', account_id: ACCOUNT, contact_id: 'c1', stage_id: 'st-tibio', status: 'open' },
        { id: 'd2', account_id: ACCOUNT, contact_id: 'c1', stage_id: 'st-ganado', status: 'won' },
        { id: 'd3', account_id: 'other', contact_id: 'c1', stage_id: 'st-foreign', status: 'open' },
      ],
    }
  }

  const db = (t: MemoryTables, failing: string[] = []) =>
    createMemoryDb(t, { failing: new Set(failing) }) as unknown as SupabaseClient

  it('reads the thread the run belongs to', async () => {
    const f = await loadSequenceFacts(db(tables()), {
      accountId: ACCOUNT,
      contactId: 'c1',
      conversationId: 'conv-1',
      logId: 'log-1',
    })
    expect(f).toEqual({
      startedAt: t0,
      lastInboundAt: t0 - 60_000,
      lastHumanAt: t0 + 2 * 60_000,
      assigned: false,
      botOff: false,
      pausedUntil: t0 + 90 * 60_000,
      lastMessage: { fromCustomer: false, text: '¿Seguimos?' },
      questionConfirmed: false,
      tagIds: ['tag-baja'],
      openStageIds: ['st-tibio'],
    })
  })

  it('marks a demo chat by the demo tag of this account', async () => {
    const t = tables()
    t.tags = [
      { id: 'tag-demo', account_id: ACCOUNT, name: 'Demo de prueba' },
      { id: 'tag-baja', account_id: ACCOUNT, name: 'No contactar' },
    ]
    const args = { accountId: ACCOUNT, contactId: 'c1', conversationId: 'conv-1', logId: 'log-1' }
    expect((await loadSequenceFacts(db(t), args)).demoChat).toBeUndefined()

    t.contact_tags.push({ id: 'ct3', contact_id: 'c1', tag_id: 'tag-demo' })
    expect((await loadSequenceFacts(db(t), args)).demoChat).toBe(true)

    // A tag with that name in another account means nothing here.
    t.tags[0].account_id = 'other'
    expect((await loadSequenceFacts(db(t), args)).demoChat).toBeUndefined()
  })

  it('refuses to guess when the tags cannot be read', async () => {
    await expect(
      loadSequenceFacts(db(tables(), ['tags']), {
        accountId: ACCOUNT,
        contactId: 'c1',
        conversationId: 'conv-1',
        logId: 'log-1',
      }),
    ).rejects.toThrow('tags unavailable')
  })

  it("falls back to the contact's most recent thread in this account", async () => {
    const f = await loadSequenceFacts(db(tables()), {
      accountId: ACCOUNT,
      contactId: 'c1',
      conversationId: null,
      logId: 'log-1',
    })
    expect(f.assigned).toBe(false)
    expect(f.lastMessage?.text).toBe('¿Seguimos?')
  })

  it('never reads a thread, a log or a deal from another account', async () => {
    const f = await loadSequenceFacts(db(tables()), {
      accountId: ACCOUNT,
      contactId: 'c1',
      conversationId: 'conv-foreign',
      logId: 'log-x',
    })
    expect(f.startedAt).toBeNull()
    expect(f.lastMessage).toBeNull()
    expect(f.assigned).toBe(false)
    expect(f.openStageIds).toEqual(['st-tibio'])
  })

  it("uses the newest customer message when the thread's own timestamp is empty", async () => {
    const t = tables()
    t.conversations[0].last_inbound_at = null
    t.messages = [
      { id: 'm1', conversation_id: 'conv-1', sender_type: 'customer', content_text: '¿precio?', created_at: iso(7) },
    ]
    const f = await loadSequenceFacts(db(t), {
      accountId: ACCOUNT,
      contactId: 'c1',
      conversationId: 'conv-1',
      logId: null,
    })
    expect(f.lastInboundAt).toBe(t0 + 7 * 60_000)
    expect(f.lastMessage).toEqual({ fromCustomer: true, text: '¿precio?' })
    expect(f.lastHumanAt).toBeNull()
  })

  it('has nothing to say about a run without a contact', async () => {
    const f = await loadSequenceFacts(db(tables()), { accountId: ACCOUNT, contactId: null, logId: 'log-1' })
    expect(f).toEqual({ ...NO_FACTS, startedAt: t0 })
  })

  it('throws when any of the reads fails, so the caller cannot go on unchecked', async () => {
    for (const table of ['automation_logs', 'conversations', 'messages', 'contact_tags', 'deals']) {
      await expect(
        loadSequenceFacts(db(tables(), [table]), {
          accountId: ACCOUNT,
          contactId: 'c1',
          conversationId: 'conv-1',
          logId: 'log-1',
        }),
      ).rejects.toThrow(`${table} unavailable`)
    }
  })
})
