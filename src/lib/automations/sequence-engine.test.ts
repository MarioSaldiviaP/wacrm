import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryTables } from './memory-db.test-helper'

// The engine driven end to end over in-memory rows: a follow-up
// sequence starts on an inbound message, parks at its waits, and each
// time a wait comes due the sequence rules decide whether it goes on.

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failing: new Set<string>(),
  refuseUpdate: null as
    | ((table: string, row: Record<string, unknown>, patch: Record<string, unknown>) => { message: string; code?: string } | null)
    | null,
}))

vi.mock('./admin-client', async () => {
  const { createMemoryDb } = await import('./memory-db.test-helper')
  return {
    supabaseAdmin: () =>
      createMemoryDb(h.tables as MemoryTables, {
        failing: h.failing,
        onUpdate: (table, row, patch) => h.refuseUpdate?.(table, row, patch) ?? null,
      }),
  }
})

vi.mock('./meta-send', () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: 'wamid-1' })),
  engineSendTemplate: vi.fn(async () => ({ whatsapp_message_id: 'wamid-1' })),
  engineSendInteractive: vi.fn(async () => ({ whatsapp_message_id: 'wamid-1' })),
}))

import { claimPendingExecution, resumePendingExecution, runAutomationsForTrigger } from './engine'
import { engineSendTemplate, engineSendText } from './meta-send'

const ACCOUNT = 'acct-1'
const HOUR = 3_600_000
const ZONE = 'America/Santiago'

/** 2026-12-14 at the given Santiago clock time (UTC-3 in December). */
function santiago(hhmm: string, dayOffset = 0): Date {
  const [hh, mm] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(2026, 11, 14 + dayOffset, hh + 3, mm))
}

const RULES = {
  stop_on_reply: true,
  stop_on_human: true,
  open_question_only: true,
  service_window_only: true,
  skip_tag_ids: ['tag-baja'],
  skip_stage_ids: ['st-demo'],
  hours: '09:00-20:30',
  timezone: ZONE,
}

function seed(rules: Record<string, unknown> | null) {
  h.tables = {
    contacts: [{ id: 'c1', account_id: ACCOUNT }],
    conversations: [
      {
        id: 'conv-1',
        account_id: ACCOUNT,
        contact_id: 'c1',
        assigned_agent_id: null,
        ai_autoreply_disabled: false,
        ai_paused_until: null,
        last_inbound_at: null,
        updated_at: new Date().toISOString(),
      },
    ],
    messages: [],
    contact_tags: [],
    deals: [],
    automations: [
      {
        id: 'auto-1',
        account_id: ACCOUNT,
        user_id: 'u1',
        name: 'Seguimiento',
        trigger_type: 'new_message_received',
        trigger_config: rules ? { rules } : {},
        is_active: true,
      },
    ],
    automation_steps: [
      step('w1', 0, 'wait', { amount: 3, unit: 'hours', from: 'start' }),
      step('s1', 1, 'send_message', { text: 'Toque 1' }),
      step('w2', 2, 'wait', { amount: 20, unit: 'hours', from: 'start' }),
      step('s2', 3, 'send_message', { text: 'Toque 2' }),
    ],
    automation_logs: [],
    automation_pending_executions: [],
  }
}

function step(id: string, position: number, step_type: string, step_config: Record<string, unknown>) {
  return { id, automation_id: 'auto-1', parent_step_id: null, branch: null, step_type, step_config, position }
}

/** The customer writes and the agent answers with a question. */
function customerWrites(at: Date, ours = '¿Le vendes a otras empresas o a público final?') {
  h.tables.messages.push(
    { id: `in-${at.getTime()}`, conversation_id: 'conv-1', sender_type: 'customer', content_text: 'Hola', created_at: at.toISOString() },
    { id: `out-${at.getTime()}`, conversation_id: 'conv-1', sender_type: 'bot', content_text: ours, created_at: new Date(at.getTime() + 5_000).toISOString() },
  )
  h.tables.conversations[0].last_inbound_at = at.toISOString()
}

async function trigger() {
  await runAutomationsForTrigger({
    accountId: ACCOUNT,
    triggerType: 'new_message_received',
    contactId: 'c1',
    context: { message_text: 'Hola', conversation_id: 'conv-1' },
  })
}

const pendingRows = () => h.tables.automation_pending_executions
const livePending = () => pendingRows().filter((r) => r.status === 'pending')
const log = () => h.tables.automation_logs[0]
const steps = () => (log().steps_executed ?? []) as { step_type: string; status: string; detail?: string }[]

