import { describe, expect, it } from 'vitest'
import { applyRun, undoRun } from './apply'
import { memoryDb, type MemoryDb, type Row } from './memory-db'
import { normalizeProfile } from './profile'
import { salesProfileOf } from './qualification'
import { toRunView, type SetupRunRow } from './runs'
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
    previous_agent_profile: null,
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

// ------------------------------------------------------------
// The qualification travels with the script
// ------------------------------------------------------------

const PROFILE_Q = normalizeProfile({
  nombre: 'Taller Rápido',
  resumen: 'Mecánica express en Ñuñoa.',
  rubro: 'automotriz',
  vende_a: 'personas',
  oferta: [{ nombre: 'Cambio de aceite', detalle: 'Con filtro', precio: 'desde $35.000' }],
  siguiente_paso: 'Agendar una hora en el taller',
  paso_nombre: 'hora en el taller',
  senales: [
    { senal: 'El auto necesita la mantención ahora', puntos: 40 },
    { senal: 'Está en Ñuñoa o comunas vecinas', puntos: 35 },
    { senal: 'Puede dejar el auto en la semana', puntos: 25 },
  ],
  falta: [],
})!
const OWN = salesProfileOf(PROFILE_Q)!
/** A qualification someone set on the account before any setup ran. */
const EARLIER = {
  stepLabel: 'cotización',
  nextStep: 'Pedir una cotización',
  sellsTo: 'empresas',
  signals: [
    { key: 'senal_1', label: 'Tiene flota', points: 50 },
    { key: 'senal_2', label: 'Más de 5 autos', points: 30 },
    { key: 'senal_3', label: 'Decide la compra', points: 20 },
  ],
}

const agentProfile = (db: MemoryDb, account = ACCOUNT) =>
  db.tables.ai_configs.find((r) => r.account_id === account)?.agent_profile
const withQ = (id: string, over: Partial<SetupRunRow> = {}) =>
  runRow(id, { profile: PROFILE_Q, ...over } as Partial<SetupRunRow>)
function setupQ(before: unknown, runs: Row[] = [withQ('run-1')]): MemoryDb {
  const db = setup(OLD_SCRIPT, runs)
  db.tables.ai_configs[0].agent_profile = before
  db.tables.ai_configs[1].agent_profile = EARLIER
  return db
}

