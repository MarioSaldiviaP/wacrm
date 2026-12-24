import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AiError } from '@/lib/ai/types'
import { memoryDb, type MemoryDb, type Row } from '@/lib/ai/setup/memory-db'
import { SetupFetchError } from '@/lib/ai/setup/fetch-page'
import { normalizeProfile } from '@/lib/ai/setup/profile'
import { SETUP_LIMITS } from '@/lib/ai/setup/types'

// The HTTP contract of the automatic-setup routes: who may call, what
// is refused before a site is read or a model is paid for, and how each
// failure is reported. The reading, the prompts and apply/undo have
// their own tests next to the code.

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const RUN = '33333333-3333-4333-8333-333333333333'

const PROFILE = normalizeProfile({
  nombre: 'Taller Rápido',
  resumen: 'Mecánica express.',
  rubro: 'automotriz',
  vende_a: 'personas',
  oferta: [{ nombre: 'Cambio de aceite', precio: 'desde $35.000' }],
  siguiente_paso: 'Agendar una hora',
  falta: [],
})!
const SCRIPT = 'Atiendes el WhatsApp de Taller Rápido.\n\n### Cómo escribes\nBreve.'

const h = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  requiredRole: null as string | null,
  denied: false,
  config: { provider: 'anthropic', model: 'claude-test', apiKey: 'sk-test' } as Record<string, unknown> | null,
  configThrows: false,
  scan: null as unknown,
  scanCalls: [] as string[],
  profile: null as unknown,
  script: null as unknown,
  turn: null as unknown,
  modelCalls: [] as { step: string; args: Record<string, unknown> }[],
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async (min: string) => {
    h.requiredRole = min
    if (h.denied) throw new Error('forbidden')
    return { supabase: h.db.client, accountId: ACCOUNT, userId: 'user-1', role: 'admin' }
  }),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth' }, { status: 403 })),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: {}, aiDraft: {} },
}))

vi.mock('@/lib/ai/config', () => ({
  loadAiConfig: vi.fn(async () => {
    if (h.configThrows) throw new Error('bad key')
    return h.config
  }),
  loadEmbeddingsKey: vi.fn(async () => ({ key: null, corrupt: false })),
}))

vi.mock('@/lib/ai/setup/crawl', () => ({
  scanSite: vi.fn(async (url: string) => {
    h.scanCalls.push(url)
    if (h.scan instanceof Error) throw h.scan
    return h.scan
  }),
}))

vi.mock('@/lib/ai/setup/profile', async (original) => ({
  ...(await original<typeof import('@/lib/ai/setup/profile')>()),
  generateProfile: vi.fn(async (args: Record<string, unknown>) => {
    h.modelCalls.push({ step: 'profile', args })
    if (h.profile instanceof Error) throw h.profile
    return h.profile
  }),
}))

vi.mock('@/lib/ai/setup/interview', async (original) => ({
  ...(await original<typeof import('@/lib/ai/setup/interview')>()),
  nextTurn: vi.fn(async (args: Record<string, unknown>) => {
    h.modelCalls.push({ step: 'interview', args })
    if (h.turn instanceof Error) throw h.turn
    return h.turn
  }),
}))

vi.mock('@/lib/ai/setup/script', async (original) => ({
  ...(await original<typeof import('@/lib/ai/setup/script')>()),
  generateScript: vi.fn(async (args: Record<string, unknown>) => {
    h.modelCalls.push({ step: 'script', args })
    if (h.script instanceof Error) throw h.script
    return h.script
  }),
}))

import { GET as latest, POST as start } from './route'
import { POST as interview } from './interview/route'
import { DELETE as discard } from './[id]/route'
import { POST as buildProfile } from './[id]/profile/route'
import { POST as writeScript } from './[id]/script/route'
import { POST as applyRoute } from './[id]/apply/route'
import { POST as undoRoute } from './[id]/undo/route'

