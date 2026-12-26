import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const alerts = vi.hoisted(() => ({
  sendTeamAlert: vi.fn<(args: { kind: string } & Record<string, unknown>) => Promise<string>>(
    async () => 'sent',
  ),
}))
vi.mock('./team-alert', () => ({ sendTeamAlert: alerts.sendTeamAlert }))

import {
  clearUnansweredFlag,
  createAgentExecutor,
  createSimExecutor,
  fileCall,
  fileNewcomer,
  flagUnanswered,
  optOut,
  withContactPhone,
  type AgentExecContext,
  type CallLeft,
} from './execute'
import { mergeDealNotes, scoreIn } from './notes'
import { TOOL_RESULT, toolResultsFor, type AgentAction } from './tools'
import type { AgentSalesProfile } from './profile'

// ------------------------------------------------------------
// A recording stand-in for the Supabase query builder. Every awaited
// chain is logged as one operation and answered by `respond`.
// ------------------------------------------------------------

interface Op {
  table: string
  kind: 'select' | 'insert' | 'update' | 'upsert'
  payload?: unknown
  filters: Record<string, unknown>
}

type Rows = Record<string, unknown>[]

function fakeDb(respond: (op: Op) => Rows | null = () => []) {
  const ops: Op[] = []
  const db = {
    from(table: string) {
      const op: Op = { table, kind: 'select', filters: {} }
      const settle = (single: boolean) => {
        ops.push(op)
        const rows = respond(op) ?? []
        return Promise.resolve({
          data: single ? (rows[0] ?? null) : rows,
          error: null,
          count: rows.length,
        })
      }
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: (payload: unknown) => {
          op.kind = 'insert'
          op.payload = payload
          return chain
        },
        update: (payload: unknown) => {
          op.kind = 'update'
          op.payload = payload
          return chain
        },
        upsert: (payload: unknown) => {
          op.kind = 'upsert'
          op.payload = payload
          return chain
        },
        eq: (column: string, value: unknown) => {
          op.filters[column] = value
          return chain
        },
        in: (column: string, value: unknown) => {
          op.filters[column] = value
          return chain
        },
        gte: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => settle(true),
        single: () => settle(true),
        then: (
          resolve: (v: unknown) => unknown,
          reject: (e: unknown) => unknown,
        ) => settle(false).then(resolve, reject),
      }
      return chain
    },
  }
  const of = (table: string, kind: Op['kind']) =>
    ops.filter((o) => o.table === table && o.kind === kind)
  return { db: db as unknown as SupabaseClient, ops, of }
}

function ctx(db: SupabaseClient, over: Partial<AgentExecContext> = {}): AgentExecContext {
  return {
    db,
    accountId: 'acct-1',
    conversationId: 'conv-1',
    contactId: 'contact-1',
    ownerUserId: 'owner-1',
    handoffAgentId: null,
    pipelineId: null,
    ...over,
  }
}

const CONTACT = { name: 'Ana', phone: '+56911112222', company: null }
const STAGES = [
  { id: 's-new', name: 'New', position: 0, phase: 'talking' },
  { id: 's-warm', name: 'Warm', position: 1, phase: 'qualified' },
  { id: 's-demo', name: 'Demo', position: 2, phase: 'booked' },
  { id: 's-customer', name: 'Customer', position: 3, phase: 'bought' },
  { id: 's-reactivate', name: 'Por reactivar', position: 4, phase: 'paused' },
  { id: 's-cold', name: 'Frío', position: 5, phase: 'paused' },
]

/** A pipeline that already exists, plus whatever deal the test wants. */
function withPipeline(deal: Record<string, unknown> | null) {
  return (op: Op): Rows => {
    if (op.kind !== 'select') return op.table === 'pipelines' ? [{ id: 'pipe-1' }] : []
    switch (op.table) {
      case 'pipelines':
        return [{ id: 'pipe-1' }]
      case 'pipeline_stages':
        return STAGES
      case 'deals':
        return deal ? [deal] : []
      case 'contacts':
        return [CONTACT]
      case 'accounts':
        return [{ default_currency: 'CLP' }]
      case 'profiles':
        return [{ user_id: 'owner-1' }, { user_id: 'admin-1' }]
      default:
        return []
    }
  }
}

const HOT = {
  vende_a_empresas: true,
  problema_claro: true,
  pedidos_habituales: true,
  sistema_o_listas: true,
  decide: true,
  quiere_ahora: true,
  empresa: 'Ferretería Sur',
  resumen: 'Distribuidora, 300 pedidos al mes',
}

describe('mergeDealNotes', () => {
  it('writes the agent lines above what a person wrote', () => {
    expect(
      mergeDealNotes('Llamar el lunes', { summary: 'Score 70/100. Mayorista' }),
    ).toBe('🤖 Score 70/100. Mayorista\nLlamar el lunes')
  })

  it('replaces its own lines and never a person’s', () => {
    const first = mergeDealNotes('Ojo: paga a 60 días', {
      summary: 'Score 40/100',
      next: 'Confirm demo: jueves',
    })
    const second = mergeDealNotes(first, { summary: 'Score 85/100' })
    expect(second).toBe(
      '🤖 Score 85/100\n🤖 Next step: Confirm demo: jueves\nOjo: paga a 60 días',
    )
  })

  it('flattens a multi-line summary so it stays one agent line', () => {
    expect(mergeDealNotes(null, { summary: 'a\nb' })).toBe('🤖 a b')
  })

  it('returns an empty string when there is nothing to say', () => {
    expect(mergeDealNotes(null, {})).toBe('')
  })

  it('keeps what they said on the phone next to what the chat says of them', () => {
    const chat = mergeDealNotes('Paga a 60 días', { summary: 'Score 45/100. Shop', next: 'Send the list' })
    const call = mergeDealNotes(chat, { call: 'Runs out of stock on Fridays', next: 'Visit: Thursday 10:00' })
    expect(call).toBe('🤖 Score 45/100. Shop\n🤖 Call: Runs out of stock on Fridays\n🤖 Next step: Visit: Thursday 10:00\nPaga a 60 días')
    expect(mergeDealNotes(call, { summary: 'Score 80/100. Shop' })).toBe(call.replace('45', '80'))
    expect([scoreIn(call), scoreIn('🤖 Call: 300 orders'), scoreIn('Score 90/100'), scoreIn(null)]).toEqual([45, 0, 0, 0])
  })
})

