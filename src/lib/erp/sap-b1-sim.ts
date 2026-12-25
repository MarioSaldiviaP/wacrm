import type { ErpFetch } from './types'

// ============================================================
// A SAP Business One that exists only in memory.
//
// It answers what `./sap-b1` asks with the paths, fields, status codes
// and errors of the real Service Layer, so the real adapter runs whole
// with no server: in the tests and in a demo. Nothing from Node in here,
// a browser may run it. It is strict on purpose: a path, a filter or a
// selected field it doesn't know is an error.
// ============================================================

export interface SapItem {
  code: string
  name: string
  /** Sales unit. */
  unit: string
  /** Pieces in one sales unit; empty = 1. */
  perUnit?: number
  /** Net price of one sales unit, by price list number. */
  prices: Record<number, number>
  /** Currency of those prices; empty = the company's. */
  currency?: string
  /** Pieces on hand, by warehouse; it ships from the first one unless told. Empty = a service, with no stock. */
  stock?: Record<string, number>
  frozen?: boolean
}

export interface SapPartner {
  code: string
  name: string
  taxId?: string
  phone?: string
  /** Number of its price list. */
  priceList: number
  /** Empty = no limit. */
  creditLimit?: number
  /** What it owes, orders aside. */
  balance?: number
  /** Net prices of its own; `from` = the quantity they start at. */
  special?: { item: string; price: number; from?: number }[]
  frozen?: boolean
}

/** Stays live: change a price or a balance here and SAP answers the new one. */
export interface SapSeed {
  companyDb: string
  user: string
  password: string
  items: SapItem[]
  partners: SapPartner[]
  firstDocNum?: number
  now?: () => number
}

export interface SapOrder {
  DocEntry: number | null
  DocNum: number | null
  CardCode: string
  CardName: string
  DocDueDate: string
  NumAtCard: string | null
  Comments: string | null
  DocCurrency: string
  VatSum: number
  /** With tax. */
  DocTotal: number
  DocumentLines: {
    LineNum: number
    ItemCode: string
    ItemDescription: string
    Quantity: number
    WarehouseCode: string
    Price: number
    LineTotal: number
  }[]
}

export interface SapRequest {
  method: string
  /** After `/b1s/v2`, readable. */
  path: string
  body?: unknown
  /** null = the answer got lost. */
  status: number | null
}

type Row = Record<string, unknown>

const LOCAL = 'CLP'
const VAT = 0.19
const SESSION_MS = 30 * 60_000
const DEFAULT_PAGE = 20

class SapRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const yesNo = (v: unknown) => (v ? 'tYES' : 'tNO')
const sum = (all: number[]) => all.reduce((s, n) => s + n, 0)
const noMatch = () => new SapRefusal(404, '-2028', 'No matching records found (ODBC -2028)')

