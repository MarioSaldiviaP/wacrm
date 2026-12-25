import type { SupabaseClient } from '@supabase/supabase-js'
import { notifyTeam, type AgentExecContext } from '@/lib/ai/agent/execute'
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'
import { decrypt } from '@/lib/whatsapp/encryption'
import { createDesk, quantity, searchable, type DeskStore, type OrderDesk } from './desk'
import { phoneKey } from './phone'
import { createRandomAdapter, type RandomSettings } from './random'
import { createSapB1Adapter, type SapB1Settings } from './sap-b1'
import type { ErpAdapter, ErpCustomer, ErpLine, ErpOrder, ErpOrderStatus, ErpProduct } from './types'

// Supabase side of the ERP connection. Every query is scoped by
// account: these run with the service role, which skips RLS.

export type ErpConnectionRow = {
  account_id: string
  base_url: string
  token: string
  enabled: boolean
  write_orders: boolean
  price_list: string | null
  synced_at: string | null
  sync_error: string | null
} & ({ provider: 'random'; settings: RandomSettings } | { provider: 'sap_b1'; settings: SapB1Settings })

const must = <T>(what: string, r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`)
  return r.data
}

export async function loadErpConnection(db: SupabaseClient, accountId: string): Promise<ErpConnectionRow | null> {
  return must('erp_connections', await db.from('erp_connections').select('*').eq('account_id', accountId).maybeSingle())
}

export const adapterFor = (c: ErpConnectionRow): ErpAdapter =>
  c.provider === 'sap_b1'
    ? createSapB1Adapter(c.base_url, decrypt(c.token), c.settings, pinnedFetch)
    : createRandomAdapter(c.base_url, decrypt(c.token), c.settings)

type Row = Record<string, unknown>
const product = (r: Row): ErpProduct => ({
  code: r.code as string,
  name: r.name as string,
  unit: r.unit as string,
  netPrice: Number(r.net_price),
  stock: r.stock === null ? null : Number(r.stock),
})
const order = (r: Row): ErpOrder => ({
  id: r.id as string,
  reference: r.reference as string,
  status: r.status as ErpOrderStatus,
  customerCode: r.customer_code as string,
  lines: r.lines as ErpLine[],
  netTotal: Number(r.net_total),
  number: r.number as string | null,
  error: r.error as string | null,
  createdAt: r.created_at as string,
})

export const newReference = () => `PW-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`

export const alertTitle = (name: string) => `${name}: pedido por revisar`

/**
 * An order that got in: the customer bought today, and it is owed to them
 * until somebody solves it in Servicio.
 */
export async function fileOrder(db: SupabaseClient, accountId: string, contactId: string, number: string, lines: ErpLine[]) {
  const own = { account_id: accountId, contact_id: contactId }
  const last_order_at = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
  const title = `Pedido ${number}: ${lines.map((l) => `${quantity(l.quantity)} ${l.unit} ${l.name}`).join(', ')}`.slice(0, 200)
  const [care, item] = await Promise.all([
    db.from('customer_care').upsert({ ...own, last_order_at }, { onConflict: 'contact_id' }),
    db.from('care_items').insert({ ...own, kind: 'order', title, source: 'agent' }),
  ])
  // The ERP already has the order: this only keeps the board up to date.
  for (const { error } of [care, item]) if (error) console.error(`[erp] order ${number} not filed:`, error.message)
}

function supabaseStore(ctx: AgentExecContext, connection: ErpConnectionRow, phone: string | null): DeskStore {
  const { db, accountId, conversationId } = ctx
  return {
    async customer(): Promise<ErpCustomer | null> {
      const key = phoneKey(phone)
      if (!key) return null
      const rows = must('erp_customers', await db.from('erp_customers').select('*').eq('account_id', accountId).eq('phone', key).limit(2)) as Row[]
      if (rows.length !== 1) return null
      const [r] = rows
      return {
        code: r.code as string,
        name: r.name as string,
        taxId: r.tax_id as string | null,
        phone: key,
        priceLists: (r.price_lists as string[]) ?? [],
      }
    },
    async catalogInfo() {
      return { syncedAt: connection.synced_at, priceList: connection.price_list }
    },
    async findProducts(words, limit) {
      let q = db.from('erp_products').select('*').eq('account_id', accountId)
      // `searchWords` leaves only a-z0-9, so no wildcard can get in.
      for (const w of words) q = q.ilike('search_text', `%${w}%`)
      return (must('erp_products', await q.order('name').limit(limit)) as Row[]).map(product)
    },
    async productsByCode(codes) {
      return (must('erp_products', await db.from('erp_products').select('*').eq('account_id', accountId).in('code', codes)) as Row[]).map(product)
    },
    async lastOrder() {
      const r = must(
        'erp_orders',
        await db
          .from('erp_orders')
          .select('*')
          .eq('account_id', accountId)
          .eq('conversation_id', conversationId)
          .neq('status', 'replaced')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      )
      return r ? order(r as Row) : null
    },
    async saveQuote(q) {
      must(
        'erp_orders',
        await db
          .from('erp_orders')
          .update({ status: 'replaced', updated_at: new Date().toISOString() })
          .eq('account_id', accountId)
          .eq('conversation_id', conversationId)
          .eq('status', 'quoted'),
      )
      return order(
        must(
          'erp_orders',
          await db
            .from('erp_orders')
            .insert({
              account_id: accountId,
              conversation_id: conversationId,
              contact_id: ctx.contactId,
              provider: connection.provider,
              reference: newReference(),
              customer_code: q.customerCode,
              lines: q.lines,
              net_total: q.netTotal,
              ...(q.error && { status: 'rejected', error: q.error.slice(0, 500) }),
            })
            .select('*')
            .single(),
        ) as Row,
      )
    },
    async claim(id, to) {
      const rows = must(
        'erp_orders',
        await db
          .from('erp_orders')
          .update({ status: to, updated_at: new Date().toISOString() })
          .eq('id', id)
          .eq('account_id', accountId)
          .eq('status', 'quoted')
          .select('id'),
      ) as Row[]
      return rows.length === 1
    },
    async settle(id, status, result) {
      const { data, error } = await db
        .from('erp_orders')
        .update({ status, number: result.number ?? null, error: result.error?.slice(0, 500) ?? null, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('account_id', accountId)
        .select('lines')
      // The ERP already answered. Left in `sending`, the order still
      // blocks a repeat, so failing here must not look like a failed order.
      if (error) console.error(`[erp] order ${id} is ${status} but could not be saved:`, error.message)
      if (status === 'created') await fileOrder(db, accountId, ctx.contactId, result.number!, (data?.[0]?.lines as ErpLine[]) ?? [])
    },
    async lastCustomerMessageAt() {
      const r = must(
        'messages',
        await db
          .from('messages')
          .select('created_at')
          .eq('conversation_id', conversationId)
          .eq('sender_type', 'customer')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      )
      return (r as { created_at: string } | null)?.created_at ?? null
    },
    async alert(reason) {
      const { data } = await db.from('contacts').select('name').eq('id', ctx.contactId).maybeSingle()
      await notifyTeam(ctx, 'ai_agent_handoff', alertTitle(data?.name || phone || 'WhatsApp'), reason).catch((err) => console.error('[erp] alert failed:', err))
    },
  }
}

/** The order desk for one chat, or null when the account has no ERP on. */
export async function loadOrderDesk(ctx: AgentExecContext, phone: string | null): Promise<OrderDesk | null> {
  const connection = await loadErpConnection(ctx.db, ctx.accountId)
  if (!connection?.enabled) return null
  return createDesk(supabaseStore(ctx, connection, phone), adapterFor(connection), {
    // A test chat must never reach the company's books.
    writes: connection.write_orders && !ctx.demoChat,
  })
}

const PAGE = 500

/** Copies catalogue and customers. An empty answer changes nothing. */
export async function syncErp(db: SupabaseClient, connection: ErpConnectionRow): Promise<{ products: number; customers: number }> {
  const { account_id } = connection
  const save = (patch: Row) => db.from('erp_connections').update({ ...patch, updated_at: new Date().toISOString() }).eq('account_id', account_id)
  try {
    const erp = adapterFor(connection)
    const [catalog, customers] = await Promise.all([erp.catalog(), erp.customers()])
    if (!catalog.products.length || !customers.length) throw new Error('El ERP respondió sin productos o sin clientes')
    const synced_at = new Date().toISOString()
    const rows: Record<string, Row[]> = {
      erp_products: catalog.products.map((p) => ({
        account_id, code: p.code, name: p.name, unit: p.unit, net_price: p.netPrice, stock: p.stock, search_text: searchable(`${p.name} ${p.code}`), synced_at,
      })),
      erp_customers: customers.map((c) => ({
        account_id, code: c.code, name: c.name, tax_id: c.taxId, phone: c.phone, price_lists: c.priceLists, synced_at,
      })),
    }
    for (const [table, all] of Object.entries(rows)) {
      for (let i = 0; i < all.length; i += PAGE) {
        must(table, await db.from(table).upsert(all.slice(i, i + PAGE), { onConflict: 'account_id,code' }))
      }
      // What the ERP no longer lists must stop being sold.
      must(table, await db.from(table).delete().eq('account_id', account_id).lt('synced_at', synced_at))
    }
    must('erp_connections', await save({ synced_at, price_list: catalog.priceList, sync_error: null }))
    return { products: catalog.products.length, customers: customers.length }
  } catch (err) {
    await save({ sync_error: (err instanceof Error ? err.message : String(err)).slice(0, 500) })
    throw err
  }
}