describe('guardar_lead', () => {
  it('logs the action and saves name, company and a valid email', async () => {
    const f = fakeDb()
    const result = await createAgentExecutor(ctx(f.db))('guardar_lead', {
      nombre: 'Ana Rojas',
      empresa: 'Ferretería Sur',
      correo: 'ana@ferreteriasur.cl',
    })
    expect(result).toBe(TOOL_RESULT.leadSaved)
    expect(f.of('ai_agent_actions', 'insert')[0].payload).toMatchObject({
      account_id: 'acct-1',
      conversation_id: 'conv-1',
      tool: 'guardar_lead',
      detail: 'Ana Rojas, Ferretería Sur, ana@ferreteriasur.cl',
    })
    const update = f.of('contacts', 'update')[0]
    expect(update.payload).toEqual({
      name: 'Ana Rojas',
      company: 'Ferretería Sur',
      email: 'ana@ferreteriasur.cl',
    })
    // Scoped to the account: the service role bypasses RLS.
    expect(update.filters).toMatchObject({ id: 'contact-1', account_id: 'acct-1' })
    expect(f.of('contact_notes', 'insert')).toHaveLength(0)
  })

  it('drops an email that is not one and keeps the ERP as a note', async () => {
    const f = fakeDb()
    await createAgentExecutor(ctx(f.db))('guardar_lead', {
      nombre: 'Ana',
      empresa: 'Sur',
      correo: 'no tengo',
      erp: 'Odoo',
    })
    expect(f.of('contacts', 'update')[0].payload).toEqual({
      name: 'Ana',
      company: 'Sur',
    })
    expect(f.of('contact_notes', 'insert')[0].payload).toMatchObject({
      contact_id: 'contact-1',
      user_id: 'owner-1',
      account_id: 'acct-1',
      note_text: '🤖 ERP: Odoo',
    })
  })
})

describe('pasar_a_humano', () => {
  it('alerts the owner and admins the first time and keeps the bot on', async () => {
    const f = fakeDb(withPipeline(null))
    const result = await createAgentExecutor(ctx(f.db))('pasar_a_humano', {
      motivo: 'pide que lo llamen',
    })
    expect(result).toBe(TOOL_RESULT.teamNotified)

    const note = f.of('conversations', 'update')[0].payload as Record<string, unknown>
    expect(note.ai_handoff_summary).toContain('pide que lo llamen')
    // Soft handoff: the agent keeps answering.
    expect(note).not.toHaveProperty('ai_autoreply_disabled')
    expect(note).not.toHaveProperty('assigned_agent_id')

    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows.map((r) => r.user_id)).toEqual(['owner-1', 'admin-1'])
    expect(rows[0]).toMatchObject({
      type: 'ai_agent_handoff',
      conversation_id: 'conv-1',
      contact_id: 'contact-1',
      body: 'Ana: pide que lo llamen',
    })
  })

  it('does not alert twice within a day', async () => {
    const f = fakeDb((op) =>
      op.table === 'ai_agent_actions' && op.kind === 'select' ? [{ id: 'a1' }] : [],
    )
    const result = await createAgentExecutor(ctx(f.db))('pasar_a_humano', {
      motivo: 'insiste',
    })
    expect(result).toBe(TOOL_RESULT.teamAlreadyNotified)
    expect(f.of('notifications', 'insert')).toHaveLength(0)
    // Still logged — the Activity tab shows every ask.
    expect(f.of('ai_agent_actions', 'insert')).toHaveLength(1)
  })

  it('leaves what a customer asked for on the service board, once', async () => {
    const run = async (open: Rows, customer = true) => {
      const f = fakeDb((op) =>
        op.kind !== 'select' ? []
        : op.table === 'customer_care' && customer ? [{ contact_id: 'contact-1' }]
        : op.table === 'care_items' ? open
        : [])
      await createAgentExecutor(ctx(f.db))('pasar_a_humano', { motivo: 'Reclamo: llegó vencido' })
      return f.of('care_items', 'insert').map((o) => o.payload)
    }
    expect(await run([])).toMatchObject([{ kind: 'claim', source: 'agent', contact_id: 'contact-1', account_id: 'acct-1' }])
    expect(await run([{ id: 'i1' }])).toEqual([])
    expect(await run([], false)).toEqual([])
  })

  it('checks for an earlier alert before logging this one', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db))('pasar_a_humano', { motivo: 'x' })
    const actionOps = f.ops.filter((o) => o.table === 'ai_agent_actions')
    expect(actionOps.map((o) => o.kind)).toEqual(['select', 'insert'])
  })

  it('alerts only the configured teammate when there is one', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db, { handoffAgentId: 'maria-1' }))(
      'pasar_a_humano',
      { motivo: 'reclamo' },
    )
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows.map((r) => r.user_id)).toEqual(['maria-1'])
    expect(f.of('profiles', 'select')).toHaveLength(0)
  })

  // An owner with several accounts has a profile row only in the one
  // they have open, so the profiles lookup alone would skip them.
  it('alerts the account owner even while they work in another account', async () => {
    const base = withPipeline(null)
    const f = fakeDb((op) => {
      if (op.kind === 'select' && op.table === 'profiles') return [{ user_id: 'admin-1' }]
      if (op.kind === 'select' && op.table === 'accounts') {
        return [{ default_currency: 'CLP', owner_user_id: 'owner-1' }]
      }
      return base(op)
    })
    await createAgentExecutor(ctx(f.db))('pasar_a_humano', { motivo: 'pide precio' })
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows.map((r) => r.user_id)).toEqual(['admin-1', 'owner-1'])
    expect(rows.every((r) => r.account_id === 'acct-1')).toBe(true)
  })

  it('does not alert the owner twice when they are in this account', async () => {
    const base = withPipeline(null)
    const f = fakeDb((op) =>
      op.kind === 'select' && op.table === 'accounts'
        ? [{ default_currency: 'CLP', owner_user_id: 'owner-1' }]
        : base(op),
    )
    await createAgentExecutor(ctx(f.db))('pasar_a_humano', { motivo: 'pide precio' })
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows.map((r) => r.user_id)).toEqual(['owner-1', 'admin-1'])
  })
})

