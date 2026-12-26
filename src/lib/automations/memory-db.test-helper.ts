// A small in-memory stand-in for the supabase-js query builder, for
// tests that need rows to behave like rows: filters, ordering, limits,
// inserts and updates over plain arrays. Only what the automation
// engine and the sequence rules use.

type Row = Record<string, unknown>
type Check = (row: Row) => boolean

export type MemoryTables = Record<string, Row[]>

export interface MemoryDbOptions {
  /** Tables whose every query answers with an error. */
  failing?: ReadonlySet<string>
  /** Called before an update is applied; return an error to refuse it. */
  onUpdate?: (table: string, row: Row, patch: Row) => { message: string; code?: string } | null
}

function cmp(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return -1
  if (b === null || b === undefined) return 1
  return a < b ? -1 : 1
}

// Shared by every instance: a test may build one per query, and two
// rows of the same table must still never get the same id.
let seq = 0

export function createMemoryDb(tables: MemoryTables, options: MemoryDbOptions = {}) {

  function from(table: string) {
    tables[table] ??= []
    const checks: Check[] = []
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
    let patch: Row = {}
    let inserted: Row[] = []
    let sort: { column: string; ascending: boolean } | null = null
    let take: number | null = null
    let wantsRows = false
    let counting = false
    let headOnly = false

    const run = () => {
      if (options.failing?.has(table)) {
        return { data: null, error: { message: `${table} unavailable` } }
      }
      if (op === 'insert') {
        return { data: inserted.map((r) => ({ ...r })), error: null }
      }
      let rows = tables[table].filter((r) => checks.every((c) => c(r)))
      if (op === 'delete') {
        tables[table] = tables[table].filter((r) => !rows.includes(r))
        return { data: wantsRows ? rows.map((r) => ({ ...r })) : null, error: null }
      }
      if (op === 'update') {
        for (const r of rows) {
          const refused = options.onUpdate?.(table, r, patch) ?? null
          if (refused) return { data: null, error: refused }
        }
        for (const r of rows) Object.assign(r, patch)
        return { data: wantsRows ? rows.map((r) => ({ ...r })) : null, error: null }
      }
      if (sort) {
        const { column, ascending } = sort
        rows = [...rows].sort((a, b) => cmp(a[column], b[column]) * (ascending ? 1 : -1))
      }
      const total = rows.length
      if (take !== null) rows = rows.slice(0, take)
      return {
        data: headOnly ? null : rows.map((r) => ({ ...r })),
        error: null,
        ...(counting ? { count: total } : {}),
      }
    }

    const one = () => {
      const res = run()
      return { data: Array.isArray(res.data) ? (res.data[0] ?? null) : null, error: res.error }
    }

    const b: Record<string, unknown> = {
      select: (_columns?: string, opts?: { count?: string; head?: boolean }) => {
        wantsRows = true
        if (opts?.count) counting = true
        if (opts?.head) headOnly = true
        return b
      },
      insert: (values: Row | Row[]) => {
        op = 'insert'
        inserted = (Array.isArray(values) ? values : [values]).map((v) => {
          seq += 1
          return { id: `${table}-${seq}`, created_at: new Date().toISOString(), ...v }
        })
        tables[table].push(...inserted)
        return b
      },
      update: (values: Row) => {
        op = 'update'
        patch = values
        return b
      },
      delete: () => {
        op = 'delete'
        return b
      },
      in: (k: string, vs: unknown[]) => (checks.push((r) => vs.includes(r[k] ?? null)), b),
      eq: (k: string, v: unknown) => (checks.push((r) => (r[k] ?? null) === v), b),
      neq: (k: string, v: unknown) => (checks.push((r) => (r[k] ?? null) !== v), b),
      match: (row: Row) => (checks.push((r) => Object.entries(row).every(([k, v]) => (r[k] ?? null) === v)), b),
      is: (k: string, v: unknown) => (checks.push((r) => (r[k] ?? null) === v), b),
      not: (k: string, op: 'is' | 'in', v: string | null) => {
        const listed = op === 'in' ? v!.slice(1, -1).split(',') : null
        checks.push((r) => (listed ? !listed.includes(String(r[k])) : (r[k] ?? null) !== v))
        return b
      },
      gt: (k: string, v: unknown) => (checks.push((r) => cmp(r[k], v) > 0), b),
      gte: (k: string, v: unknown) => (checks.push((r) => cmp(r[k], v) >= 0), b),
      lt: (k: string, v: unknown) => (checks.push((r) => r[k] != null && cmp(r[k], v) < 0), b),
      lte: (k: string, v: unknown) => (checks.push((r) => r[k] != null && cmp(r[k], v) <= 0), b),
      order: (column: string, opts?: { ascending?: boolean }) => {
        sort = { column, ascending: opts?.ascending !== false }
        return b
      },
      limit: (n: number) => {
        take = n
        return b
      },
      single: async () => one(),
      maybeSingle: async () => one(),
      then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(onF, onR),
    }
    return b
  }

  return { from, rpc: async () => ({ error: null }) }
}