describe('the qualification travels with the script', () => {
  it('goes to work with the script, and remembers the built-in one was in use', async () => {
    const db = setupQ(null)
    expect((await apply(db, 'run-1')).ok).toBe(true)
    expect(agentProfile(db)).toEqual(OWN)
    expect(run(db, 'run-1').previous_agent_profile).toBeNull()
    // Another account's agent is not touched.
    expect(agentProfile(db, OTHER)).toEqual(EARLIER)
  })

  it('is written in the same step as the script, never ahead of it', async () => {
    const db = setupQ(null)
    await apply(db, 'run-1')
    expect(db.log.filter((l) => l === 'update ai_configs')).toHaveLength(1)
    expect(db.log.indexOf('update ai_setup_runs')).toBeLessThan(db.log.indexOf('update ai_configs'))
  })

  it('comes back out with the script', async () => {
    const db = setupQ(null)
    await apply(db, 'run-1')
    expect((await undoRun(db.client, ACCOUNT, run(db, 'run-1'))).ok).toBe(true)
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(agentProfile(db)).toBeNull()
    expect(run(db, 'run-1').previous_agent_profile).toBeNull()
  })

  it('keeps the qualification the account had, and puts it back on undo', async () => {
    const db = setupQ(EARLIER)
    await apply(db, 'run-1')
    expect(agentProfile(db)).toEqual(OWN)
    expect(run(db, 'run-1').previous_agent_profile).toEqual(EARLIER)

    await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(agentProfile(db)).toEqual(EARLIER)
  })

  it('goes back to the built-in one when the proposal has no signals', async () => {
    // The script changes hands; another script's signals must not stay.
    const db = setupQ(EARLIER, [runRow('run-1')])
    await apply(db, 'run-1')
    expect(script(db)).toBe(NEW_SCRIPT)
    expect(agentProfile(db)).toBeNull()

    await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(agentProfile(db)).toEqual(EARLIER)
  })

  it('is left alone when only the documents are applied', async () => {
    const db = setupQ(EARLIER)
    await apply(db, 'run-1', { applyScript: false })
    expect(agentProfile(db)).toEqual(EARLIER)
    expect(run(db, 'run-1').previous_agent_profile).toBeNull()

    await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(agentProfile(db)).toEqual(EARLIER)
  })

  it('does not change when the script cannot be written', async () => {
    const db = setupQ(EARLIER)
    db.failOn = (table, op) => table === 'ai_configs' && op === 'update'
    expect(await apply(db, 'run-1')).toEqual({ ok: false, reason: 'apply_failed' })
    expect(agentProfile(db)).toEqual(EARLIER)
    expect(script(db)).toBe(OLD_SCRIPT)
  })

  it('keeps one baseline when a newer run takes over', async () => {
    const SECOND_Q = normalizeProfile({
      nombre: 'Taller Rápido',
      resumen: 'Mecánica express.',
      siguiente_paso: 'Pedir un presupuesto',
      paso_nombre: 'presupuesto',
      senales: [
        { senal: 'Trae el auto esta semana', puntos: 50 },
        { senal: 'Es el dueño del auto', puntos: 30 },
        { senal: 'Ya tiene el diagnóstico', puntos: 20 },
      ],
      oferta: [{ nombre: 'Frenos' }],
      falta: [],
    })!
    const db = setupQ(EARLIER, [
      withQ('run-1'),
      runRow('run-2', {
        profile: SECOND_Q,
        script: 'Atiendes el taller, segunda lectura.',
        created_at: '2026-12-15T10:00:00Z',
      } as Partial<SetupRunRow>),
    ])
    await apply(db, 'run-1')
    await apply(db, 'run-2')

    expect(agentProfile(db)).toEqual(salesProfileOf(SECOND_Q))
    // The baseline is what the account had before any setup — not the
    // first proposal's signals.
    expect(run(db, 'run-2').previous_agent_profile).toEqual(EARLIER)
    expect(run(db, 'run-1').previous_agent_profile).toBeNull()

    await undoRun(db.client, ACCOUNT, run(db, 'run-2'))
    expect(agentProfile(db)).toEqual(EARLIER)
    expect(script(db)).toBe(OLD_SCRIPT)
  })

  it('stays with the script in use when a newer run only brings documents', async () => {
    const db = setupQ(EARLIER, [
      withQ('run-1'),
      runRow('run-2', { created_at: '2026-12-15T10:00:00Z' } as Partial<SetupRunRow>),
    ])
    await apply(db, 'run-1')
    await apply(db, 'run-2', { applyScript: false })

    expect(script(db)).toBe(NEW_SCRIPT)
    expect(agentProfile(db)).toEqual(OWN)
    expect(run(db, 'run-2').previous_agent_profile).toEqual(EARLIER)

    await undoRun(db.client, ACCOUNT, run(db, 'run-2'))
    expect(agentProfile(db)).toEqual(EARLIER)
  })

  it('undoes a run applied before qualifications existed', async () => {
    // Applied by the previous version: no baseline column was written.
    const db = setupQ(null, [
      runRow('run-1', {
        status: 'applied',
        applied_script: true,
        previous_script: OLD_SCRIPT,
        previous_agent_profile: undefined,
      } as Partial<SetupRunRow>),
    ])
    expect((await undoRun(db.client, ACCOUNT, run(db, 'run-1'))).ok).toBe(true)
    expect(script(db)).toBe(OLD_SCRIPT)
    expect(agentProfile(db)).toBeNull()
  })
})

describe('what the settings screen is told about the qualification', () => {
  it('shows the proposal’s qualification, or none', () => {
    expect(toRunView(withQ('run-1') as unknown as SetupRunRow).qualification).toEqual(OWN)
    expect(toRunView(runRow('run-1') as unknown as SetupRunRow).qualification).toBeNull()
    expect(
      toRunView(runRow('run-1', { profile: null } as Partial<SetupRunRow>) as unknown as SetupRunRow)
        .qualification,
    ).toBeNull()
  })

  it('never sends the earlier qualification to the browser', () => {
    const view = toRunView(
      withQ('run-1', { previous_agent_profile: EARLIER } as Partial<SetupRunRow>) as unknown as SetupRunRow,
    )
    expect(JSON.stringify(view)).not.toContain('Tiene flota')
  })
})