describe('the alert to a phone', () => {
  beforeEach(() => alerts.sendTeamAlert.mockClear())

  it('stays off when the account set no number', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db))('pasar_a_humano', { motivo: 'pide que lo llamen' })
    await createAgentExecutor(ctx(f.db, { alertPhone: null }))('solicitar_demo', {
      preferencia_horario: 'martes',
    })
    expect(f.of('notifications', 'insert').length).toBeGreaterThan(0)
    expect(alerts.sendTeamAlert).not.toHaveBeenCalled()
  })

  it('goes out with the same title and text as the in-app alert', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db, { alertPhone: '56987654321' }))('pasar_a_humano', {
      motivo: 'pide que lo llamen',
    })
    const inApp = (f.of('notifications', 'insert')[0].payload as Record<string, unknown>[])[0]
    expect(alerts.sendTeamAlert).toHaveBeenCalledTimes(1)
    expect(alerts.sendTeamAlert.mock.calls[0][0]).toMatchObject({
      accountId: 'acct-1',
      conversationId: 'conv-1',
      alertPhone: '56987654321',
      kind: 'ai_agent_handoff',
      title: inApp.title,
      // …plus the prospect's number: nobody has the CRM open on a phone.
      detail: 'Ana: pide que lo llamen · +56911112222',
    })
    // The in-app alert stays as it was.
    expect(inApp.body).toBe('Ana: pide que lo llamen')
  })

  it('does not repeat the number when the contact has no name', async () => {
    expect(withContactPhone('56911112222: llamar', { name: null, phone: '56911112222', company: null })).toBe(
      '56911112222: llamar',
    )
    expect(withContactPhone('Ana: llamar', { name: 'Ana', phone: null, company: null })).toBe('Ana: llamar')
    expect(withContactPhone('Ana: llamar', null)).toBe('Ana: llamar')
    expect(withContactPhone('Ana: llamar', { name: 'Ana', phone: '+56 9 1111 2222', company: null })).toBe(
      'Ana: llamar · +56911112222',
    )
  })

  it('follows the in-app rule: no second alert within a day', async () => {
    const f = fakeDb((op) =>
      op.table === 'ai_agent_actions' && op.kind === 'select' ? [{ id: 'a1' }] : [],
    )
    await createAgentExecutor(ctx(f.db, { alertPhone: '56987654321' }))('pasar_a_humano', {
      motivo: 'insiste',
    })
    expect(alerts.sendTeamAlert).not.toHaveBeenCalled()
  })

  it('goes out for a demo request and for a hot prospect, not for a lukewarm one', async () => {
    const f = fakeDb(withPipeline(null))
    const run = createAgentExecutor(ctx(f.db, { alertPhone: '56987654321' }))
    await run('solicitar_demo', { preferencia_horario: 'martes en la mañana' })
    expect(alerts.sendTeamAlert.mock.calls.map((c) => c[0].kind)).toEqual([
      'ai_agent_demo',
    ])

    alerts.sendTeamAlert.mockClear()
    await createAgentExecutor(ctx(fakeDb(withPipeline(null)).db, { alertPhone: '56987654321' }))(
      'calificar',
      HOT,
    )
    expect(alerts.sendTeamAlert.mock.calls.map((c) => c[0].kind)).toEqual([
      'ai_agent_hot_lead',
    ])

    alerts.sendTeamAlert.mockClear()
    await createAgentExecutor(ctx(fakeDb(withPipeline(null)).db, { alertPhone: '56987654321' }))(
      'calificar',
      { vende_a_empresas: true, problema_claro: true },
    )
    expect(alerts.sendTeamAlert).not.toHaveBeenCalled()
  })

  it('still reaches the phone when nobody can be alerted inside the app', async () => {
    const f = fakeDb(() => [])
    await createAgentExecutor(ctx(f.db, { alertPhone: '56987654321' }))('pasar_a_humano', {
      motivo: 'reclamo',
    })
    expect(f.of('notifications', 'insert')).toHaveLength(0)
    expect(alerts.sendTeamAlert).toHaveBeenCalledTimes(1)
  })

  it('never goes out from the Playground simulation', async () => {
    const log: AgentAction[] = []
    const sim = createSimExecutor(log)
    await sim('pasar_a_humano', { motivo: 'x' })
    await sim('solicitar_demo', { preferencia_horario: 'martes' })
    await sim('calificar', HOT)
    expect(log).toHaveLength(3)
    expect(alerts.sendTeamAlert).not.toHaveBeenCalled()
  })
})

describe('a demo chat', () => {
  beforeEach(() => alerts.sendTeamAlert.mockClear())
  const demo = (db: SupabaseClient, over: Partial<AgentExecContext> = {}) =>
    ctx(db, { demoChat: true, ...over })

  it('is answered and logged, but nothing is filed in the pipeline', async () => {
    const f = fakeDb(withPipeline(null))
    const run = createAgentExecutor(demo(f.db))
    expect(await run('calificar', HOT)).toBe(TOOL_RESULT.qualifiedHot)
    expect(await run('solicitar_demo', { preferencia_horario: 'martes' })).toBe(
      TOOL_RESULT.demoRequested,
    )
    expect(f.of('ai_agent_actions', 'insert')).toHaveLength(2)
    expect(f.of('deals', 'insert')).toHaveLength(0)
    expect(f.of('deals', 'update')).toHaveLength(0)
    expect(f.of('pipelines', 'insert')).toHaveLength(0)
    expect(f.of('pipeline_stages', 'insert')).toHaveLength(0)
  })

  it('does not move a deal that is still there', async () => {
    const f = fakeDb(withPipeline({ id: 'deal-1', stage_id: 's-new', title: 'Ana', notes: null }))
    await createAgentExecutor(demo(f.db))('calificar', HOT)
    expect(f.of('deals', 'update')).toHaveLength(0)
  })

  it('still alerts the team, saying it is a demo, so a test is not taken for a prospect', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(demo(f.db, { alertPhone: '56987654321' }))('solicitar_demo', {
      preferencia_horario: 'martes',
    })
    const row = (f.of('notifications', 'insert')[0].payload as Record<string, unknown>[])[0]
    expect(String(row.title)).toMatch(/ · (test demo|demo de prueba)$/)
    expect(String(alerts.sendTeamAlert.mock.calls[0][0].title)).toBe(row.title)
  })

  it('a normal chat is filed and alerted exactly as before', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db))('solicitar_demo', { preferencia_horario: 'martes' })
    expect(f.of('deals', 'insert')).toHaveLength(1)
    const row = (f.of('notifications', 'insert')[0].payload as Record<string, unknown>[])[0]
    expect(String(row.title)).not.toMatch(/demo de prueba|test demo/)
  })
})

