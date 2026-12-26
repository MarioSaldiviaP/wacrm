import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const engine = vi.hoisted(() => ({
  start: vi.fn<(event: { contactId: string }) => Promise<void>>(),
  over: vi.fn<() => Promise<string | null>>(),
}))
vi.mock('./engine', () => ({ runAutomationsForTrigger: engine.start, runOver: engine.over }))

import { createMemoryDb } from './memory-db.test-helper'
import { arrives, runStageMoves, type StageMove } from './stage-moves'

const NOW = Date.parse('2026-12-14T15:00:00Z')
const at = (position: number, pipeline_id = 'p1', phase: StageMove['to_phase'] = null) => ({ position, pipeline_id, phase })
const move = (over: Partial<StageMove> = {}): StageMove => ({
  id: 'm1',
  account_id: 'a1',
  deal_id: 'd1',
  at: '2026-12-14T14:50:00Z',
  from_phase: 'talking',
  to_phase: 'quoted',
  from: at(0),
  to: at(3),
  deal: { title: 'Pedido', contact_id: 'c1', status: 'open', stage: { name: 'Propuesta', phase: 'quoted' }, contact: null },
  ...over,
})
const now = (phase: StageMove['to_phase'], status = 'open') => ({ ...move().deal!, status, stage: { name: 'x', phase } })

describe('getting to a stage', () => {
  it.each<[string, boolean, Partial<StageMove>]>([
    ['going forward', true, {}],
    ['being loaded straight into it', true, { from_phase: null, from: null }],
    ['skipping stages', true, { to_phase: 'bought', to: at(5), deal: now('bought') }],
    ['being won, wherever its card is', true, { to_phase: 'bought', deal: now('quoted', 'won') }],
    ['coming back from a pause, though that stage is the last one', true, { from_phase: 'paused', from: at(8) }],
    ['being lost', true, { to_phase: 'lost', deal: now('quoted', 'lost') }],
    ['going to another pipeline, where it comes first', true, { to: at(0, 'p2') }],
    ['buying again', true, { from_phase: 'bought', from: at(3, 'p1', 'quoted'), to_phase: 'returning', to: at(6), deal: now('returning') }],
    ['going back a step', false, { from_phase: 'bought', from: at(5, 'p1', 'bought') }],
    ['a sale opened again in the column it was closed in', false, { from_phase: 'bought', from: at(3, 'p1', 'quoted') }],
    ['a sale opened again further on', false, { from_phase: 'bought', from: at(1, 'p1', 'qualified') }],
    ['going to another stage that means the same', false, { from_phase: 'quoted' }],
    ['a stage nobody said the meaning of', false, { to_phase: null }],
    ['having left before anybody looked', false, { deal: now('booked') }],
    ['a move from two days ago', false, { at: '2026-12-12T14:50:00Z' }],
    ['a deal with nobody behind it', false, { deal: { ...now('quoted'), contact_id: null } }],
    ['a deal that is gone', false, { deal: null }],
  ])('%s: %s', (_name, starts, over) => {
    expect(arrives(move(over), NOW)).toBe(starts)
  })
})

describe('starting what a stage sets off', () => {
  const run = (...moves: StageMove[]) => {
    const rows = moves.map((m): Record<string, unknown> => ({ ...m, acted_at: null }))
    const db = createMemoryDb({
      automations: [{ account_id: 'a1', trigger_type: 'stage_reached', is_active: true, trigger_config: { phase: 'quoted' } }],
      deal_moves: rows,
    }) as unknown as SupabaseClient
    return { go: () => runStageMoves(db, NOW), waiting: () => rows.filter((m) => !m.acted_at).map((m) => m.id) }
  }
  const other = (id: string, contact_id: string) => move({ id, deal_id: id, deal: { ...now('quoted'), contact_id } })

  beforeEach(() => {
    engine.start.mockReset().mockResolvedValue()
    engine.over.mockReset().mockResolvedValue(null)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('starts once for each person, however many of their deals got there', async () => {
    const { go, waiting } = run(move(), other('m2', 'c1'), other('m3', 'c2'), move({ id: 'm4', to_phase: 'booked', deal: now('booked') }))
    expect(await go()).toBe(2)
    expect(engine.start.mock.calls.map(([event]) => event.contactId)).toEqual(['c1', 'c2'])
    // Nothing else is to be started: the rest is only seen.
    expect(waiting()).toEqual([])
    expect(await go()).toBe(0)
  })

  it('starts nothing for whoever asked not to be written to', async () => {
    engine.over.mockResolvedValue('opted_out')
    const { go, waiting } = run(move())
    expect(await go()).toBe(0)
    expect(engine.start).not.toHaveBeenCalled()
    expect(waiting()).toEqual([])
  })

  it('leaves for the next run what it could not read and what it had no time for', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW)
    engine.over.mockRejectedValueOnce(new Error('unavailable'))
    engine.start.mockImplementationOnce(async () => void clock.mockReturnValue(NOW + 61_000))
    const { go, waiting } = run(move(), other('m2', 'c2'), other('m3', 'c3'))
    expect(await go()).toBe(1)
    expect(waiting()).toEqual(['m1', 'm3'])
    clock.mockRestore()
    expect(await go()).toBe(2)
    expect(waiting()).toEqual([])
  })
})
