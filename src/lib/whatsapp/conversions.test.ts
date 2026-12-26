import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'
import { newsOf, type Phase } from '@/lib/pipeline-path'
import { tellMeta } from './conversions'

vi.mock('./encryption', () => ({ decrypt: (secret: string) => `open-${secret}` }))

const NOW = Date.parse('2026-12-14T15:00:00Z')
const minutes = (n: number) => new Date(NOW - n * 60_000).toISOString()

const deal = (phase: Phase | null, over = {}) => ({
  value: 120000, currency: 'CLP', status: 'open', stage: { phase }, contact: { account_id: 'a1', referral_source: { ctwa_clid: 'clic-1' } }, ...over,
})
const move = (id: string, from_phase: Phase | null, to_phase: Phase | null, over = {}) => ({
  id, account_id: 'a1', deal_id: 'd1', at: minutes(10), from_phase, to_phase, told: null, deal: deal(to_phase), ...over,
})

describe('what a move means to an ad', () => {
  it.each<[string, string[], Phase | null, Phase | null, Phase | null]>([
    ['qualifying', ['QualifiedLead'], 'talking', 'qualified', 'qualified'],
    ['qualifying and going on before anybody looked', ['QualifiedLead'], 'talking', 'qualified', 'quoted'],
    ['buying', ['Purchase'], 'quoted', 'bought', 'bought'],
    ['buying at once', ['QualifiedLead', 'Purchase'], null, 'bought', 'bought'],
    ['buying and coming back since', ['Purchase'], 'quoted', 'bought', 'returning'],
    ['going on once qualified', [], 'qualified', 'booked', 'booked'],
    ['being put back', [], 'talking', 'qualified', 'talking'],
    ['being lost at once', [], 'talking', 'qualified', 'lost'],
    ['a customer coming back', [], null, 'returning', 'returning'],
    ['writing', [], null, 'talking', 'talking'],
    ['a stage nobody said the meaning of', [], 'talking', null, null],
  ])('%s: %j', (_name, news, from_phase, to_phase, now) => {
    expect(newsOf({ from_phase, to_phase, now })).toEqual(news)
  })
})

describe('telling Meta', () => {
  const sent = vi.fn()
  let tables: MemoryTables
  const run = () => tellMeta(createMemoryDb(tables) as unknown as SupabaseClient, NOW)
  const add = (...rows: ReturnType<typeof move>[]) => tables.deal_moves.push(...rows)
  const refusal = (code: number | undefined, status: number) => new Response(JSON.stringify({ error: { message: 'no', code } }), { status })

  beforeEach(() => {
    sent.mockReset().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', sent)
    tables = {
      whatsapp_config: [
        { account_id: 'a1', waba_id: 'waba-1', access_token: 'key', status: 'connected', meta_dataset_id: 'data-1' },
        { account_id: 'a2', waba_id: 'waba-2', access_token: 'key', status: 'connected', meta_dataset_id: null },
      ],
      deal_moves: [],
    }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('says which click qualified and which bought, and nothing about who it was', async () => {
    add(move('m1', 'talking', 'qualified', { deal: deal('bought') }), move('m2', 'qualified', 'bought', { at: minutes(5) }))
    expect(await run()).toBe(2)
    const [url, request] = sent.mock.calls[0]
    expect(url).toMatch(/\/data-1\/events$/)
    expect(request.headers.Authorization).toBe('Bearer open-key')
    const same = { action_source: 'business_messaging', messaging_channel: 'whatsapp', user_data: { whatsapp_business_account_id: 'waba-1', ctwa_clid: 'clic-1' } }
    expect(sent.mock.calls.map((call) => JSON.parse(call[1].body))).toEqual([
      { data: [{ event_name: 'QualifiedLead', event_time: NOW / 1000 - 600, ...same }] },
      { data: [{ event_name: 'Purchase', event_time: NOW / 1000 - 300, ...same, custom_data: { value: 120000, currency: 'CLP' } }] },
    ])
    expect(tables.deal_moves.map((m) => m.told)).toEqual([['QualifiedLead'], ['Purchase']])
  })

  it('says each thing of a sale once', async () => {
    add(move('m1', 'talking', 'qualified'))
    await run()
    add(move('m2', 'qualified', 'talking', { deal: deal('qualified') }), move('m3', 'talking', 'qualified', { at: minutes(4) }))
    expect(await run()).toBe(0)
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it('leaves out who no ad brought, what just happened, what is too old and the accounts that did not ask', async () => {
    add(
      move('m1', 'talking', 'qualified', { deal: deal('qualified', { contact: { account_id: 'a1', referral_source: null } }) }),
      // Somebody of another account is not theirs to tell of.
      move('m0', 'talking', 'qualified', { deal_id: 'd0', deal: deal('qualified', { contact: { account_id: 'a2', referral_source: { ctwa_clid: 'clic-2' } } }) }),
      move('m2', 'talking', 'qualified', { deal_id: 'd2', at: minutes(1) }),
      move('m3', 'talking', 'qualified', { deal_id: 'd3', at: minutes(7 * 24 * 60) }),
      move('m4', 'talking', 'qualified', { deal_id: 'd4', account_id: 'a2' }),
    )
    expect(await run()).toBe(0)
    expect(sent).not.toHaveBeenCalled()
  })

  it('tries again what Meta turned down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sent.mockResolvedValueOnce(refusal(undefined, 403))
    add(move('m1', 'talking', 'qualified'), move('m2', 'talking', 'qualified', { deal_id: 'd2', at: minutes(5) }))
    expect(await run()).toBe(0)
    // No permission is not about one of them: it doesn't go on asking.
    expect(sent).toHaveBeenCalledTimes(1)
    expect(await run()).toBe(2)
    expect(tables.deal_moves.map((m) => m.told)).toEqual([['QualifiedLead'], ['QualifiedLead']])
  })

  it('tells the others when there is one it cannot take', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sent.mockResolvedValueOnce(refusal(100, 400))
    add(move('m1', 'talking', 'qualified'))
    expect(await run()).toBe(0)
    expect(tables.deal_moves[0].told).toBeNull()

    sent.mockResolvedValueOnce(refusal(100, 400))
    add(move('m2', 'talking', 'qualified', { deal_id: 'd2', at: minutes(5) }))
    expect(await run()).toBe(1)
    expect(tables.deal_moves.map((m) => m.told)).toEqual([[], ['QualifiedLead']])
  })

  it('waits a day for somebody to say how much a sale was', async () => {
    const unpriced = { deal: deal('bought', { value: 0 }) }
    add(
      move('m1', 'quoted', 'bought', unpriced),
      move('m2', 'quoted', 'bought', { ...unpriced, deal_id: 'd2', at: minutes(25 * 60) }),
      // No ad brought this one: there is nothing to wait for.
      move('m3', 'quoted', 'bought', { deal_id: 'd3', deal: deal('bought', { value: 0, contact: null }) }),
    )
    expect(await run()).toBe(1)
    expect(tables.deal_moves.map((m) => m.told)).toEqual([null, ['Purchase'], []])
    tables.deal_moves[0].deal = deal('bought')
    expect(await run()).toBe(1)
    expect(JSON.parse(sent.mock.calls[1][1].body).data[0].custom_data).toEqual({ value: 120000, currency: 'CLP' })
  })
})