describe('calificar', () => {
  it('opens a deal for a hot prospect and tells the team: a score is not a booked meeting', async () => {
    const f = fakeDb(withPipeline(null))
    const result = await createAgentExecutor(ctx(f.db))('calificar', HOT)
    expect(result).toBe(TOOL_RESULT.qualifiedHot)

    expect(f.of('deals', 'insert')[0].payload).toMatchObject({
      account_id: 'acct-1',
      user_id: 'owner-1',
      pipeline_id: 'pipe-1',
      stage_id: 's-warm',
      contact_id: 'contact-1',
      conversation_id: 'conv-1',
      title: 'Ferretería Sur',
      currency: 'CLP',
      status: 'open',
      notes: '🤖 Score 100/100. Distribuidora, 300 pedidos al mes',
    })
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows[0].type).toBe('ai_agent_hot_lead')
  })

  it('files a lukewarm prospect without alerting anyone', async () => {
    const f = fakeDb(withPipeline(null))
    const result = await createAgentExecutor(ctx(f.db))('calificar', {
      vende_a_empresas: true,
      problema_claro: true,
      resumen: 'Almacén',
    })
    expect(result).toBe(TOOL_RESULT.qualified)
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: 's-warm' })
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })

  it('moves an existing deal forward', async () => {
    const f = fakeDb(
      withPipeline({ id: 'deal-1', stage_id: 's-new', title: 'Ana', notes: null }),
    )
    await createAgentExecutor(ctx(f.db))('calificar', HOT)
    expect(f.of('deals', 'insert')).toHaveLength(0)
    const patch = f.of('deals', 'update')[0].payload as Record<string, unknown>
    expect(patch.stage_id).toBe('s-warm')
    // The placeholder title (the contact's name) becomes the company.
    expect(patch.title).toBe('Ferretería Sur')
  })

  it('tells the team the first time somebody scores this well, moved or not', async () => {
    const told = async (stage_id: string, notes: string | null) => {
      const f = fakeDb(withPipeline({ id: 'deal-1', stage_id, title: 'Ana', notes }))
      await createAgentExecutor(ctx(f.db))('calificar', HOT)
      return f.of('notifications', 'insert').length
    }
    expect(await told('s-warm', '🤖 Score 45/100. Shop')).toBe(1)
    expect(await told('s-warm', '🤖 Score 85/100. Shop')).toBe(0)
    // Booked already: the team knows them.
    expect(await told('s-demo', null)).toBe(0)
  })

  it('notes why they don’t buy, and leaves closing the deal to a person', async () => {
    const f = fakeDb(withPipeline({ id: 'deal-1', stage_id: 's-warm', title: 'Ana', notes: null }))
    const exec = createAgentExecutor(ctx(f.db))
    await exec('calificar', { resumen: 'Le sale más barato con otro', motivo_no_compra: ' precio. ' })
    await exec('calificar', { resumen: 'Pregunta por el despacho' })
    const [noted, later] = f.of('deals', 'update').map((o) => o.payload as Record<string, unknown>)
    expect(noted.lost_reason).toBe('Precio')
    expect(noted).not.toHaveProperty('status')
    // Saying nothing new about it never erases it.
    expect(later).not.toHaveProperty('lost_reason')
  })

  it('never moves a deal backwards', async () => {
    const f = fakeDb(
      withPipeline({
        id: 'deal-1',
        stage_id: 's-demo',
        title: 'Ferretería Sur',
        notes: null,
      }),
    )
    await createAgentExecutor(ctx(f.db))('calificar', {
      vende_a_empresas: true,
      resumen: 'Ya no está tan seguro',
    })
    const patch = f.of('deals', 'update')[0].payload as Record<string, unknown>
    expect(patch).not.toHaveProperty('stage_id')
    expect(patch.notes).toContain('Score 25/100')
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })

  it('follows the stages setup tied to it, whatever they are called', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
    // The team's own stage means what the agent's top one would elsewhere.
    const phases = ['talking', 'qualified', 'qualified', 'booked']
    const profile = {
      stepLabel: 'cotización', nextStep: 'Cotizar', sellsTo: 'personas' as const,
      signals: [1, 2, 3].map((n) => ({ key: `senal_${n}`, label: `S${n}`, points: [40, 30, 30][n - 1] })),
      stageIds: { nuevo: id(1), tibio: id(2), demo: id(3) },
    }
    const file = async (deal: Record<string, unknown> | null) => {
      const rows = withPipeline(deal)
      const f = fakeDb((op) => op.table === 'pipeline_stages' && op.kind === 'select'
        ? phases.map((phase, i) => ({ id: id(i + 1), phase, position: i })) : rows(op))
      await createAgentExecutor({ ...ctx(f.db), profile })('calificar', { senal_1: true, senal_2: true, senal_3: true, resumen: 'x' })
      return f
    }
    expect((await file(null)).of('deals', 'insert')[0].payload).toMatchObject({ stage_id: id(3) })
    const deal = { id: 'deal-1', title: 'Ana', notes: null }
    expect((await file({ ...deal, stage_id: id(1) })).of('deals', 'update')[0].payload).toMatchObject({ stage_id: id(3) })
    expect((await file({ ...deal, stage_id: id(4) })).of('deals', 'update')[0].payload).not.toHaveProperty('stage_id')
  })

  it('takes whoever was only on a list from there', async () => {
    const rows = withPipeline({ id: 'deal-1', stage_id: 's-list', title: 'Ana', notes: null })
    const f = fakeDb((op) => op.table === 'pipeline_stages' && op.kind === 'select'
      ? [{ id: 's-list', position: 0, phase: 'listed' }, ...STAGES.map((s) => ({ ...s, position: s.position + 1 }))] : rows(op))
    await createAgentExecutor(ctx(f.db))('calificar', HOT)
    expect(f.of('deals', 'update')[0].payload).toMatchObject({ stage_id: 's-warm' })
  })

  it('never says there is a price on a score, whatever the third stage is called', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
    const profile = { ...CLINIC, stageIds: { nuevo: id(1), tibio: id(2), demo: id(3) } }
    const f = fakeDb((op) => op.table === 'pipeline_stages' && op.kind === 'select'
      ? ['talking', 'qualified', 'quoted'].map((phase, position) => ({ id: id(position + 1), phase, position })) : withPipeline(null)(op))
    await createAgentExecutor(ctx(f.db, { profile }))('calificar', { senal_1: true, senal_2: true, senal_3: true, resumen: 'x' })
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: id(2) })
    expect(f.of('notifications', 'insert')).toHaveLength(1)
  })

  it('leaves a deal alone in a stage a person put it in', async () => {
    const f = fakeDb(
      withPipeline({
        id: 'deal-1',
        stage_id: 's-customer',
        title: 'Contrato 2027',
        notes: null,
      }),
    )
    await createAgentExecutor(ctx(f.db))('calificar', HOT)
    const patch = f.of('deals', 'update')[0].payload as Record<string, unknown>
    expect(patch).not.toHaveProperty('stage_id')
    // A title someone typed is theirs.
    expect(patch).not.toHaveProperty('title')
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })
})