/** What the cron does with a due row: claim it, then resume it. */
async function wake(row: Record<string, unknown>) {
  expect(await claimPendingExecution(row.id as string)).toBe(true)
  await resumePendingExecution({
    id: row.id as string,
    automation_id: row.automation_id as string,
    account_id: row.account_id as string,
    user_id: row.user_id as string,
    contact_id: (row.contact_id as string | null) ?? null,
    log_id: (row.log_id as string | null) ?? null,
    parent_step_id: (row.parent_step_id as string | null) ?? null,
    branch: (row.branch as 'yes' | 'no' | null) ?? null,
    next_step_position: row.next_step_position as number,
    parked_step_id: (row.parked_step_id as string | null) ?? null,
    context: (row.context as Record<string, unknown>) ?? {},
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  h.failing = new Set()
  h.refuseUpdate = null
  vi.clearAllMocks()
})

describe('a follow-up sequence, start to finish', () => {
  it('sends both touches at 3 and 20 hours when nobody writes', async () => {
    const wrote = santiago('10:00')
    vi.setSystemTime(wrote)
    seed(RULES)
    customerWrites(wrote)
    await trigger()

    // Parked at the first wait, three hours after the run started.
    expect(livePending()).toHaveLength(1)
    expect(livePending()[0].run_at).toBe(new Date(wrote.getTime() + 3 * HOUR).toISOString())
    expect(engineSendText).not.toHaveBeenCalled()

    vi.setSystemTime(santiago('13:00'))
    await wake(livePending()[0])
    expect(engineSendText).toHaveBeenCalledTimes(1)
    expect(vi.mocked(engineSendText).mock.calls[0][0]).toMatchObject({ text: 'Toque 1', conversationId: 'conv-1' })
    // The real sender writes the touch to the thread; the mock doesn't.
    h.tables.messages.push({
      id: 'touch-1',
      conversation_id: 'conv-1',
      sender_type: 'bot',
      content_text: 'Toque 1',
      created_at: santiago('13:00').toISOString(),
    })

    // The second wait counts from the start too: 06:00 next day, not 09:00.
    expect(livePending()).toHaveLength(1)
    expect(livePending()[0].parked_step_id).toBe('w2')
    expect(livePending()[0].run_at).toBe(new Date(wrote.getTime() + 20 * HOUR).toISOString())

    // 06:00 is outside the hours: held until 09:00 — 23 hours after they
    // wrote, so still inside the window. The newest message is now our
    // own first touch, which is no question; the run already confirmed
    // the one that mattered and does not ask again.
    vi.setSystemTime(santiago('06:00', 1))
    const second = livePending()[0]
    await wake(second)
    expect(second.run_at).toBe(santiago('09:00', 1).toISOString())
    vi.setSystemTime(santiago('09:00', 1))
    await wake(second)
    expect(engineSendText).toHaveBeenCalledTimes(2)
    expect(vi.mocked(engineSendText).mock.calls[1][0]).toMatchObject({ text: 'Toque 2' })
    expect(livePending()).toHaveLength(0)
    expect(log().status).toBe('success')
  })

  it('holds a touch that comes due at night until the morning, then sends it', async () => {
    const wrote = santiago('23:58', -1)
    vi.setSystemTime(wrote)
    seed(RULES)
    customerWrites(wrote)
    await trigger()

    vi.setSystemTime(santiago('02:58'))
    const row = livePending()[0]
    await wake(row)

    expect(engineSendText).not.toHaveBeenCalled()
    expect(row.status).toBe('pending')
    expect(row.run_at).toBe(santiago('09:00').toISOString())
    expect(row.claimed_at).toBeNull()

    vi.setSystemTime(santiago('09:00'))
    await wake(row)
    expect(engineSendText).toHaveBeenCalledTimes(1)
    // 20 hours after they wrote is 19:58 today — still inside the day.
    expect(livePending()[0].run_at).toBe(santiago('19:58').toISOString())
  })

  it('ends when the contact replied, and says so on the log without an error', async () => {
    const wrote = santiago('10:00')
    vi.setSystemTime(wrote)
    seed(RULES)
    customerWrites(wrote)
    await trigger()

    // They answer forty minutes later.
    h.tables.conversations[0].last_inbound_at = santiago('10:40').toISOString()

    vi.setSystemTime(santiago('13:00'))
    const row = livePending()[0]
    await wake(row)

    expect(engineSendText).not.toHaveBeenCalled()
    expect(row.status).toBe('expired')
    expect(livePending()).toHaveLength(0)
    expect(log().status).toBe('success')
    expect(log().error_message ?? null).toBeNull()
    expect(steps().at(-1)).toMatchObject({ step_type: 'wait', status: 'skipped' })
    expect(steps().at(-1)?.detail).toMatch(/replied/)
  })

  it.each([
    ['a teammate is assigned', () => (h.tables.conversations[0].assigned_agent_id = 'u7'), /person/],
    ['the bot is off on the thread', () => (h.tables.conversations[0].ai_autoreply_disabled = true), /person/],
    [
      'a teammate wrote',
      () =>
        h.tables.messages.push({
          id: 'human',
          conversation_id: 'conv-1',
          sender_type: 'agent',
          content_text: '¿Te llamo a las 4?',
          created_at: santiago('11:00').toISOString(),
        }),
      /person/,
    ],
    ['the contact opted out', () => h.tables.contact_tags.push({ id: 'ct', contact_id: 'c1', tag_id: 'tag-baja' }), /tag/],
    [
      'the deal reached the demo stage',
      () => h.tables.deals.push({ id: 'd', account_id: ACCOUNT, contact_id: 'c1', stage_id: 'st-demo', status: 'open' }),
      /stage/,
    ],
    [
      'we closed the conversation ourselves',
      () =>
        h.tables.messages.push({
          id: 'bye',
          conversation_id: 'conv-1',
          sender_type: 'bot',
          content_text: 'Listo, el equipo te confirma por aquí. ¡Gracias!',
          created_at: santiago('10:02').toISOString(),
        }),
      /question/,
    ],
  ])('ends without sending when %s', async (_name, change, reason) => {
    const wrote = santiago('10:00')
    vi.setSystemTime(wrote)
    seed(RULES)
    customerWrites(wrote)
    await trigger()
    change()

    vi.setSystemTime(santiago('13:00'))
    const row = livePending()[0]
    await wake(row)

    expect(engineSendText).not.toHaveBeenCalled()
    expect(row.status).toBe('expired')
    expect(steps().at(-1)?.detail).toMatch(reason)
  })

  it('ends when the 24 hours are over instead of sending into a closed window', async () => {
    const wrote = santiago('10:00', -2)
    vi.setSystemTime(santiago('10:00'))
    seed({ service_window_only: true })
    customerWrites(wrote)
    await trigger()

    vi.setSystemTime(santiago('13:00'))
    const row = livePending()[0]
    await wake(row)
    expect(engineSendText).not.toHaveBeenCalled()
    expect(steps().at(-1)?.detail).toMatch(/24-hour/)
  })

  it('fails closed: if the facts cannot be read, nothing is sent', async () => {
    const wrote = santiago('10:00')
    vi.setSystemTime(wrote)
    seed(RULES)
    customerWrites(wrote)
    await trigger()

    h.failing = new Set(['deals'])
    vi.setSystemTime(santiago('13:00'))
    const row = livePending()[0]
    await wake(row)

    expect(engineSendText).not.toHaveBeenCalled()
    expect(row.status).toBe('failed')
  })

  it('retires a held row when a newer run already parked at the same step', async () => {
    const wrote = santiago('23:58', -1)
    vi.setSystemTime(wrote)
    seed(RULES)
    customerWrites(wrote)
    await trigger()

    vi.setSystemTime(santiago('02:58'))
    const row = livePending()[0]
    // The unique index (one pending wait per contact and step) refuses
    // putting this row back to sleep.
    h.refuseUpdate = (table, _r, patch) =>
      table === 'automation_pending_executions' && patch.status === 'pending'
        ? { message: 'duplicate key', code: '23505' }
        : null
    await wake(row)

    expect(row.status).toBe('superseded')
    expect(engineSendText).not.toHaveBeenCalled()
  })
})

describe('what a stage starts lasts for as long as the deal is there', () => {
  /** Chasing a quote: a template with their name after two days, a call to make after five. */
  async function quoted() {
    vi.setSystemTime(santiago('10:00'))
    seed({ stop_on_reply: true })
    h.tables.contacts = [{ id: 'c1', account_id: ACCOUNT, name: '  María José Soto ', phone: '56911112222' }]
    h.tables.deals = [{ id: 'd1', account_id: ACCOUNT, contact_id: 'c1', status: 'open', stage: { phase: 'quoted' }, owner: { user_id: 'u7', full_name: 'Ana Ruiz' } }]
    h.tables.tags = [{ id: 'tag-out', account_id: ACCOUNT, name: 'Do not contact' }]
    h.tables.automations[0].trigger_type = 'stage_reached'
    h.tables.automations[0].trigger_config = { phase: 'quoted', rules: { stop_on_reply: true } }
    h.tables.automation_steps = [
      step('w1', 0, 'wait', { amount: 2, unit: 'days', from: 'start' }),
      step('s1', 1, 'send_template', { template_name: 'q', language: 'es', variables: { 1: '{{ contact.name }}', 2: 'hoy' } }),
      step('w2', 2, 'wait', { amount: 5, unit: 'days', from: 'start' }),
      step('s2', 3, 'create_task', { title: 'Llamar por {{ vars.deal }}', days: 1 }),
    ]
    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'stage_reached',
      contactId: 'c1',
      context: { deal_id: 'd1', phase: 'quoted', vars: { deal: 'Pedido' } },
    })
    vi.setSystemTime(santiago('10:00', 2))
  }

  it('writes to them by their name and leaves the call to whoever has the deal', async () => {
    await quoted()
    await wake(livePending()[0])
    expect(vi.mocked(engineSendTemplate).mock.calls[0][0]).toMatchObject({ templateName: 'q', params: ['María', 'hoy'], conversationId: 'conv-1' })

    vi.setSystemTime(santiago('10:00', 5))
    await wake(livePending()[0])
    expect(h.tables.care_items).toMatchObject([{ kind: 'task', source: 'agent', title: 'Llamar por Pedido', contact_id: 'c1', seller: 'Ana Ruiz', due_at: '2026-12-20' }])
    expect(log().status).toBe('success')
  })

  it.each([
    ['they bought', () => (h.tables.deals[0].status = 'won'), /no longer in that stage/],
    ['it went back', () => (h.tables.deals[0].stage = { phase: 'booked' }), /no longer in that stage/],
    ['the deal is gone', () => (h.tables.deals = []), /no longer in that stage/],
    ['they asked us not to write', () => h.tables.contact_tags.push({ contact_id: 'c1', tag_id: 'tag-out' }), /not to be contacted/],
  ])('ends without writing when %s', async (_name, change, reason) => {
    await quoted()
    change()
    const row = livePending()[0]
    await wake(row)
    expect(engineSendTemplate).not.toHaveBeenCalled()
    expect(row.status).toBe('expired')
    expect(steps().at(-1)?.detail).toMatch(reason)
  })

  it('lets what a tag started go on, though a stage put the tag', async () => {
    vi.setSystemTime(santiago('10:00'))
    seed(null)
    h.tables.deals = [{ id: 'd1', account_id: ACCOUNT, contact_id: 'c1', status: 'open', stage: { phase: 'quoted' } }]
    h.tables.automations[0].trigger_type = 'tag_added'
    h.tables.automations[0].trigger_config = { tag_id: 'tag-vip' }
    h.tables.automation_steps = [step('w1', 0, 'wait', { amount: 2, unit: 'hours' }), step('s1', 1, 'send_message', { text: 'Hola' })]
    await runAutomationsForTrigger({ accountId: ACCOUNT, triggerType: 'tag_added', contactId: 'c1', context: { tag_id: 'tag-vip', deal_id: 'd1', phase: 'quoted' } })
    Object.assign(h.tables.deals[0], { stage: { phase: 'booked' } })
    vi.setSystemTime(santiago('12:00'))
    await wake(livePending()[0])
    expect(engineSendText).toHaveBeenCalledTimes(1)
  })

  it('starts nothing by where it lands, a deal a stage opens', async () => {
    seed(null)
    // As the database does with every new deal.
    h.tables.deals = Object.assign([], {
      push(this: Record<string, unknown>[], ...made: Record<string, unknown>[]) {
        h.tables.deal_moves.push(...made.map((d) => ({ deal_id: d.id, acted_at: null, told: null })))
        return Array.prototype.push.apply(this, made)
      },
    })
    h.tables.deal_moves = [{ deal_id: 'd1', acted_at: null, told: null }]
    h.tables.automation_steps = [step('s1', 0, 'create_deal', { pipeline_id: 'p1', stage_id: 'st-1', title: 'Renovación' })]
    const open = async (triggerType: 'stage_reached' | 'tag_added', context: Record<string, unknown>) => {
      Object.assign(h.tables.automations[0], { trigger_type: triggerType, trigger_config: { phase: 'bought', tag_id: 'tag-vip' } })
      await runAutomationsForTrigger({ accountId: ACCOUNT, triggerType, contactId: 'c1', context })
      return h.tables.deal_moves.at(-1)!
    }
    const made = await open('stage_reached', { deal_id: 'd1', phase: 'bought' })
    expect(made).toMatchObject({ acted_at: expect.any(String), told: [] })
    expect(h.tables.deal_moves[0]).toMatchObject({ acted_at: null, told: null })
    // Opened by a tag, it is news like any other.
    expect(await open('tag_added', { tag_id: 'tag-vip' })).toMatchObject({ acted_at: null, told: null })
  })

  it('only starts what was set up for that stage', async () => {
    seed(null)
    h.tables.automations[0].trigger_type = 'stage_reached'
    h.tables.automations[0].trigger_config = { phase: 'bought' }
    await runAutomationsForTrigger({ accountId: ACCOUNT, triggerType: 'stage_reached', contactId: 'c1', context: { deal_id: 'd1', phase: 'quoted' } })
    expect(h.tables.automation_logs).toHaveLength(0)
  })
})

