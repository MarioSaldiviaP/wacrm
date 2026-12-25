import { searchable, type DeskStore } from './desk'
import type { ErpAdapter, ErpCustomer, ErpOrder, ErpProduct } from './types'

// The order desk's storage kept in memory: for the demo screens and the
// tests. Same rules as the live chat, no database and no ERP.

export interface MemoryChat {
  store: DeskStore
  orders: ErpOrder[]
  alerts: string[]
  /** Call it when the customer writes. */
  heard(): void
}

export function memoryChat(args: {
  customer: ErpCustomer | null
  /** Shared between chats: an order takes its stock from here. */
  products: ErpProduct[]
  priceList: string | null
  now?: () => number
  reference?: () => string
  syncedAt?: () => string
}): MemoryChat {
  const now = args.now ?? Date.now
  const iso = () => new Date(now()).toISOString()
  const orders: ErpOrder[] = []
  const alerts: string[] = []
  let heardAt: string | null = null
  const byId = (id: string) => orders.find((o) => o.id === id)!
  return {
    orders,
    alerts,
    heard: () => {
      // Two events in the same millisecond still have an order.
      const last = orders.length ? Date.parse(orders[orders.length - 1].createdAt) : 0
      heardAt = new Date(Math.max(now(), last + 1)).toISOString()
    },
    store: {
      customer: async () => args.customer,
      catalogInfo: async () => ({ syncedAt: args.syncedAt?.() ?? iso(), priceList: args.priceList }),
      findProducts: async (words, limit) =>
        args.products.filter((p) => words.every((w) => searchableProduct(p).includes(w))).slice(0, limit),
      productsByCode: async (codes) => args.products.filter((p) => codes.includes(p.code)),
      lastOrder: async () => [...orders].reverse().find((o) => o.status !== 'replaced') ?? null,
      async saveQuote(q) {
        for (const o of orders) if (o.status === 'quoted') o.status = 'replaced'
        const at = Math.max(now(), Date.parse(heardAt ?? '') || 0)
        const o: ErpOrder = {
          id: `o${orders.length + 1}`,
          reference: args.reference?.() ?? `PW-${orders.length + 1}`,
          status: q.error ? 'rejected' : 'quoted',
          number: null,
          createdAt: new Date(at).toISOString(),
          ...q,
          error: q.error ?? null,
        }
        orders.push(o)
        return { ...o }
      },
      async claim(id, to) {
        if (byId(id).status !== 'quoted') return false
        byId(id).status = to
        return true
      },
      async settle(id, status, { number, error }) {
        Object.assign(byId(id), { status, number: number ?? null, error: error ?? null })
      },
      lastCustomerMessageAt: async () => heardAt,
      alert: async (reason) => void alerts.push(reason),
    },
  }
}

const searchableProduct = (p: ErpProduct) => searchable(`${p.name} ${p.code}`)

/** An ERP that takes every order and hands out numbers. Writes nowhere. */
export function memoryErp(products: ErpProduct[], first = 48211): ErpAdapter {
  let next = first
  return {
    catalog: async () => ({ priceList: null, products }),
    customers: async () => [],
    check: async () => {},
    create: async () => ({ number: String(next++) }),
  }
}
