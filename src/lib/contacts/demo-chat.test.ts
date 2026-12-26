import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import en from '../../../messages/en.json'
import es from '../../../messages/es.json'
import ko from '../../../messages/ko.json'
import pt from '../../../messages/pt.json'
import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper'
import {
  DEMO_TAG_COLOR,
  DEMO_TAG_NAMES,
  demoTagNameFor,
  ensureDemoTag,
  findDemoTagIds,
  findOffLimitsTagIds,
  hasDemoTag,
  hasOptedOut,
  isDemoContact,
  isDemoTagName,
  isOffLimitsTagName,
  OPT_OUT_TAG_NAMES,
} from './demo-chat'

const A = 'acct-1'

function tables(over: Partial<MemoryTables> = {}): MemoryTables {
  return {
    tags: [
      { id: 't-demo', account_id: A, name: 'Demo de prueba' },
      { id: 't-baja', account_id: A, name: 'No contactar' },
      // "Demo realizada" is a prospect who saw a demo — not a demo chat.
      { id: 't-done', account_id: A, name: 'Demo realizada' },
      { id: 't-other-demo', account_id: 'other', name: 'Demo de prueba' },
    ],
    contact_tags: [
      { id: 'ct1', contact_id: 'c-demo', tag_id: 't-demo' },
      { id: 'ct2', contact_id: 'c-real', tag_id: 't-done' },
      { id: 'ct3', contact_id: 'c-foreign', tag_id: 't-other-demo' },
    ],
    ...over,
  }
}
const dbOf = (t: MemoryTables, failing: string[] = []) =>
  createMemoryDb(t, { failing: new Set(failing) }) as unknown as SupabaseClient

describe('isDemoTagName', () => {
  it('recognises the reserved tag in every language of the app', () => {
    for (const name of Object.values(DEMO_TAG_NAMES)) expect(isDemoTagName(name)).toBe(true)
  })
  it('does not mind case, accents or stray spaces', () => {
    expect(isDemoTagName('  DEMO  de   Prueba ')).toBe(true)
    expect(isDemoTagName('demo de prueba')).toBe(true)
    expect(isDemoTagName('test demo')).toBe(true)
  })
  it('leaves every other tag alone — above all the prospect stages named "Demo"', () => {
    for (const name of ['Demo', 'Demo realizada', 'Demos', 'Prueba', 'No contactar', '', null, undefined]) {
      expect(isDemoTagName(name)).toBe(false)
    }
  })
})

describe('whoever asked not to be written to', () => {
  it('is known by the tag the agent puts on, in every language of the app', () => {
    for (const messages of [en, es, ko, pt]) expect(OPT_OUT_TAG_NAMES).toContain(messages.AgentEngine.optOutTag)
  })
  it('is off limits, like a demo chat, and nobody else is', async () => {
    expect(['NO contactar', 'nao contatar', 'Demo de prueba'].every(isOffLimitsTagName)).toBe(true)
    expect(['Contactar', 'Demo realizada', '', null, undefined].some(isOffLimitsTagName)).toBe(false)
    expect(await findOffLimitsTagIds(dbOf(tables()), A)).toEqual(['t-demo', 't-baja'])
  })
  it('is looked up for one contact of this account', async () => {
    const t = tables({ contact_tags: [{ id: 'ct1', contact_id: 'c-out', tag_id: 't-baja' }, { id: 'ct2', contact_id: 'c-demo', tag_id: 't-demo' }] })
    expect(await hasOptedOut(dbOf(t), A, 'c-out')).toBe(true)
    expect(await hasOptedOut(dbOf(t), A, 'c-demo')).toBe(false)
    await expect(hasOptedOut(dbOf(t, ['contact_tags']), A, 'c-out')).rejects.toThrow()
  })
})

describe('hasDemoTag', () => {
  it('is true when any of the tags is the reserved one', () => {
    expect(hasDemoTag([{ name: 'Cliente actual' }, { name: 'Demo de prueba' }])).toBe(true)
    expect(hasDemoTag([{ name: 'Demo realizada' }])).toBe(false)
    expect(hasDemoTag([])).toBe(false)
    expect(hasDemoTag(null)).toBe(false)
    expect(hasDemoTag(undefined)).toBe(false)
  })
})

describe('demoTagNameFor', () => {
  it('names the tag in the interface language, English otherwise', () => {
    expect(demoTagNameFor('es')).toBe('Demo de prueba')
    expect(demoTagNameFor('es-CL')).toBe('Demo de prueba')
    expect(demoTagNameFor('pt_BR')).toBe('Demo de teste')
    expect(demoTagNameFor('fr')).toBe('Test demo')
    expect(demoTagNameFor(null)).toBe('Test demo')
  })
})

describe('findDemoTagIds', () => {
  it('finds the tag of this account only', async () => {
    expect(await findDemoTagIds(dbOf(tables()), A)).toEqual(['t-demo'])
    expect(await findDemoTagIds(dbOf(tables()), 'other')).toEqual(['t-other-demo'])
    expect(await findDemoTagIds(dbOf(tables()), 'nobody')).toEqual([])
  })
  it('finds a tag someone created by hand in another language too', async () => {
    const t = tables()
    t.tags.push({ id: 't-en', account_id: A, name: 'Test Demo' })
    expect(await findDemoTagIds(dbOf(t), A)).toEqual(['t-demo', 't-en'])
  })
  it('throws when the tags cannot be read, so the caller decides', async () => {
    await expect(findDemoTagIds(dbOf(tables(), ['tags']), A)).rejects.toThrow('tags unavailable')
  })
})

describe('isDemoContact', () => {
  it('is true only for a contact carrying this account’s demo tag', async () => {
    expect(await isDemoContact(dbOf(tables()), A, 'c-demo')).toBe(true)
    expect(await isDemoContact(dbOf(tables()), A, 'c-real')).toBe(false)
    // Tagged as a demo in ANOTHER account: not a demo here.
    expect(await isDemoContact(dbOf(tables()), A, 'c-foreign')).toBe(false)
    expect(await isDemoContact(dbOf(tables()), A, 'c-unknown')).toBe(false)
  })
  it('is false, without a second query, when the account has no demo tag', async () => {
    const t = tables({ tags: [{ id: 't-baja', account_id: A, name: 'No contactar' }] })
    expect(await isDemoContact(dbOf(t, ['contact_tags']), A, 'c-demo')).toBe(false)
  })
  it('throws when it cannot tell', async () => {
    await expect(isDemoContact(dbOf(tables(), ['contact_tags']), A, 'c-demo')).rejects.toThrow()
  })
})

describe('ensureDemoTag', () => {
  it('reuses the tag the account already has', async () => {
    const t = tables()
    expect(await ensureDemoTag(dbOf(t), { accountId: A, userId: 'u1', locale: 'es' })).toBe('t-demo')
    expect(t.tags).toHaveLength(4)
  })
  it('creates it once, in the interface language, for this account', async () => {
    const t = tables({ tags: [{ id: 't-other-demo', account_id: 'other', name: 'Demo de prueba' }] })
    const id = await ensureDemoTag(dbOf(t), { accountId: A, userId: 'u1', locale: 'es' })
    expect(t.tags.find((x) => x.id === id)).toMatchObject({
      account_id: A,
      user_id: 'u1',
      name: 'Demo de prueba',
      color: DEMO_TAG_COLOR,
    })
    expect(await ensureDemoTag(dbOf(t), { accountId: A, userId: 'u2', locale: 'en' })).toBe(id)
    expect(t.tags.filter((x) => x.account_id === A)).toHaveLength(1)
  })
})
