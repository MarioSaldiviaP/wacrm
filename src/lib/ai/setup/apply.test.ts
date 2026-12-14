import { describe, expect, it } from 'vitest'
import { applyRun, undoRun } from './apply'
import { memoryDb, type MemoryDb, type Row } from './memory-db'
import { normalizeProfile } from './profile'
import type { SetupRunRow } from './runs'
import { SETUP_DOC_PREFIX, SETUP_LIMITS } from './types'

const ACCOUNT = 'acct-1'
const OTHER = 'acct-2'
const USER = 'user-1'

const PROFILE = normalizeProfile({
  nombre: 'Taller Rápido',
  resumen: 'Mecánica express en Ñuñoa.',
  rubro: 'automotriz',
  vende_a: 'personas',
  oferta: [{ nombre: 'Cambio de aceite', detalle: 'Con filtro', precio: 'desde $35.000' }],
  horario: 'Lunes a viernes de 9 a 18 h',
  preguntas: [{ pregunta: '¿Trabajan con seguros?', respuesta: 'Sí.' }],
  siguiente_paso: 'Agendar una hora',
  falta: ['Garantía'],
})!

const OLD_SCRIPT = 'Guion escrito a mano por el dueño.'
const NEW_SCRIPT = 'Atiendes el WhatsApp de Taller Rápido.\n\n### Cómo escribes\nBreve.'

function runRow(id: string, over: Partial<SetupRunRow> = {}): Row {
  return {
    id,
    account_id: ACCOUNT,
    source_url: 'https://taller.cl/',
    extra_text: '',
    status: 'ready',
    site_title: 'Taller',
    pages: [],
    contacts: {},
    corpus: 'texto',
    profile: PROFILE,
    script: NEW_SCRIPT,
    applied_script: false,
    previous_script: null,
    applied_doc_ids: [],
    applied_at: null,
    usage: {},
    created_at: '2026-12-14T10:00:00Z',
    ...over,
  } as unknown as Row
}

function setup(script: string | null = OLD_SCRIPT, runs: Row[] = [runRow('run-1')]): MemoryDb {
  return memoryDb({
    ai_configs:
      script === undefined
        ? []
        : [
            { id: 'cfg-1', account_id: ACCOUNT, system_prompt: script },
            { id: 'cfg-2', account_id: OTHER, system_prompt: 'Guion de otra cuenta' },
          ],
    ai_setup_runs: runs,
    ai_knowledge_documents: [
      { id: 'doc-manual', account_id: ACCOUNT, title: 'Política de devoluciones', content: 'x' },
      { id: 'doc-other', account_id: OTHER, title: `${SETUP_DOC_PREFIX}El negocio`, content: 'y' },
    ],
    ai_knowledge_chunks: [],
  })
}

const run = (db: MemoryDb, id: string) =>
  db.tables.ai_setup_runs.find((r) => r.id === id) as unknown as SetupRunRow
const script = (db: MemoryDb, account = ACCOUNT) =>
  db.tables.ai_configs.find((r) => r.account_id === account)?.system_prompt
const setupDocs = (db: MemoryDb) =>
  db.tables.ai_knowledge_documents.filter(
    (d) => d.account_id === ACCOUNT && String(d.title).startsWith(SETUP_DOC_PREFIX),
  )

const apply = (db: MemoryDb, id: string, over: Partial<Parameters<typeof applyRun>[0]> = {}) =>
  applyRun({
    db: db.client,
    accountId: ACCOUNT,
    userId: USER,
    run: run(db, id),
    script: null,
    applyScript: true,
    applyDocs: true,
    ...over,
  })

