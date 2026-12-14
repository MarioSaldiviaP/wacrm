// ============================================================
// Test double: a tiny in-memory stand-in for the Supabase query
// builder, covering the calls the setup code makes. Real tables with
// real state, so a test can apply a run, undo it and look at what is
// left — which a canned-response mock can't show.
//
// Only imported from tests.
// ============================================================

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

export type Row = Record<string, unknown>
type Op = 'select' | 'insert' | 'update' | 'delete'

export interface MemoryDb {
  client: SupabaseClient
  tables: Record<string, Row[]>
  /** Every write, in order: "update ai_configs". */
  log: string[]
  /** Return true to make that operation fail. */
  failOn: (table: string, op: Op) => boolean
}

class Query implements PromiseLike<{ data: unknown; error: unknown; count?: number }> {
  private filters: ((row: Row) => boolean)[] = []
  private op: Op = 'select'
  private payload: Row[] | Row | null = null
  private head = false
  private sort: { col: string; asc: boolean } | null = null
  private max: number | null = null

  constructor(
    private db: MemoryDb,
    private table: string,
  ) {}

  select(_cols?: string, opts?: { head?: boolean; count?: string }) {
    if (opts?.head) this.head = true
    return this
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert'
    this.payload = Array.isArray(rows) ? rows : [rows]
    return this
  }
  update(patch: Row) {
    this.op = 'update'
    this.payload = patch
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  eq(col: string, value: unknown) {
    this.filters.push((r) => r[col] === value)
    return this
  }
  neq(col: string, value: unknown) {
    this.filters.push((r) => r[col] !== value)
    return this
  }
  in(col: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[col]))
    return this
  }
  gte(col: string, value: string) {
    this.filters.push((r) => String(r[col]) >= value)
    return this
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.sort = { col, asc: opts?.ascending !== false }
    return this
  }
  limit(n: number) {
    this.max = n
    return this
  }

  private run(): { data: Row[] | null; error: unknown; count: number } {
    const rows = (this.db.tables[this.table] ??= [])
    if (this.op !== 'select') this.db.log.push(`${this.op} ${this.table}`)
    if (this.db.failOn(this.table, this.op)) {
      return { data: null, error: { message: `${this.op} ${this.table} failed` }, count: 0 }
    }
    const matches = (r: Row) => this.filters.every((f) => f(r))
    let out: Row[]
    switch (this.op) {
      case 'insert':
        out = (this.payload as Row[]).map((r) => ({
          id: randomUUID(),
          created_at: new Date().toISOString(),
          ...r,
        }))
        rows.push(...out)
        break
      case 'update':
        out = rows.filter(matches)
        for (const r of out) Object.assign(r, this.payload as Row)
        break
      case 'delete':
        out = rows.filter(matches)
        this.db.tables[this.table] = rows.filter((r) => !matches(r))
        break
      default:
        out = rows.filter(matches)
    }
    if (this.sort) {
      const { col, asc } = this.sort
      out = [...out].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1))
    }
    const count = out.length
    if (this.max !== null) out = out.slice(0, this.max)
    // Hand back copies: callers must not be able to edit a table by
    // holding on to a result.
    return {
      data: this.head ? null : out.map((r) => structuredClone(r)),
      error: null,
      count,
    }
  }

  async maybeSingle() {
    const res = this.run()
    return { data: res.data?.[0] ?? null, error: res.error }
  }
  async single() {
    const res = this.run()
    if (res.error) return { data: null, error: res.error }
    return res.data?.length === 1
      ? { data: res.data[0], error: null }
      : { data: null, error: { message: 'expected exactly one row' } }
  }
  then<A, B>(
    resolve: (value: { data: unknown; error: unknown; count?: number }) => A | PromiseLike<A>,
    reject?: (reason: unknown) => B | PromiseLike<B>,
  ): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(resolve, reject)
  }
}

export function memoryDb(seed: Record<string, Row[]> = {}): MemoryDb {
  const db: MemoryDb = {
    client: null as unknown as SupabaseClient,
    tables: structuredClone(seed),
    log: [],
    failOn: () => false,
  }
  db.client = { from: (table: string) => new Query(db, table) } as unknown as SupabaseClient
  return db
}