describe('a deal parked for reactivation', () => {
  const parked = (stage: string) =>
    withPipeline({ id: 'deal-1', stage_id: stage, title: 'Ana', notes: 'Habló con Mario en octubre' })

  it('comes back into the funnel when the prospect qualifies', async () => {
    const f = fakeDb(parked('s-reactivate'))
    await createAgentExecutor(ctx(f.db))('calificar', {
      vende_a_empresas: true,
      problema_claro: true,
      resumen: 'Volvió a preguntar',
    })
    const patch = f.of('deals', 'update')[0].payload as Record<string, unknown>
    expect(patch.stage_id).toBe('s-warm')
    // What a person wrote about them stays.
    expect(patch.notes).toContain('Habló con Mario en octubre')
  })

  it('comes back with the alert on a hot score, and straight to Demo with a day and an hour', async () => {
    const hot = fakeDb(parked('s-cold'))
    await createAgentExecutor(ctx(hot.db))('calificar', HOT)
    expect((hot.of('deals', 'update')[0].payload as Record<string, unknown>).stage_id).toBe('s-warm')
    expect(
      (hot.of('notifications', 'insert')[0].payload as Record<string, unknown>[])[0].type,
    ).toBe('ai_agent_hot_lead')

    const demo = fakeDb(parked('s-reactivate'))
    await createAgentExecutor(ctx(demo.db))('solicitar_demo', { cuando: 'martes a las 10' })
    expect((demo.of('deals', 'update')[0].payload as Record<string, unknown>).stage_id).toBe('s-demo')
  })

  it('stays parked while the score still says "new"', async () => {
    const f = fakeDb(parked('s-reactivate'))
    await createAgentExecutor(ctx(f.db))('calificar', {
      vende_a_empresas: true,
      resumen: 'Solo saludó',
    })
    const patch = f.of('deals', 'update')[0].payload as Record<string, unknown>
    expect(patch).not.toHaveProperty('stage_id')
  })
})

describe('solicitar_demo', () => {
  const ask = async (cuando: string, stages: Rows = STAGES, over: Partial<AgentExecContext> = {}, stage_id = 's-warm') => {
    const rows = withPipeline({ id: 'deal-1', stage_id, title: 'Ana', notes: 'x' })
    const f = fakeDb((op) => (op.table === 'pipeline_stages' && op.kind === 'select' ? stages : rows(op)))
    const result = await createAgentExecutor(ctx(f.db, over))('solicitar_demo', { cuando })
    return { f, result, patch: f.of('deals', 'update')[0].payload as Record<string, unknown> }
  }

  it('moves the deal to Demo only once there is a day and an hour', async () => {
    expect((await ask('jueves a las 16:00')).patch.stage_id).toBe('s-demo')
    expect((await ask('por definir')).patch).not.toHaveProperty('stage_id')
  })

  it('takes whoever asked for a visit where visits are asked for, until a person confirms it', async () => {
    const stages = ['talking', 'qualified', 'qualified', 'booked'].map((phase, position) => ({ id: `v-${position}`, phase, position }))
    expect((await ask('jueves', stages, {}, 'v-1')).patch.stage_id).toBe('v-2')
    expect((await ask('jueves a las 16:00', stages, { teamConfirms: true }, 'v-1')).patch.stage_id).toBe('v-2')
    expect((await ask('jueves a las 16:00', stages, {}, 'v-1')).patch.stage_id).toBe('v-3')
    // To insist doesn't take anybody back from the visit they have.
    expect((await ask('viernes', stages, {}, 'v-3')).patch).not.toHaveProperty('stage_id')
  })

  it('keeps why they fit, and says what the meeting is for', async () => {
    const f = fakeDb(withPipeline({ id: 'deal-1', stage_id: 's-warm', title: 'Ana', notes: '🤖 Score 85/100. 300 orders a month' }))
    await createAgentExecutor(ctx(f.db))('solicitar_demo', { cuando: 'jueves 10:00', resumen: 'Con sus productos' })
    expect(f.of('deals', 'update')[0].payload).toMatchObject({
      notes: '🤖 Score 85/100. 300 orders a month\n🤖 Next step: Confirm demo: jueves 10:00 · Con sus productos',
    })
  })

  it('notes the day and alerts the team, with or without the hour', async () => {
    const { f, result, patch } = await ask('jueves en la tarde')
    expect(result).toBe(TOOL_RESULT.demoRequested)
    expect(patch).not.toHaveProperty('stage_id')
    expect(patch.notes).toBe('🤖 Next step: Confirm demo: jueves en la tarde\nx')
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows[0]).toMatchObject({
      type: 'ai_agent_demo',
      body: 'Ana: jueves en la tarde',
    })
  })

  it('creates the sales pipeline, with its stages, the first time', async () => {
    const f = fakeDb((op) => {
      if (op.table === 'pipelines' && op.kind === 'insert') return [{ id: 'pipe-new' }]
      if (op.table === 'pipeline_stages' && op.kind === 'select') {
        return [
          { id: 'n1', name: 'New', position: 0, phase: 'talking' },
          { id: 'n2', name: 'Warm', position: 1, phase: 'qualified' },
          { id: 'n3', name: 'Demo', position: 2, phase: 'booked' },
        ]
      }
      if (op.table === 'contacts') return [CONTACT]
      return []
    })
    await createAgentExecutor(ctx(f.db))('solicitar_demo', { cuando: 'lunes' })

    expect(f.of('pipelines', 'insert')[0].payload).toEqual({
      user_id: 'owner-1',
      account_id: 'acct-1',
      name: 'WhatsApp sales',
    })
    const stages = f.of('pipeline_stages', 'insert')[0].payload as Record<string, unknown>[]
    expect(stages.map((s) => s.name)).toEqual([
      'New',
      'To reactivate',
      'Warm',
      'Demo',
      'Quoted',
      'Customer',
      'Cold',
      'Discarded',
    ])
    expect(stages.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    // It says what each one means: the names are only for people.
    expect(stages.map((s) => s.phase)).toEqual(['talking', 'paused', 'qualified', 'booked', 'quoted', 'bought', 'paused', 'lost'])
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({
      pipeline_id: 'pipe-new',
      stage_id: 'n2',
    })
  })
})