describe('applyRun', () => {
  it('replaces the script, adds the documents and remembers what was there', async () => {
    const db = setup()
    const res = await apply(db, 'run-1')

    expect(res.ok).toBe(true)
    expect(script(db)).toBe(NEW_SCRIPT)
    const docs = setupDocs(db)
    expect(docs.map((d) => d.title)).toEqual([
      `${SETUP_DOC_PREFIX}El negocio`,
      `${SETUP_DOC_PREFIX}Productos y servicios`,
      `${SETUP_DOC_PREFIX}Preguntas frecuentes`,
      `${SETUP_DOC_PREFIX}Contacto, horario y ubicación`,
    ])
    expect(docs.every((d) => d.created_by === USER)).toBe(true)
    // Each document was chunked so the agent can find it.
    expect(new Set(db.tables.ai_knowledge_chunks.map((c) => c.document_id)).size).toBe(4)

    const r = run(db, 'run-1')
    expect(r.status).toBe('applied')
    expect(r.applied_script).toBe(true)
    expect(r.previous_script).toBe(OLD_SCRIPT)
    expect(r.applied_doc_ids).toEqual(docs.map((d) => d.id))
    expect(r.applied_at).toBeTruthy()
  })

  it('saves the old script on the run before it touches the config', async () => {
    const db = setup()
    await apply(db, 'run-1')
    const stage = db.log.indexOf('update ai_setup_runs')
    const write = db.log.indexOf('update ai_configs')
    expect(stage).toBeGreaterThan(-1)
    expect(stage).toBeLessThan(write)
  })

  it('leaves other accounts and hand-written documents alone', async () => {
    const db = setup()
    await apply(db, 'run-1')
    expect(script(db, OTHER)).toBe('Guion de otra cuenta')
    expect(db.tables.ai_knowledge_documents.some((d) => d.id === 'doc-manual')).toBe(true)
    expect(db.tables.ai_knowledge_documents.some((d) => d.id === 'doc-other')).toBe(true)
  })

  it('uses the script as the owner edited it', async () => {
    const db = setup()
    await apply(db, 'run-1', { script: '  Guion corregido por el dueño.  ' })
    expect(script(db)).toBe('Guion corregido por el dueño.')
    expect(run(db, 'run-1').script).toBe('Guion corregido por el dueño.')
  })

  it('can add the documents without touching the script', async () => {
    const db = setup()
    const res = await apply(db, 'run-1', { applyScript: false })
    expect(res.ok).toBe(true)
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(setupDocs(db)).toHaveLength(4)
    const r = run(db, 'run-1')
    expect(r.applied_script).toBe(false)
    expect(r.previous_script).toBeNull()
    expect(db.log).not.toContain('update ai_configs')
  })

  it('can replace the script without adding documents', async () => {
    const db = setup()
    const res = await apply(db, 'run-1', { applyDocs: false })
    expect(res.ok).toBe(true)
    expect(script(db)).toBe(NEW_SCRIPT)
    expect(setupDocs(db)).toHaveLength(0)
    expect(run(db, 'run-1').applied_doc_ids).toEqual([])
  })

  it('remembers that there was no script before', async () => {
    const db = setup(null)
    await apply(db, 'run-1')
    expect(run(db, 'run-1').previous_script).toBeNull()
    expect(run(db, 'run-1').applied_script).toBe(true)
  })

  it('refuses with nothing chosen, and changes nothing', async () => {
    const db = setup()
    const res = await apply(db, 'run-1', { applyScript: false, applyDocs: false })
    expect(res).toEqual({ ok: false, reason: 'nothing_to_apply' })
    expect(db.log).toEqual([])
  })

  it('refuses an empty or oversized script before writing anything', async () => {
    for (const bad of ['   ', 'x'.repeat(SETUP_LIMITS.scriptMaxChars + 1)]) {
      const db = setup()
      const res = await apply(db, 'run-1', { script: bad })
      expect(res).toEqual({ ok: false, reason: 'script_invalid' })
      expect(db.log).toEqual([])
      expect(script(db)).toBe(OLD_SCRIPT)
    }
  })

  it('refuses to set a script on an account with no AI config', async () => {
    const db = setup()
    db.tables.ai_configs = db.tables.ai_configs.filter((c) => c.account_id !== ACCOUNT)
    const res = await apply(db, 'run-1')
    expect(res).toEqual({ ok: false, reason: 'not_configured' })
    expect(setupDocs(db)).toHaveLength(0)
  })

  it('changes nothing when the documents cannot be saved', async () => {
    const db = setup()
    db.failOn = (table, op) => table === 'ai_knowledge_documents' && op === 'insert'
    const res = await apply(db, 'run-1')
    expect(res).toEqual({ ok: false, reason: 'docs_failed' })
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(run(db, 'run-1').status).toBe('ready')
  })

  it('takes its new documents back when the script cannot be written', async () => {
    const db = setup()
    db.failOn = (table, op) => table === 'ai_configs' && op === 'update'
    const res = await apply(db, 'run-1')
    expect(res).toEqual({ ok: false, reason: 'apply_failed' })
    expect(setupDocs(db)).toHaveLength(0)
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(run(db, 'run-1').status).toBe('ready')
  })

  it('still applies when indexing a document fails, and says so', async () => {
    const db = setup()
    db.failOn = (table, op) => table === 'ai_knowledge_chunks' && op === 'insert'
    const res = await apply(db, 'run-1')
    expect(res).toMatchObject({ ok: true, docsIndexed: false })
    expect(setupDocs(db)).toHaveLength(4)
    expect(run(db, 'run-1').status).toBe('applied')
  })
})

