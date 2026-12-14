import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'

vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid.ALERT1' })),
}))
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn((v: string) => `plain:${v}`),
}))

import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import {
  TEAM_ALERT_LIMITS,
  TEAM_ALERT_TEMPLATE,
  alertParam,
  isTeamAlertPhone,
  markTeamAlertFailed,
  parseAlertPhone,
  sendTeamAlert,
} from './team-alert'

const ACCOUNT = 'acct-1'
const NOW = Date.UTC(2026, 11, 14, 18, 0, 0)
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString()

function tables(over: Partial<MemoryTables> = {}): MemoryTables {
  return {
    message_templates: [
      { id: 't1', account_id: ACCOUNT, name: TEAM_ALERT_TEMPLATE, language: 'es', status: 'APPROVED' },
      // Another account's approved template must never be used.
      { id: 't2', account_id: 'other', name: TEAM_ALERT_TEMPLATE, language: 'en', status: 'APPROVED' },
    ],
    whatsapp_config: [
      { id: 'w1', account_id: ACCOUNT, phone_number_id: 'PN-1', access_token: 'enc-token' },
      { id: 'w2', account_id: 'other', phone_number_id: 'PN-OTHER', access_token: 'enc-other' },
    ],
    ai_team_alerts: [],
    ...over,
  }
}

const dbOf = (t: MemoryTables, failing: string[] = []) =>
  createMemoryDb(t, { failing: new Set(failing) }) as unknown as SupabaseClient

function alert(t: MemoryTables, over: Record<string, unknown> = {}, failing: string[] = []) {
  return sendTeamAlert({
    db: dbOf(t, failing),
    accountId: ACCOUNT,
    conversationId: 'conv-1',
    alertPhone: '56912345678',
    kind: 'ai_agent_demo',
    title: 'Demo solicitada',
    detail: 'Carolina Rojas: mañana en la tarde · +56955550101',
    now: NOW,
    ...over,
  })
}