const req = (body?: unknown) =>
  new Request('http://localhost/api/ai/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
const at = (id: string) => ({ params: Promise.resolve({ id }) })

function runRow(over: Row = {}): Row {
  return {
    id: RUN,
    account_id: ACCOUNT,
    source_url: 'https://taller.cl/',
    extra_text: '',
    status: 'scanned',
    site_title: 'Taller',
    pages: [{ url: 'https://taller.cl/', title: 'Taller', topic: 'home', chars: 900, ok: true }],
    contacts: { phones: ['+56222223333'] },
    corpus: 'x'.repeat(900),
    profile: null,
    script: null,
    applied_script: false,
    previous_script: null,
    applied_doc_ids: [],
    applied_at: null,
    usage: {},
    created_at: new Date().toISOString(),
    ...over,
  }
}

const SCAN = {
  url: 'https://taller.cl/',
  siteTitle: 'Taller Rápido',
  pages: [{ url: 'https://taller.cl/', title: 'Taller Rápido', topic: 'home', chars: 900, ok: true }],
  corpus: 'Mecánica express. '.repeat(60),
  contacts: { phones: ['+56222223333'], emails: [], whatsapp: [], socials: [] },
}

beforeEach(() => {
  h.db = memoryDb({
    ai_setup_runs: [],
    ai_configs: [{ id: 'cfg', account_id: ACCOUNT, system_prompt: 'Guion anterior' }],
    ai_knowledge_documents: [],
    ai_knowledge_chunks: [],
  })
  h.requiredRole = null
  h.denied = false
  h.config = { provider: 'anthropic', model: 'claude-test', apiKey: 'sk-test' }
  h.configThrows = false
  h.scan = SCAN
  h.scanCalls = []
  h.profile = { profile: PROFILE, usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }
  h.script = { script: SCRIPT, usage: null }
  h.modelCalls = []
})

describe('GET /api/ai/setup', () => {
  it('is for admins and returns the newest run without its raw text', async () => {
    h.db.tables.ai_setup_runs.push(
      runRow({ id: 'old', created_at: '2026-12-01T00:00:00Z' }),
      runRow({ created_at: '2026-12-14T00:00:00Z' }),
    )
    const res = await latest()
    const body = await res.json()
    expect(h.requiredRole).toBe('admin')
    expect(body.blocker).toBeNull()
    expect(body.run.id).toBe(RUN)
    expect(body.run.corpusChars).toBe(900)
    expect(JSON.stringify(body)).not.toContain('xxxxxxxxxx')
  })

  it('says why a run cannot start', async () => {
    h.config = null
    expect((await (await latest()).json()).blocker).toBe('not_configured')
    h.config = { provider: 'openai', model: 'm', apiKey: 'k' }
    expect((await (await latest()).json()).blocker).toBe('not_anthropic')
    h.configThrows = true
    expect((await (await latest()).json()).blocker).toBe('key_unreadable')
  })

  it('turns away anyone below admin', async () => {
    h.denied = true
    expect((await latest()).status).toBe(403)
  })
})

describe('POST /api/ai/setup', () => {
  it('reads the site and stores the run', async () => {
    const res = await start(req({ url: 'taller.cl', text: ' Lista: aceite $35.000 ' }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(h.scanCalls).toEqual(['https://taller.cl/'])
    expect(body.run).toMatchObject({ status: 'scanned', sourceUrl: 'https://taller.cl/', hasExtraText: true })
    const stored = h.db.tables.ai_setup_runs[0]
    expect(stored).toMatchObject({
      account_id: ACCOUNT,
      created_by: 'user-1',
      extra_text: 'Lista: aceite $35.000',
      site_title: 'Taller Rápido',
    })
    expect(stored.corpus).toBe(SCAN.corpus)
  })

  it('runs on pasted notes alone, without opening any site', async () => {
    const res = await start(req({ text: 'Vendo pan amasado. '.repeat(30) }))
    expect(res.status).toBe(200)
    expect(h.scanCalls).toEqual([])
    expect((await res.json()).run.sourceUrl).toBeNull()
  })

  it('asks for something to read', async () => {
    expect((await start(req({}))).status).toBe(400)
    expect((await start(req('{mal json'))).status).toBe(400)
    expect(h.scanCalls).toEqual([])
  })

  it('rejects addresses that are not public sites, before reading', async () => {
    for (const url of ['http://localhost/', 'ftp://x.cl', 'https://x.cl:8080/', 'intranet']) {
      const res = await start(req({ url }))
      expect(res.status, url).toBe(400)
    }
    expect(h.scanCalls).toEqual([])
  })

  it('rejects notes that are too long', async () => {
    const res = await start(req({ text: 'x'.repeat(SETUP_LIMITS.extraTextChars + 1) }))
    expect(res.status).toBe(400)
  })

  it('does not read a site when the next steps could not run', async () => {
    h.config = null
    const res = await start(req({ url: 'taller.cl' }))
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('not_configured')
    expect(h.scanCalls).toEqual([])
  })

  it('stops at the daily limit', async () => {
    for (let i = 0; i < SETUP_LIMITS.runsPerDay; i++) {
      h.db.tables.ai_setup_runs.push(runRow({ id: `r${i}` }))
    }
    const res = await start(req({ url: 'taller.cl' }))
    expect(res.status).toBe(429)
    expect(h.scanCalls).toEqual([])
  })

  it('does not count runs older than a day, or another account’s', async () => {
    for (let i = 0; i < SETUP_LIMITS.runsPerDay; i++) {
      h.db.tables.ai_setup_runs.push(
        runRow({ id: `old${i}`, created_at: '2026-01-01T00:00:00Z' }),
        runRow({ id: `other${i}`, account_id: 'someone-else' }),
      )
    }
    expect((await start(req({ url: 'taller.cl' }))).status).toBe(200)
  })

  it('explains a site that cannot be read', async () => {
    h.scan = new SetupFetchError('http_error', 'no', 403)
    const res = await start(req({ url: 'taller.cl' }))
    const body = await res.json()
    expect(res.status).toBe(422)
    expect(body.code).toBe('site_http_error')
    expect(body.error).toContain('403')
    expect(h.db.tables.ai_setup_runs).toHaveLength(0)
  })

  it('asks for notes when the site has almost no text', async () => {
    h.scan = { ...SCAN, corpus: 'App' }
    const res = await start(req({ url: 'spa.cl' }))
    const body = await res.json()
    expect(res.status).toBe(422)
    expect(body.code).toBe('too_little')
    expect(body.pages).toHaveLength(1)
    expect(h.db.tables.ai_setup_runs).toHaveLength(0)
  })
})

describe('POST /api/ai/setup/[id]/profile', () => {
  it('builds the profile with the account key and stores it', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ extra_text: 'notas' }))
    const res = await buildProfile(req(), at(RUN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.run.status).toBe('profiled')
    expect(body.run.profile.name).toBe('Taller Rápido')
    expect(body.run.docs.length).toBeGreaterThan(0)
    expect(h.modelCalls[0].args).toMatchObject({
      apiKey: 'sk-test',
      model: 'claude-test',
      url: 'https://taller.cl/',
      extraText: 'notas',
      detected: { phones: ['+56222223333'], emails: [], whatsapp: [], socials: [] },
    })
    expect(h.db.tables.ai_setup_runs[0].usage).toMatchObject({ profile: { totalTokens: 15 } })
  })

  it('clears a script written from the previous profile', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ status: 'ready', profile: PROFILE, script: SCRIPT }))
    await buildProfile(req(), at(RUN))
    expect(h.db.tables.ai_setup_runs[0]).toMatchObject({ status: 'profiled', script: null })
  })

  it('404s on a run of another account, a missing one, or a malformed id', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ account_id: 'someone-else' }))
    expect((await buildProfile(req(), at(RUN))).status).toBe(404)
    expect((await buildProfile(req(), at('44444444-4444-4444-8444-444444444444'))).status).toBe(404)
    expect((await buildProfile(req(), at("x' or 1=1"))).status).toBe(404)
    expect(h.modelCalls).toEqual([])
  })

  it('will not rebuild a run that is in use', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ status: 'applied', profile: PROFILE, script: SCRIPT }))
    expect((await buildProfile(req(), at(RUN))).status).toBe(409)
    expect(h.modelCalls).toEqual([])
  })

  it('reports a timeout as "try again" and keeps the run as it was', async () => {
    h.db.tables.ai_setup_runs.push(runRow())
    h.profile = new AiError('slow', { code: 'timeout', status: 504 })
    const res = await buildProfile(req(), at(RUN))
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ retry: true, code: 'timeout' })
    expect(h.db.tables.ai_setup_runs[0].status).toBe('scanned')
  })

  it('says when there was nothing to build a profile from', async () => {
    h.db.tables.ai_setup_runs.push(runRow())
    h.profile = new AiError('none', { code: 'setup_no_profile', status: 502 })
    expect((await buildProfile(req(), at(RUN))).status).toBe(422)
  })

  it('passes a rejected key through with its own status', async () => {
    h.db.tables.ai_setup_runs.push(runRow())
    h.profile = new AiError('Anthropic rechazó la clave', { code: 'invalid_key', status: 401 })
    const res = await buildProfile(req(), at(RUN))
    expect(res.status).toBe(401)
    expect((await res.json()).code).toBe('invalid_key')
  })

  it('needs an Anthropic key', async () => {
    h.db.tables.ai_setup_runs.push(runRow())
    h.config = { provider: 'openai', model: 'm', apiKey: 'k' }
    const res = await buildProfile(req(), at(RUN))
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('not_anthropic')
  })
})