describe('marcar_sin_respuesta', () => {
  it('records the question and alerts the team', async () => {
    const f = fakeDb((op) => (op.table === 'profiles' ? [{ user_id: 'owner-1' }] : []))
    const result = await createAgentExecutor(ctx(f.db))('marcar_sin_respuesta', {
      pregunta: '¿Integran con Defontana?',
    })
    expect(result).toBe(TOOL_RESULT.unanswered)
    expect(f.ops[0]).toMatchObject({
      table: 'ai_agent_actions',
      kind: 'insert',
    })
    const alert = f.of('notifications', 'insert')[0].payload as { body: string }[]
    expect(alert[0].body).toContain('¿Integran con Defontana?')
  })
})

describe('registrar_baja', () => {
  it('turns the bot off on the thread and tags the contact', async () => {
    const f = fakeDb((op) =>
      op.table === 'tags' && op.kind === 'insert' ? [{ id: 'tag-1' }] : [],
    )
    const result = await createAgentExecutor(ctx(f.db))('registrar_baja', {})
    expect(result).toBe(TOOL_RESULT.optedOut)
    expect(f.of('conversations', 'update')[0].payload).toMatchObject({
      ai_autoreply_disabled: true,
    })
    expect(f.of('tags', 'insert')[0].payload).toMatchObject({
      account_id: 'acct-1',
      user_id: 'owner-1',
      name: 'Do not contact',
    })
    expect(f.of('contact_tags', 'upsert')[0].payload).toEqual({
      contact_id: 'contact-1',
      tag_id: 'tag-1',
    })
  })

  it('reuses the tag when the account already has it', async () => {
    const f = fakeDb((op) =>
      // As somebody here wrote it by hand.
      op.table === 'tags' && op.kind === 'select' ? [{ id: 'tag-1', name: 'Lead' }, { id: 'tag-9', name: 'no contactar' }] : [],
    )
    await createAgentExecutor(ctx(f.db))('registrar_baja', {})
    expect(f.of('tags', 'insert')).toHaveLength(0)
    expect(f.of('contact_tags', 'upsert')[0].payload).toMatchObject({ tag_id: 'tag-9' })
  })

  it('takes them out of the pipeline, saying why, and leaves what they bought', async () => {
    const f = fakeDb((op) => op.table === 'deals' && op.kind === 'select'
      ? (['qualified', null, 'bought', 'returning'] as const).map((phase, i) => ({ id: `deal-${i}`, stage: { phase } })) : [])
    await optOut(ctx(f.db))
    expect(f.of('deals', 'update')).toHaveLength(1)
    expect(f.of('deals', 'update')[0]).toMatchObject({
      payload: { status: 'lost', lost_reason: 'Asked not to be contacted' },
      filters: { id: ['deal-0', 'deal-1'] },
    })
  })
})

describe('fileNewcomer', () => {
  it('has whoever writes in the pipeline from their first message', async () => {
    const f = fakeDb(withPipeline(null))
    await fileNewcomer(ctx(f.db))
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: 's-new', title: 'Ana', conversation_id: 'conv-1', notes: null })
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })

  it('files nobody it has already, no customer and no demo', async () => {
    const known = fakeDb(withPipeline({ id: 'deal-1', stage_id: 's-cold', title: 'Ana', notes: null }))
    const customer = fakeDb((op) => (op.table === 'customer_care' ? [{ contact_id: 'contact-1' }] : withPipeline(null)(op)))
    const test = fakeDb(withPipeline(null))
    await Promise.all([fileNewcomer(ctx(known.db)), fileNewcomer(ctx(customer.db)), fileNewcomer(ctx(test.db, { demoChat: true }))])
    for (const f of [known, customer, test]) expect(f.ops.filter((o) => o.kind !== 'select')).toEqual([])
  })

  it('opens nothing for a "thanks anyway" after a sale was lost, and does when they need something', async () => {
    const lost = (op: Op): Rows => (op.table === 'deals' && op.kind === 'select' && op.filters.status ? [] : withPipeline({ id: 'deal-1', stage_id: 's-warm' })(op))
    const thanks = fakeDb(lost)
    await fileNewcomer(ctx(thanks.db))
    expect(thanks.of('deals', 'insert')).toEqual([])
    const back = fakeDb(lost)
    await createAgentExecutor(ctx(back.db))('solicitar_demo', { cuando: 'jueves a las 10:00' })
    expect(back.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: 's-demo' })
  })
})