export function createSapSim(seed: SapSeed) {
  const now = seed.now ?? Date.now
  const orders: SapOrder[] = []
  const log: SapRequest[] = []
  /** Session → when it was last used. */
  const sessions = new Map<string, number>()
  let lose = false

  // What orders take is read off `orders`: stock and credit move by themselves.
  const itemRow = (i: SapItem): Row => {
    const places = Object.entries(i.stock ?? {}).map(([WarehouseCode, InStock]) => ({
      WarehouseCode,
      InStock,
      Committed:
        (i.perUnit ?? 1) *
        sum(orders.flatMap((o) => o.DocumentLines).filter((l) => l.ItemCode === i.code && l.WarehouseCode === WarehouseCode).map((l) => l.Quantity)),
    }))
    return {
      ItemCode: i.code,
      ItemName: i.name,
      SalesUnit: i.unit,
      SalesItemsPerUnit: i.perUnit ?? 1,
      SalesItem: 'tYES',
      InventoryItem: yesNo(i.stock),
      Frozen: yesNo(i.frozen),
      ItemPrices: Object.entries(i.prices).map(([list, Price]) => ({ PriceList: Number(list), Price, Currency: i.currency ?? LOCAL })),
      ItemWarehouseInfoCollection: places,
      QuantityOnStock: sum(places.map((p) => p.InStock)),
      QuantityOrderedByCustomers: sum(places.map((p) => p.Committed)),
    }
  }
  const partnerRow = (p: SapPartner): Row => ({
    CardCode: p.code,
    CardName: p.name,
    CardType: 'cCustomer',
    FederalTaxID: p.taxId ?? null,
    Phone1: p.phone ?? null,
    Phone2: null,
    Cellular: null,
    PriceListNum: p.priceList,
    Frozen: yesNo(p.frozen),
    CreditLimit: p.creditLimit ?? 0,
    CurrentAccountBalance: p.balance ?? 0,
    OpenDeliveryNotesBalance: 0,
    OpenOrdersBalance: sum(orders.filter((o) => o.CardCode === p.code).map((o) => o.DocTotal)),
  })

  const find = <T extends { code: string }>(all: T[], code: unknown): T => {
    const one = all.find((x) => x.code === code)
    if (!one) throw noMatch()
    return one
  }

  /** Its own price for that quantity, or the one of its list. */
  function priceOf(partner: SapPartner, item: SapItem, quantity: number) {
    const [own] = (partner.special ?? []).filter((s) => s.item === item.code && quantity >= (s.from ?? 0)).sort((a, b) => (b.from ?? 0) - (a.from ?? 0))
    const Price = own?.price ?? item.prices[partner.priceList]
    return Price === undefined ? { Price: 0, Currency: '', Discount: 0 } : { Price, Currency: item.currency ?? LOCAL, Discount: 0 }
  }

  /** The document SAP would keep, priced by SAP. Keeps nothing. */
  function draft(doc: Row): SapOrder {
    const partner = find(seed.partners, doc.CardCode)
    if (partner.frozen) throw new SapRefusal(400, '-10', `Business partner '${partner.code}' is inactive`)
    if (!doc.DocDueDate) throw new SapRefusal(400, '-10', 'Enter a delivery date')
    const DocumentLines = (doc.DocumentLines as Row[]).map((l, LineNum) => {
      const item = find(seed.items, l.ItemCode)
      if (item.frozen) throw new SapRefusal(400, '-10', `Item '${item.code}' is inactive`)
      const Quantity = Number(l.Quantity)
      const { Price } = priceOf(partner, item, Quantity)
      return {
        LineNum,
        ItemCode: item.code,
        ItemDescription: item.name,
        Quantity,
        WarehouseCode: String(l.WarehouseCode ?? Object.keys(item.stock ?? {})[0] ?? '01'),
        Price,
        LineTotal: Math.round(Price * Quantity),
      }
    })
    const net = sum(DocumentLines.map((l) => l.LineTotal))
    const VatSum = Math.round(net * VAT)
    return {
      DocEntry: null,
      DocNum: null,
      CardCode: partner.code,
      CardName: partner.name,
      DocDueDate: String(doc.DocDueDate),
      NumAtCard: (doc.NumAtCard as string) ?? null,
      Comments: (doc.Comments as string) ?? null,
      DocCurrency: LOCAL,
      VatSum,
      DocTotal: net + VatSum,
      DocumentLines,
    }
  }

  function field(row: Row, name: string) {
    if (!(name in row)) throw new SapRefusal(400, '-1000', `Property '${name}' is invalid`)
    return row[name]
  }

  /** Reads `Field eq 'text'` joined by `and`, which is all the adapter sends. */
  function matches(row: Row, filter: string): boolean {
    const parts = [...filter.matchAll(/(?:^| and )(\w+) eq '((?:[^']|'')*)'/g)]
    if (parts.map((p) => p[0]).join('') !== filter) throw new SapRefusal(400, '-1000', `Invalid filter: ${filter}`)
    return parts.every(([, name, value]) => field(row, name) === value.replace(/''/g, "'"))
  }

  const tables: Record<string, () => Row[]> = {
    Items: () => seed.items.map(itemRow),
    BusinessPartners: () => seed.partners.map(partnerRow),
    Orders: () => orders.map((o) => ({ ...o })),
  }

  function get(path: string, search: string, prefer = ''): Row {
    if (path === '/CompanyService_GetAdminInfo') return { LocalCurrency: LOCAL }
    const [, name, key] = /^\/(\w+)(?:\('(.*)'\))?$/.exec(path) ?? []
    const rows = tables[name]?.()
    if (!rows) throw new SapRefusal(404, '-1000', `Unknown path: ${path}`)
    const query = new URLSearchParams(search)
    const select = query.get('$select')?.split(',')
    const shown = (row: Row) => (select ? Object.fromEntries(select.map((f) => [f, field(row, f)])) : row)
    if (key !== undefined) {
      const row = rows.find((r) => r.CardCode === key.replace(/''/g, "'"))
      if (!row) throw noMatch()
      return shown(row)
    }
    const filter = query.get('$filter')
    const found = filter ? rows.filter((r) => matches(r, filter)) : rows
    const from = Number(query.get('$skip') ?? 0)
    const to = from + Number(/maxpagesize=(\d+)/.exec(prefer)?.[1] ?? DEFAULT_PAGE)
    const rest = search.slice(1).split('&').filter((p) => !p.startsWith('$skip='))
    return {
      value: found.slice(from, to).map(shown),
      ...(to < found.length ? { '@odata.nextLink': `${name}?${[...rest, `$skip=${to}`].join('&')}` } : {}),
    }
  }

  function post(path: string, body: Row): [status: number, data: Row] {
    if (path === '/OrdersService_Preview') return [200, { ...draft(body.Document as Row) }]
    if (path === '/CompanyService_GetItemPrice') {
      const asked = body.ItemPriceParams as Row
      return [200, priceOf(find(seed.partners, asked.CardCode), find(seed.items, asked.ItemCode), Number(asked.UoMQuantity ?? 1))]
    }
    if (path !== '/Orders') throw new SapRefusal(404, '-1000', `Unknown path: ${path}`)
    const order = draft(body)
    const { CreditLimit, CurrentAccountBalance, OpenOrdersBalance } = partnerRow(find(seed.partners, order.CardCode)) as Record<string, number>
    // confirm: a real SAP may only warn; the adapter doesn't count on this one.
    if (CreditLimit && CurrentAccountBalance + OpenOrdersBalance + order.DocTotal > CreditLimit) {
      throw new SapRefusal(400, '-10', `Business partner '${order.CardCode}' exceeds its credit limit`)
    }
    order.DocEntry = orders.length + 1
    order.DocNum = (seed.firstDocNum ?? 1) + orders.length
    orders.push(order)
    return [201, { ...order }]
  }

  const fetcher: ErpFetch = async (url, init) => {
    const { pathname, search } = new URL(url)
    const path = decodeURIComponent(pathname.replace(/^\/b1s\/v2/, ''))
    const body = init.body ? (JSON.parse(init.body) as Row) : {}
    const headers = new Headers({ 'Content-Type': 'application/json;charset=utf-8' })
    let status = 200
    let data: Row
    try {
      if (path === '/Login') {
        // confirm: SAP's own status, code and text for a wrong password.
        if (body.CompanyDB !== seed.companyDb || body.UserName !== seed.user || body.Password !== seed.password) throw new SapRefusal(401, '-1', 'Login failed')
        const SessionId = `sim-${sessions.size + 1}`
        sessions.set(SessionId, now())
        headers.append('Set-Cookie', `B1SESSION=${SessionId};HttpOnly;`)
        headers.append('Set-Cookie', 'ROUTEID=.node1; path=/b1s')
        data = { SessionId, Version: '1000290', SessionTimeout: SESSION_MS / 60_000 }
      } else {
        const id = /B1SESSION=([^;]+)/.exec(init.headers.Cookie ?? '')?.[1] ?? ''
        const used = sessions.get(id)
        if (used === undefined || now() - used > SESSION_MS) throw new SapRefusal(401, '301', 'Invalid session or session already timeout.')
        sessions.set(id, now())
        if (init.method === 'GET') data = get(path, search, init.headers.Prefer)
        else [status, data] = post(path, body)
      }
    } catch (err) {
      if (!(err instanceof SapRefusal)) throw err
      status = err.status
      data = { error: { code: err.code, message: err.message } }
    }
    const lost = lose && path === '/Orders' && init.method === 'POST'
    log.push({
      method: init.method,
      path: path + decodeURIComponent(search),
      ...(init.body ? { body: path === '/Login' ? { ...body, Password: '•••' } : body } : {}),
      status: lost ? null : status,
    })
    if (lost) {
      lose = false
      throw new TypeError('fetch failed')
    }
    return new Response(JSON.stringify(data), { status, headers })
  }

  return {
    fetcher,
    orders,
    /** Every request, in order: what was asked to SAP. */
    log,
    /** The next order is kept and its answer never arrives. */
    loseNextAnswer: () => void (lose = true),
  }
}