describe('POST /api/ai/setup/[id]/script', () => {
  it('writes the script from the profile only', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ status: 'profiled', profile: PROFILE }))
    const res = await writeScript(req(), at(RUN))
    expect(res.status).toBe(200)
    expect((await res.json()).run).toMatchObject({ status: 'ready', script: SCRIPT })
    expect(Object.keys(h.modelCalls[0].args).sort()).toEqual(['apiKey', 'model', 'profile'])
  })

  it('needs the profile first', async () => {
    h.db.tables.ai_setup_runs.push(runRow())
    expect((await writeScript(req(), at(RUN))).status).toBe(409)
    expect(h.modelCalls).toEqual([])
  })

  it('reports an unusable answer as "try again"', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ status: 'profiled', profile: PROFILE }))
    h.script = new AiError('bad', { code: 'setup_bad_script', status: 502 })
    const res = await writeScript(req(), at(RUN))
    expect(res.status).toBe(503)
    expect(h.db.tables.ai_setup_runs[0].status).toBe('profiled')
  })
})

describe('apply, undo and discard', () => {
  const ready = () => runRow({ status: 'ready', profile: PROFILE, script: SCRIPT })

  it('applies a reviewed proposal and undoes it', async () => {
    h.db.tables.ai_setup_runs.push(ready())
    const applied = await applyRoute(
      req({ script: 'Guion revisado', applyScript: true, applyDocs: true }),
      at(RUN),
    )
    const body = await applied.json()
    expect(applied.status).toBe(200)
    expect(body.run).toMatchObject({ status: 'applied', appliedScript: true })
    expect(body.run.appliedDocs).toBeGreaterThan(0)
    expect(h.db.tables.ai_configs[0].system_prompt).toBe('Guion revisado')

    const undone = await undoRoute(req(), at(RUN))
    expect(undone.status).toBe(200)
    expect((await undone.json()).run.status).toBe('ready')
    expect(h.db.tables.ai_configs[0].system_prompt).toBe('Guion anterior')
    expect(h.db.tables.ai_knowledge_documents).toHaveLength(0)
  })

  it('applies nothing unless the flags are literally true', async () => {
    h.db.tables.ai_setup_runs.push(ready())
    const res = await applyRoute(req({ applyScript: 'yes', applyDocs: 1 }), at(RUN))
    expect(res.status).toBe(400)
    expect(h.db.tables.ai_configs[0].system_prompt).toBe('Guion anterior')
  })

  it('will not apply a run that is not finished, or apply twice', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ status: 'profiled', profile: PROFILE }))
    expect((await applyRoute(req({ applyScript: true }), at(RUN))).status).toBe(409)
    h.db.tables.ai_setup_runs[0] = runRow({ status: 'applied', profile: PROFILE, script: SCRIPT })
    expect((await applyRoute(req({ applyScript: true }), at(RUN))).status).toBe(409)
  })

  it('will not undo what is not applied', async () => {
    h.db.tables.ai_setup_runs.push(ready())
    expect((await undoRoute(req(), at(RUN))).status).toBe(409)
  })

  it('discards a proposal, but not one that is in use', async () => {
    h.db.tables.ai_setup_runs.push(ready())
    expect((await discard(req(), at(RUN))).status).toBe(200)
    expect(h.db.tables.ai_setup_runs).toHaveLength(0)

    h.db.tables.ai_setup_runs.push(runRow({ status: 'applied', profile: PROFILE, script: SCRIPT }))
    expect((await discard(req(), at(RUN))).status).toBe(409)
    expect(h.db.tables.ai_setup_runs).toHaveLength(1)
  })

  it('keeps every write inside the caller’s account', async () => {
    h.db.tables.ai_setup_runs.push(runRow({ account_id: 'someone-else', status: 'ready', profile: PROFILE, script: SCRIPT }))
    expect((await applyRoute(req({ applyScript: true }), at(RUN))).status).toBe(404)
    expect((await undoRoute(req(), at(RUN))).status).toBe(404)
    expect((await discard(req(), at(RUN))).status).toBe(404)
    expect(h.db.log).toEqual([])
  })
})

describe('POST /api/ai/setup/interview', () => {
  const messages = [{ role: 'sophie', text: '¿Qué vendes?' }, { role: 'owner', text: 'Repuestos' }]
  beforeEach(() => { h.turn = { message: '¿A quién?', draft: {}, ready: false } })

  it('answers an admin with the account key and stores nothing', async () => {
    const res = await interview(req({ messages }))
    expect(h.requiredRole).toBe('admin')
    expect(await res.json()).toMatchObject({ message: '¿A quién?' })
    expect(h.modelCalls[0].args).toMatchObject({ apiKey: 'sk-test', messages })
    expect(h.db.log).toEqual([])
  })

  it('never reaches the model without permission, a conversation or a key', async () => {
    expect((await interview(req({ messages: [messages[1]] }))).status).toBe(400)
    h.config = null
    expect((await interview(req({ messages }))).status).toBe(400)
    h.denied = true
    expect((await interview(req({ messages }))).status).toBe(403)
    expect(h.modelCalls).toEqual([])
  })

  it('says "try again" when the model was slow', async () => {
    h.turn = new AiError('slow', { code: 'timeout', status: 504 })
    expect((await interview(req({ messages }))).status).toBe(503)
  })
})