describe('fileCall', () => {
  const call = async (left: CallLeft, deal: Record<string, unknown> | null = null, over: Partial<AgentExecContext> = {}) => {
    const f = fakeDb(withPipeline(deal))
    await fileCall({ ...ctx(f.db, over), conversationId: null }, left)
    const [write] = [...f.of('deals', 'insert'), ...f.of('deals', 'update')].map((o) => o.payload as Record<string, unknown>)
    return { write, alerts: f.of('notifications', 'insert').flatMap((o) => o.payload as Record<string, unknown>[]) }
  }

  it.each<[string, CallLeft, string]>([
    ['only spoke', { summary: 'Asked to call later' }, 's-new'],
    ['is not interested', { interest: 'low', pain: 'Prices' }, 's-new'],
    ['said what they need', { pain: 'Runs out of stock' }, 's-warm'],
    ['is interested', { interest: 'medium' }, 's-warm'],
    ['will meet, some day', { interest: 'high', agreement: 'Reunión la próxima semana' }, 's-warm'],
    ['has a day and an hour', { agreement: 'Reunión el jueves a las 10:00' }, 's-demo'],
    ['is owed something at an hour', { interest: 'medium', next_step: 'Mandar la ficha el lunes a las 9' }, 's-warm'],
  ])('leaves who %s where a chat would', async (_, left, stage) => {
    const { write } = await call(left)
    expect(write).toMatchObject({ stage_id: stage, conversation_id: null })
  })

  it('says what they said, and what comes next', async () => {
    const { write, alerts: told } = await call(
      { interest: 'high', pain: 'Se queda sin stock', summary: 'Larga', next_step: 'Visita el martes a las 11:00' },
      { id: 'deal-1', stage_id: 's-warm', title: 'Ana', notes: '🤖 Score 45/100. Shop\nPaga a 60 días' },
    )
    expect(write).toEqual({
      stage_id: 's-demo',
      notes: '🤖 Score 45/100. Shop\n🤖 Call: Se queda sin stock\n🤖 Next step: Visita el martes a las 11:00\nPaga a 60 días',
    })
    expect(told[0]).toMatchObject({ type: 'ai_agent_demo', title: 'Demo requested', body: 'Ana: Visita el martes a las 11:00', conversation_id: null })
  })

  it('keeps what else was promised next to the meeting', async () => {
    const { write } = await call({ pain: 'Cotiza a mano', agreement: 'Reunión el martes a las 11:30', next_step: 'Llevar su lista de precios' })
    expect(write.notes).toBe('🤖 Call: Cotiza a mano\n🤖 Next step: Reunión el martes a las 11:30 · Llevar su lista de precios')
  })

  it('tells the team of somebody very interested, and of nobody else', async () => {
    expect((await call({ interest: 'high', pain: 'Se queda sin stock' })).alerts[0]).toMatchObject({ type: 'ai_agent_hot_lead', body: 'Ana: Se queda sin stock' })
    expect((await call({ interest: 'medium', pain: 'Se queda sin stock' })).alerts).toEqual([])
  })

  it('goes to the pipeline their deal is in when the agent has none of its own', async () => {
    const asked = async (pipelineId: string | null) => {
      const f = fakeDb(withPipeline({ id: 'deal-1', pipeline_id: 'pipe-9', stage_id: 's-warm', title: 'Ana', notes: null }))
      await fileCall({ ...ctx(f.db, { pipelineId }), conversationId: null }, { pain: 'Se queda sin stock' })
      return f.of('pipelines', 'select').map((o) => o.filters.id)
    }
    expect(await asked(null)).toEqual(['pipe-9'])
    expect(await asked('pipe-1')).toEqual(['pipe-1'])
  })

  it('never takes a customer back, nor files again whoever only spoke', async () => {
    const customer = { id: 'deal-1', stage_id: 's-customer', title: 'Contrato', notes: null }
    expect((await call({ interest: 'high', pain: 'Quiere más' }, customer)).write).toEqual({ notes: '🤖 Call: Quiere más' })
    expect((await call({ interest: 'high', pain: 'Quiere más' }, customer)).alerts).toEqual([])
    expect((await call({ summary: 'Hi' }, null, { demoChat: true })).write).toBeUndefined()
  })
})

describe('flagUnanswered / clearUnansweredFlag', () => {
  it('leaves a note and alerts the team once', async () => {
    const f = fakeDb(withPipeline(null))
    await flagUnanswered(ctx(f.db))
    expect(f.of('conversations', 'update')).toHaveLength(1)
    expect(f.of('notifications', 'insert')).toHaveLength(1)
  })

  it('does not alert again while the note is still there', async () => {
    const f = fakeDb((op) =>
      op.table === 'conversations' && op.kind === 'select'
        ? [{ ai_handoff_summary: '⚠️ The agent could not reply. Answer this chat by hand.' }]
        : [],
    )
    await flagUnanswered(ctx(f.db))
    expect(f.of('conversations', 'update')).toHaveLength(0)
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })

  it('clears only its own note', async () => {
    const f = fakeDb()
    await clearUnansweredFlag(ctx(f.db))
    const op = f.of('conversations', 'update')[0]
    expect(op.payload).toEqual({ ai_handoff_summary: null })
    expect(op.filters.ai_handoff_summary).toEqual([
      '⚠️ The agent could not reply. Answer this chat by hand.',
      '⚠️ 24-hour window closed: use a template. The agent did not reply.',
    ])
  })

  it('says when the 24-hour window is closed', async () => {
    const f = fakeDb(withPipeline(null))
    await flagUnanswered(ctx(f.db), 'window_closed')
    expect(f.of('conversations', 'update')[0].payload).toEqual({
      ai_handoff_summary: '⚠️ 24-hour window closed: use a template. The agent did not reply.',
    })
    expect(f.of('notifications', 'insert')[0].payload).toContainEqual(
      expect.objectContaining({ title: '24-hour window closed: use a template' }),
    )
  })
})

describe('createSimExecutor', () => {
  it('answers like the real one and records what would have happened', async () => {
    const log: AgentAction[] = []
    const exec = createSimExecutor(log)
    expect(await exec('guardar_lead', { nombre: 'Ana', empresa: 'Sur' })).toBe(
      TOOL_RESULT.leadSaved,
    )
    expect(await exec('calificar', HOT)).toBe(TOOL_RESULT.qualifiedHot)
    expect(await exec('pasar_a_humano', { motivo: 'llamada' })).toBe(
      TOOL_RESULT.teamNotified,
    )
    expect(await exec('pasar_a_humano', { motivo: 'otra vez' })).toBe(
      TOOL_RESULT.teamAlreadyNotified,
    )
    expect(log.map((a) => a.tool)).toEqual([
      'guardar_lead',
      'calificar',
      'pasar_a_humano',
      'pasar_a_humano',
    ])
    expect(log[0].detail).toBe('Ana, Sur')
  })

  it('treats an alert from an earlier turn as already sent', async () => {
    const log: AgentAction[] = [{ tool: 'pasar_a_humano', detail: 'antes' }]
    expect(await createSimExecutor(log)('pasar_a_humano', { motivo: 'x' })).toBe(
      TOOL_RESULT.teamAlreadyNotified,
    )
  })
})