describe('the pipeline a proposal brings', () => {
  const STAGES = ['Falla', 'Datos del auto', 'Por cotizar', 'En taller', 'Entregado']
  const SIGNALS = ['A', 'B', 'C'].map((label) => ({ label, points: 40 }))
  const withStages = { ...PROFILE, signals: SIGNALS, stages: STAGES }
  const start = (runs = [runRow('run-1', { profile: withStages })]) => {
    const db = setup(OLD_SCRIPT, runs)
    Object.assign(db.tables, { pipelines: [{ id: 'mine', account_id: ACCOUNT, name: 'Ventas' }], pipeline_stages: [] })
    db.tables.ai_configs[0].agent_pipeline_id = 'mine'
    return db
  }
  const config = (db: MemoryDb) => db.tables.ai_configs[0] as { agent_pipeline_id: string; agent_profile: { stageIds?: Record<string, string> } | null }
  /** A stage with deals refuses to be deleted. */
  const withDeals = (db: MemoryDb) => { db.failOn = (table, op) => table === 'pipeline_stages' && op === 'delete' }

  it('creates it, points the agent at it and says which stages are the agent’s', async () => {
    const db = start()
    expect((await apply(db, 'run-1', { applyStages: true })).ok).toBe(true)
    const made = db.tables.pipelines.find((p) => p.id !== 'mine')!
    expect(made).toMatchObject({ account_id: ACCOUNT, user_id: USER, name: 'Taller Rápido' })
    expect(config(db).agent_pipeline_id).toBe(made.id)
    const stages = db.tables.pipeline_stages
    expect(stages.slice(0, 5).map((s) => s.name)).toEqual(STAGES)
    expect(config(db).agent_profile?.stageIds).toEqual({ nuevo: stages[0].id, tibio: stages[1].id, demo: stages[2].id })
    expect(toRunView(run(db, 'run-1'))).toMatchObject({ appliedPipeline: true, stages: STAGES })
  })

  it('undo gives the agent its pipeline back and removes the empty one', async () => {
    const db = start()
    await apply(db, 'run-1', { applyStages: true })
    expect((await undoRun(db.client, ACCOUNT, run(db, 'run-1'))).ok).toBe(true)
    expect(config(db).agent_pipeline_id).toBe('mine')
    expect(db.tables.pipelines.map((p) => p.id)).toEqual(['mine'])
    expect(db.tables.pipeline_stages).toEqual([])
  })

  it('undo never deletes a pipeline that holds deals', async () => {
    const db = start()
    await apply(db, 'run-1', { applyStages: true })
    withDeals(db)
    expect((await undoRun(db.client, ACCOUNT, run(db, 'run-1'))).ok).toBe(true)
    expect(config(db).agent_pipeline_id).toBe('mine')
    expect(db.tables.pipelines).toHaveLength(2)
  })

  it('undo leaves a pipeline chosen by hand since then', async () => {
    const db = start()
    await apply(db, 'run-1', { applyStages: true })
    config(db).agent_pipeline_id = 'other'
    await undoRun(db.client, ACCOUNT, run(db, 'run-1'))
    expect(config(db).agent_pipeline_id).toBe('other')
  })

  it('a second proposal takes over, and undoing it goes back to the first of all', async () => {
    const db = start([runRow('run-1', { profile: withStages }), runRow('run-2', { profile: withStages })])
    await apply(db, 'run-1', { applyStages: true })
    await apply(db, 'run-2', { applyStages: true })
    expect(db.tables.pipelines).toHaveLength(2)
    expect(run(db, 'run-1').applied_pipeline_id).toBeNull()
    await undoRun(db.client, ACCOUNT, run(db, 'run-2'))
    expect(config(db).agent_pipeline_id).toBe('mine')
    expect(db.tables.pipelines.map((p) => p.id)).toEqual(['mine'])
  })

  it('adding only documents later keeps the pipeline and its way back', async () => {
    const db = start([runRow('run-1', { profile: withStages }), runRow('run-2', { profile: withStages })])
    await apply(db, 'run-1', { applyStages: true })
    const made = config(db).agent_pipeline_id
    await apply(db, 'run-2', { applyScript: false, applyStages: true })
    expect(config(db).agent_pipeline_id).toBe(made)
    expect(run(db, 'run-2')).toMatchObject({ applied_pipeline_id: made, previous_pipeline_id: 'mine' })
  })

  it('leaves the pipeline alone when not asked, or when the stages cannot be saved', async () => {
    const untouched = start()
    await apply(untouched, 'run-1')
    expect(config(untouched).agent_pipeline_id).toBe('mine')
    expect(untouched.tables.pipelines).toHaveLength(1)

    const failing = start()
    failing.failOn = (table, op) => table === 'pipeline_stages' && op === 'insert'
    expect(await apply(failing, 'run-1', { applyStages: true })).toEqual({ ok: false, reason: 'apply_failed' })
    expect(script(failing)).toBe(OLD_SCRIPT)
    expect(failing.tables.pipelines).toHaveLength(1)
    expect(setupDocs(failing)).toEqual([])
  })
})
