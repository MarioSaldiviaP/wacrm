import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'
import { agentToolsFor } from '@/lib/ai/agent/tools'
import type { AgentSalesProfile } from '@/lib/ai/agent/profile'
import { VISIT_RESULT } from '@/lib/ai/agent/visit-tools'
import { FRESH } from './plan'
import { loadVisitDesk } from './desk'

const NOW = Date.parse('2027-01-02T12:00:00-03:00')
const TOMORROW = '2027-01-03T14:00:00.000Z'
const YESTERDAY = '2027-01-01T14:00:00.000Z'
const profile: AgentSalesProfile = {
  stepLabel: 'visita', nextStep: 'Agendar una visita', sellsTo: 'personas',
  signals: [1, 2, 3].map((n) => ({ key: `senal_${n}`, label: `s${n}`, points: 33 })),
}
let tables: MemoryTables

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  tables = {
    accounts: [{ id: 'acc', name: 'Propiedades Ejemplo', owner_user_id: 'u1', visits_on: true, demo_world: null }],
    ai_configs: [{ account_id: 'acc', agent_timezone: 'America/Santiago', handoff_agent_id: 'u1' }],
    voice_configs: [], conversations: [{ id: 'chat-1', account_id: 'acc', contact_id: 'c1' }],
    contacts: [{ id: 'c1', name: 'Felipe', phone: '56900000001' }],
    care_items: [], notifications: [], deals: [],
  }
})
afterEach(() => vi.useRealTimers())

const desk = (over = {}) =>
  loadVisitDesk({ db: createMemoryDb(tables) as unknown as SupabaseClient, accountId: 'acc', contactId: 'c1', profile, ...over })
const booked = (over: Record<string, unknown> = {}) => {
  tables.care_items = [{
    ...FRESH, id: 'v1', account_id: 'acc', contact_id: 'c1', kind: 'visit', title: 'Depto. 1204', status: 'doing',
    starts_at: TOMORROW, seller: 'Tomás', seller_phone: null, confirmed_at: YESTERDAY, created_at: YESTERDAY, ...over,
  }]
}

describe('asking for a visit', () => {
  it('waits for a person to confirm it, with the exact hour when they said one', async () => {
    const d = (await desk())!
    expect(d.about).toBe('')
    await d.request({ cuando: 'el sábado en la mañana', que: 'Casa en Ñuñoa' })
    expect(tables.care_items).toHaveLength(1)
    expect(tables.care_items[0]).toMatchObject({ status: 'todo', source: 'agent', starts_at: null, title: 'Casa en Ñuñoa · el sábado en la mañana' })
    await d.request({ cuando: 'sábado 9 a las 11', fecha: '2027-01-09', hora: '11:00', que: 'Casa en Ñuñoa' })
    expect(tables.care_items).toHaveLength(1)
    expect(tables.care_items[0]).toMatchObject({ status: 'todo', starts_at: '2027-01-09T14:00:00.000Z', title: 'Casa en Ñuñoa' })
    expect((await desk())!.about).toContain('todavía no la confirma')
  })

  it('never touches one the team already confirmed', async () => {
    booked()
    await (await desk())!.request({ cuando: 'mejor el lunes', fecha: '2027-01-04', hora: '10:00' })
    expect(tables.care_items[0]).toMatchObject({ status: 'doing', starts_at: TOMORROW })
  })

  it('is asked for exactly only where the next step is a visit', () => {
    const fields = (p: AgentSalesProfile | null, visits: boolean) =>
      Object.keys(agentToolsFor(p, visits).find((x) => x.name === 'solicitar_demo')!.input_schema.properties as object)
    expect(fields(profile, true)).toContain('fecha')
    expect(fields(profile, false)).not.toContain('fecha')
    expect(fields({ ...profile, stepLabel: 'cotización', nextStep: 'Enviar cotización' }, true)).not.toContain('fecha')
    expect(fields(null, true)).not.toContain('fecha')
  })
})

describe('what they say about it', () => {
  it('says they are going, changes the hour and lets the team know', async () => {
    booked()
    const d = (await desk())!
    expect(d.about).toMatch(/Depto\. 1204.*a las 11:00, con Tomás\. Confirmada/)
    expect(await d.note({ que_paso: 'va' })).toBe(VISIT_RESULT.going)
    expect(tables.care_items[0].attending_at).toBeTruthy()
    expect(tables.notifications).toHaveLength(0)

    expect(await d.note({ que_paso: 'cambia', fecha: '2027-01-05', hora: '16:00' })).toBe(VISIT_RESULT.moved)
    expect(tables.care_items[0]).toMatchObject({ status: 'todo', starts_at: '2027-01-05T19:00:00.000Z', confirmed_at: null, attending_at: null })
    expect(tables.notifications).toHaveLength(1)
    expect(await d.note({ que_paso: 'va' })).toBe(VISIT_RESULT.unconfirmed)
  })

  it('writes down how it went and why, only once it happened', async () => {
    booked()
    expect(await (await desk())!.note({ que_paso: 'le_intereso' })).toBe(VISIT_RESULT.early)
    expect(tables.care_items[0].outcome).toBeNull()

    booked({ starts_at: YESTERDAY })
    const d = (await desk())!
    expect(d.about).toContain('Todavía no cuenta cómo le fue')
    expect(await d.note({ que_paso: 'no_le_intereso', motivo: 'Cocina chica', detalle: 'Le gustó el sector' })).toBe(VISIT_RESULT.noted)
    expect(tables.care_items[0]).toMatchObject({ status: 'done', outcome: 'declined', outcome_note: 'Cocina chica: Le gustó el sector', outcome_by: 'customer' })
    expect(await d.note({ que_paso: 'va' })).toBe(VISIT_RESULT.none)
  })

  it('cancels when they no longer want to go', async () => {
    booked()
    expect(await (await desk())!.note({ que_paso: 'no_le_intereso', motivo: 'Precio' })).toBe(VISIT_RESULT.cancelled)
    expect(tables.care_items[0]).toMatchObject({ status: 'done', outcome: 'cancelled', outcome_note: 'Precio' })
  })
})

it('does nothing where visits are off, nor in a test chat', async () => {
  expect(await desk({ demoChat: true })).toBeNull()
  tables.accounts[0].visits_on = false
  expect(await desk()).toBeNull()
})