// ------------------------------------------------------------
// An account with its own sales profile
// ------------------------------------------------------------

const CLINIC: AgentSalesProfile = {
  stepLabel: 'hora de evaluación',
  nextStep: 'Agendar una evaluación inicial',
  sellsTo: 'personas',
  signals: [
    { key: 'senal_1', label: 'Tiene dolor o una urgencia ahora', points: 35 },
    { key: 'senal_2', label: 'Vive o trabaja en Temuco', points: 25 },
    { key: 'senal_3', label: 'Puede venir esta semana', points: 25 },
    { key: 'senal_4', label: 'Decide el tratamiento', points: 15 },
  ],
}
const OWN = toolResultsFor(CLINIC)

describe('an account with its own sales profile', () => {
  it('scores on its own signals and opens the deal under the person’s name', async () => {
    const f = fakeDb(withPipeline(null))
    const result = await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('calificar', {
      senal_1: true,
      senal_2: true,
      senal_3: true,
      senal_4: false,
      nombre: 'Ana Rojas',
      resumen: 'Muela rota, quiere venir mañana',
    })
    expect(result).toBe(OWN.qualifiedHot)
    expect(result).not.toMatch(/demo/i)

    expect(f.of('ai_agent_actions', 'insert')[0].payload).toMatchObject({
      tool: 'calificar',
      detail: 'Puntaje 85/100. Muela rota, quiere venir mañana',
    })
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({
      stage_id: 's-warm',
      title: 'Ana Rojas',
      notes: '🤖 Score 85/100. Muela rota, quiere venir mañana',
    })
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows[0].type).toBe('ai_agent_hot_lead')
  })

  it('gives the built-in questions no weight at all', async () => {
    const f = fakeDb(withPipeline(null))
    const result = await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('calificar', HOT)
    expect(result).toBe(OWN.qualified)
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({
      stage_id: 's-new',
      notes: '🤖 Score 0/100. Distribuidora, 300 pedidos al mes',
    })
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })

  it('files a lukewarm prospect in the warm stage without alerting anyone', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('calificar', {
      senal_1: true,
      senal_4: true,
      resumen: 'Consulta por precios',
    })
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: 's-warm' })
    expect(f.of('notifications', 'insert')).toHaveLength(0)
  })

  it('calls the next step by the account’s own name, in the deal and in the alert', async () => {
    const f = fakeDb(
      withPipeline({ id: 'deal-1', stage_id: 's-warm', title: 'Ana', notes: null }),
    )
    const result = await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('solicitar_demo', {
      cuando: 'jueves 10:00',
    })
    expect(result).toBe(OWN.demoRequested)
    const patch = f.of('deals', 'update')[0].payload as Record<string, unknown>
    expect(patch.stage_id).toBe('s-demo')
    expect(patch.notes).toBe('🤖 Next step: Confirm hora de evaluación: jueves 10:00')
    const rows = f.of('notifications', 'insert')[0].payload as Record<string, unknown>[]
    expect(rows[0]).toMatchObject({
      type: 'ai_agent_demo',
      title: 'Request: hora de evaluación',
      body: 'Ana: jueves 10:00',
    })
  })

  it('names the top stage "Booked", not "Demo", when it creates the pipeline', async () => {
    const f = fakeDb((op) => {
      if (op.table === 'pipelines' && op.kind === 'insert') return [{ id: 'pipe-new' }]
      if (op.table === 'pipeline_stages' && op.kind === 'select') {
        return [
          { id: 'n1', name: 'New', position: 0, phase: 'talking' },
          { id: 'n2', name: 'Warm', position: 1, phase: 'qualified' },
          { id: 'n3', name: 'Booked', position: 2, phase: 'booked' },
        ]
      }
      if (op.table === 'contacts') return [CONTACT]
      return []
    })
    await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('solicitar_demo', {
      cuando: 'lunes a las 9',
    })
    const stages = f.of('pipeline_stages', 'insert')[0].payload as Record<string, unknown>[]
    expect(stages.map((s) => s.name)).toEqual([
      'New',
      'To reactivate',
      'Warm',
      'Booked',
      'Quoted',
      'Customer',
      'Cold',
      'Discarded',
    ])
    // …and finds that stage again to file the deal in it.
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: 'n3' })
  })

  it('still works on a pipeline whose top stage is called Demo', async () => {
    const f = fakeDb(withPipeline(null))
    await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('solicitar_demo', {
      cuando: 'lunes a las 9',
    })
    expect(f.of('deals', 'insert')[0].payload).toMatchObject({ stage_id: 's-demo' })
  })

  it('saves a person without a company', async () => {
    const f = fakeDb()
    const result = await createAgentExecutor(ctx(f.db, { profile: CLINIC }))('guardar_lead', {
      nombre: 'Ana Rojas',
      interes: 'Limpieza dental',
    })
    expect(result).toBe(OWN.leadSaved)
    expect(f.of('contacts', 'update')[0].payload).toEqual({ name: 'Ana Rojas' })
    expect(f.of('ai_agent_actions', 'insert')[0].payload).toMatchObject({ tool: 'guardar_lead' })
  })

  it('simulates with the same scoring and wording', async () => {
    const log: AgentAction[] = []
    const sim = createSimExecutor(log, CLINIC)
    expect(await sim('calificar', { senal_1: true, senal_2: true, senal_3: true, resumen: 'x' })).toBe(
      OWN.qualifiedHot,
    )
    expect(await sim('calificar', HOT)).toBe(OWN.qualified)
    expect(log.map((a) => a.detail)).toEqual([
      'Puntaje 85/100. x',
      'Puntaje 0/100. Distribuidora, 300 pedidos al mes',
    ])
  })
})

describe('an account without a profile', () => {
  it('behaves the same whether the context says null or says nothing', async () => {
    const a = fakeDb(withPipeline(null))
    const b = fakeDb(withPipeline(null))
    const ra = await createAgentExecutor(ctx(a.db))('calificar', HOT)
    const rb = await createAgentExecutor(ctx(b.db, { profile: null }))('calificar', HOT)
    expect(rb).toBe(ra)
    expect(rb).toBe(TOOL_RESULT.qualifiedHot)
    expect(b.ops.map((o) => [o.table, o.kind, o.payload])).toEqual(
      a.ops.map((o) => [o.table, o.kind, o.payload]),
    )
  })
})