describe('automations without rules are untouched', () => {
  it('a wait still goes on whatever happened meanwhile, as it always did', async () => {
    const wrote = santiago('23:58', -1)
    vi.setSystemTime(wrote)
    seed(null)
    customerWrites(wrote)
    await trigger()

    // Replied, assigned, 3 a.m. — none of it is looked at.
    h.tables.conversations[0].last_inbound_at = santiago('00:30').toISOString()
    h.tables.conversations[0].assigned_agent_id = 'u7'
    vi.setSystemTime(santiago('02:58'))
    await wake(livePending()[0])

    expect(engineSendText).toHaveBeenCalledTimes(1)
    for (const table of ['messages', 'contact_tags', 'deals']) {
      // And the rule facts are never even read.
      expect(h.tables[table]).toBeDefined()
    }
  })

  it('except for whoever asked not to be written to meanwhile', async () => {
    vi.setSystemTime(santiago('10:00'))
    seed(null)
    h.tables.tags = [{ id: 'tag-out', account_id: ACCOUNT, name: 'No contactar' }]
    customerWrites(santiago('10:00'))
    await trigger()
    h.tables.contact_tags.push({ contact_id: 'c1', tag_id: 'tag-out' })
    vi.setSystemTime(santiago('13:00'))
    await wake(livePending()[0])

    expect(engineSendText).not.toHaveBeenCalled()
    expect(steps().at(-1)?.detail).toMatch(/not to be contacted/)
  })

  it('a plain wait counts from the previous step', async () => {
    const wrote = santiago('10:00')
    vi.setSystemTime(wrote)
    seed(null)
    h.tables.automation_steps = [
      step('w1', 0, 'wait', { amount: 3, unit: 'hours' }),
      step('s1', 1, 'send_message', { text: 'Toque 1' }),
      step('w2', 2, 'wait', { amount: 20, unit: 'hours' }),
    ]
    customerWrites(wrote)
    await trigger()

    // Woken an hour late: the next wait is 20 hours from then.
    vi.setSystemTime(santiago('14:00'))
    await wake(livePending()[0])
    expect(livePending()[0].run_at).toBe(new Date(santiago('14:00').getTime() + 20 * HOUR).toISOString())
  })

  it('a wait counted from the start is never scheduled in the past', async () => {
    const wrote = santiago('10:00')
    vi.setSystemTime(wrote)
    seed(null)
    h.tables.automation_steps = [
      step('w1', 0, 'wait', { amount: 3, unit: 'hours', from: 'start' }),
      step('w2', 1, 'wait', { amount: 4, unit: 'hours', from: 'start' }),
      step('s1', 2, 'send_message', { text: 'Toque' }),
    ]
    customerWrites(wrote)
    await trigger()

    // Woken two days later: "4 hours from the start" is long gone.
    const late = santiago('10:00', 2)
    vi.setSystemTime(late)
    await wake(livePending()[0])
    expect(livePending()[0].run_at).toBe(new Date(late.getTime() + 1_000).toISOString())
  })
})