beforeEach(() => {
  vi.mocked(sendTemplateMessage).mockReset()
  vi.mocked(sendTemplateMessage).mockResolvedValue({ messageId: 'wamid.ALERT1' } as never)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('parseAlertPhone', () => {
  it('takes a full international number and returns the digits', () => {
    expect(parseAlertPhone('+56 9 1234 5678')).toBe('56912345678')
    expect(parseAlertPhone('+1 (415) 555-0123')).toBe('14155550123')
  })
  it('refuses a number without the plus and the country code', () => {
    // To the person typing it this is a Chilean mobile; to Meta it is a
    // number somewhere else. Guessing would send alerts to a stranger.
    for (const raw of ['912345678', '56912345678', '09 1234 5678', '+56', 'mi número', '', null, 56912345678]) {
      expect(parseAlertPhone(raw)).toBeNull()
    }
  })
})

describe('alertParam', () => {
  it('makes a value Meta accepts as a template variable', () => {
    expect(alertParam('Carolina:\n  mañana\ten   la tarde.')).toBe('Carolina: mañana en la tarde')
    expect(alertParam('   ')).toBe('-')
    expect(alertParam('Listo..')).toBe('Listo')
  })
  it('cuts a long value and says so', () => {
    const out = alertParam('x'.repeat(1000))
    expect(out.length).toBe(TEAM_ALERT_LIMITS.maxParam)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('isTeamAlertPhone', () => {
  it('recognises the team number however it is written', () => {
    expect(isTeamAlertPhone('+56 9 1234 5678', '56912345678')).toBe(true)
    expect(isTeamAlertPhone('56912345678', '56912345678')).toBe(true)
  })
  it('is false for anyone else, and when no alert number is set', () => {
    expect(isTeamAlertPhone('56987654321', '56912345678')).toBe(false)
    expect(isTeamAlertPhone('56912345678', null)).toBe(false)
    expect(isTeamAlertPhone(null, '56912345678')).toBe(false)
    expect(isTeamAlertPhone('', '')).toBe(false)
    expect(isTeamAlertPhone('123', '123')).toBe(false)
  })
})

describe('sendTeamAlert', () => {
  it('is off without a usable number, and touches nothing', async () => {
    for (const alertPhone of [null, undefined, '', '+56 9', 'abc']) {
      const t = tables()
      expect(await alert(t, { alertPhone })).toBe('off')
      expect(t.ai_team_alerts).toHaveLength(0)
    }
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('sends the approved template of this account to the team number', async () => {
    const t = tables()
    expect(await alert(t)).toBe('sent')

    expect(sendTemplateMessage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sendTemplateMessage).mock.calls[0][0]).toEqual({
      phoneNumberId: 'PN-1',
      accessToken: 'plain:enc-token',
      to: '56912345678',
      accountId: ACCOUNT,
      templateName: 'aviso_equipo',
      language: 'es',
      params: ['Demo solicitada', 'Carolina Rojas: mañana en la tarde · +56955550101'],
    })
    expect(t.ai_team_alerts).toHaveLength(1)
    expect(t.ai_team_alerts[0]).toMatchObject({
      account_id: ACCOUNT,
      conversation_id: 'conv-1',
      kind: 'ai_agent_demo',
      status: 'sent',
      message_id: 'wamid.ALERT1',
      error: null,
    })
  })

  it('never writes the alert text to the log', async () => {
    const t = tables()
    await alert(t)
    expect(JSON.stringify(t.ai_team_alerts)).not.toMatch(/Carolina|Demo solicitada/)
  })

  it('waits for the template: none, pending or rejected sends nothing', async () => {
    for (const rows of [
      [],
      [{ id: 't', account_id: ACCOUNT, name: TEAM_ALERT_TEMPLATE, language: 'es', status: 'PENDING' }],
      [{ id: 't', account_id: ACCOUNT, name: TEAM_ALERT_TEMPLATE, language: 'es', status: 'REJECTED' }],
      // Approved, but in another account.
      [{ id: 't', account_id: 'other', name: TEAM_ALERT_TEMPLATE, language: 'es', status: 'APPROVED' }],
      // Approved, but a different template.
      [{ id: 't', account_id: ACCOUNT, name: 'reactivacion_demo', language: 'es', status: 'APPROVED' }],
    ]) {
      const t = tables({ message_templates: rows })
      expect(await alert(t)).toBe('no_template')
      expect(t.ai_team_alerts).toHaveLength(0)
    }
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('needs a connected line', async () => {
    const t = tables({ whatsapp_config: [{ id: 'w2', account_id: 'other', phone_number_id: 'PN-OTHER', access_token: 'x' }] })
    expect(await alert(t)).toBe('not_connected')
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('alerts once per conversation per hour', async () => {
    const t = tables({
      ai_team_alerts: [
        { id: 'a1', account_id: ACCOUNT, conversation_id: 'conv-1', kind: 'ai_agent_hot_lead', status: 'sent', created_at: iso(20) },
      ],
    })
    expect(await alert(t)).toBe('throttled')
    expect(sendTemplateMessage).not.toHaveBeenCalled()

    // Another conversation is not held back by it…
    expect(await alert(t, { conversationId: 'conv-2' })).toBe('sent')
    // …and neither is the same one an hour later.
    const later = tables({
      ai_team_alerts: [
        { id: 'a1', account_id: ACCOUNT, conversation_id: 'conv-1', kind: 'ai_agent_hot_lead', status: 'sent', created_at: iso(61) },
      ],
    })
    expect(await alert(later)).toBe('sent')
  })

  it('does not let an alert that failed block the next one', async () => {
    const t = tables({
      ai_team_alerts: [
        { id: 'a1', account_id: ACCOUNT, conversation_id: 'conv-1', kind: 'ai_agent_demo', status: 'failed', created_at: iso(5) },
      ],
    })
    expect(await alert(t)).toBe('sent')
  })

  it('stops at the daily cap, counting this account only', async () => {
    const full = Array.from({ length: TEAM_ALERT_LIMITS.perDay }, (_, i) => ({
      id: `a${i}`,
      account_id: ACCOUNT,
      conversation_id: `old-${i}`,
      kind: 'ai_agent_demo',
      status: 'sent',
      created_at: iso(120 + i),
    }))
    expect(await alert(tables({ ai_team_alerts: full }))).toBe('throttled')

    const oneLess = full.slice(1)
    const others = full.map((r) => ({ ...r, id: `o-${r.id}`, account_id: 'other' }))
    expect(await alert(tables({ ai_team_alerts: [...oneLess, ...others] }))).toBe('sent')

    // Yesterday's alerts no longer count.
    const old = full.map((r) => ({ ...r, created_at: iso(25 * 60) }))
    expect(await alert(tables({ ai_team_alerts: old }))).toBe('sent')
  })

  it('records a failure and never throws when Meta refuses', async () => {
    vi.mocked(sendTemplateMessage).mockRejectedValueOnce(new Error('(#131042) Business eligibility payment issue'))
    const t = tables()
    await expect(alert(t)).resolves.toBe('failed')
    expect(t.ai_team_alerts).toHaveLength(1)
    expect(t.ai_team_alerts[0]).toMatchObject({ status: 'failed', message_id: null })
    expect(String(t.ai_team_alerts[0].error)).toContain('131042')
  })

  it('fails closed: if the log cannot be read, no alert that may cost money goes out', async () => {
    const t = tables()
    await expect(alert(t, {}, ['ai_team_alerts'])).resolves.toBe('throttled')
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('never throws when the database itself is down', async () => {
    const t = tables()
    await expect(alert(t, {}, ['message_templates', 'ai_team_alerts'])).resolves.toBe('failed')
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })
})

describe('markTeamAlertFailed', () => {
  it('flips the alert Meta later reported as undelivered, and only that one', async () => {
    const t = tables({
      ai_team_alerts: [
        { id: 'a1', account_id: ACCOUNT, conversation_id: 'c', kind: 'k', status: 'sent', message_id: 'wamid.A', error: null, created_at: iso(3) },
        { id: 'a2', account_id: ACCOUNT, conversation_id: 'c', kind: 'k', status: 'sent', message_id: 'wamid.B', error: null, created_at: iso(2) },
        { id: 'a3', account_id: 'other', conversation_id: 'c', kind: 'k', status: 'sent', message_id: 'wamid.A', error: null, created_at: iso(1) },
      ],
    })
    await markTeamAlertFailed(dbOf(t), ACCOUNT, 'wamid.A', '[131042] Business eligibility payment issue')
    expect(t.ai_team_alerts.map((r) => [r.id, r.status])).toEqual([
      ['a1', 'failed'],
      ['a2', 'sent'],
      ['a3', 'sent'],
    ])
    expect(t.ai_team_alerts[0].error).toContain('131042')
  })

  it('is a no-op for a message id it does not know, or none', async () => {
    const t = tables({
      ai_team_alerts: [{ id: 'a1', account_id: ACCOUNT, status: 'sent', message_id: 'wamid.A', created_at: iso(1) }],
    })
    await markTeamAlertFailed(dbOf(t), ACCOUNT, 'wamid.ZZZ', 'x')
    await markTeamAlertFailed(dbOf(t), ACCOUNT, '', 'x')
    expect(t.ai_team_alerts[0].status).toBe('sent')
    await expect(markTeamAlertFailed(dbOf(t, ['ai_team_alerts']), ACCOUNT, 'wamid.A', 'x')).resolves.toBeUndefined()
  })
})