describe('undoRun', () => {
  it('puts the old script back and removes only what setup added', async () => {
    const db = setup()
    await apply(db, 'run-1')
    const res = await undoRun(db.client, ACCOUNT, run(db, 'run-1'))

    expect(res.ok).toBe(true)
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(setupDocs(db)).toHaveLength(0)
    expect(db.tables.ai_knowledge_documents.map((d) => d.id).sort()).toEqual(['doc-manual', 'doc-other'])
    const r = run(db, 'run-1')
    expect(r).toMatchObject({
      status: 'ready',
      applied_script: false,
      previous_script: null,
      applied_doc_ids: [],
      applied_at: null,
    })
    // The proposal itself survives and can be applied again.
    expect(r.script).toBe(NEW_SCRIPT)
    expect((await apply(db, 'run-1')).ok).toBe(true)
  })

  it('goes back to "no script" when there was none', async () => {
    const db = setup(null)
    await apply(db, 'run-1')
    await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(script(db)).toBeNull()
  })

  it('leaves the script alone when only documents were applied', async () => {
    const db = setup()
    await apply(db, 'run-1', { applyScript: false })
    db.tables.ai_configs[0].system_prompt = 'Editado después por el dueño'
    await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(script(db)).toBe('Editado después por el dueño')
    expect(setupDocs(db)).toHaveLength(0)
  })

  it('reports failure and keeps the run applied when the script cannot be restored', async () => {
    const db = setup()
    await apply(db, 'run-1')
    db.failOn = (table, op) => table === 'ai_configs' && op === 'update'
    const res = await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(res.ok).toBe(false)
    expect(run(db, 'run-1').status).toBe('applied')
    expect(run(db, 'run-1').previous_script).toBe(OLD_SCRIPT)
    expect(setupDocs(db)).toHaveLength(4)
  })
})

describe('applying a newer run over one already in use', () => {
  const SECOND = 'Atiendes el WhatsApp de Taller Rápido, segunda lectura.'
  const two = () =>
    setup(OLD_SCRIPT, [runRow('run-1'), runRow('run-2', { script: SECOND, created_at: '2026-12-15T10:00:00Z' })])

  it('keeps one applied run and one baseline', async () => {
    const db = two()
    await apply(db, 'run-1')
    const firstDocs = setupDocs(db).map((d) => d.id)
    await apply(db, 'run-2')

    expect(script(db)).toBe(SECOND)
    // The baseline is the hand-written script, not the first proposal.
    expect(run(db, 'run-2').previous_script).toBe(OLD_SCRIPT)
    expect(run(db, 'run-2').status).toBe('applied')
    expect(run(db, 'run-1')).toMatchObject({
      status: 'ready',
      applied_script: false,
      previous_script: null,
      applied_doc_ids: [],
    })
    // The first run's documents were replaced, not piled on.
    const docs = setupDocs(db)
    expect(docs).toHaveLength(4)
    expect(docs.some((d) => firstDocs.includes(d.id as string))).toBe(false)

    await undoRun(db.client, ACCOUNT, run(db, 'run-2'))
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(setupDocs(db)).toHaveLength(0)
  })

  it('carries the script over when the newer run only brings documents', async () => {
    const db = two()
    await apply(db, 'run-1')
    await apply(db, 'run-2', { applyScript: false })

    expect(script(db)).toBe(NEW_SCRIPT)
    expect(run(db, 'run-2').applied_script).toBe(true)
    expect(run(db, 'run-2').previous_script).toBe(OLD_SCRIPT)

    await undoRun(db.client, ACCOUNT, run(db, 'run-2'))
    expect(script(db)).toBe(OLD_SCRIPT)
  })

  it('carries the documents over when the newer run only brings a script', async () => {
    const db = two()
    await apply(db, 'run-1')
    const firstDocs = setupDocs(db).map((d) => d.id)
    await apply(db, 'run-2', { applyDocs: false })

    expect(script(db)).toBe(SECOND)
    expect(setupDocs(db).map((d) => d.id)).toEqual(firstDocs)
    expect(run(db, 'run-2').applied_doc_ids).toEqual(firstDocs)

    await undoRun(db.client, ACCOUNT, run(db, 'run-2'))
    expect(setupDocs(db)).toHaveLength(0)
    expect(script(db)).toBe(OLD_SCRIPT)
  })

  it('ignores an applied run that belongs to another account', async () => {
    const db = setup(OLD_SCRIPT, [
      runRow('run-1'),
      runRow('run-x', {
        account_id: OTHER,
        status: 'applied',
        applied_script: true,
        previous_script: 'baseline ajeno',
        applied_doc_ids: ['doc-other'],
      } as Partial<SetupRunRow>),
    ])
    await apply(db, 'run-1')
    expect(run(db, 'run-1').previous_script).toBe(OLD_SCRIPT)
    expect(run(db, 'run-x').status).toBe('applied')
    expect(db.tables.ai_knowledge_documents.some((d) => d.id === 'doc-other')).toBe(true)
  })
})
