import { money } from './desk'
import { phoneKey } from './phone'
import { ErpError, type ErpAdapter, type ErpFetch, type ErpOrderRequest } from './types'

// ============================================================
// SAP Business One, through its Service Layer (OData V4, `/b1s/v2`).
//
// Paths, fields, errors and paging come from SAP's own documents: the
// guide "Working with SAP Business One Service Layer", the "Service
// Layer API Reference" and the DI API reference, whose objects it
// shares. The calls below run whole against `./sap-b1-sim`; they were
// NOT yet run against a real SAP. What a first connection has to
// confirm is marked `confirm:`.
// ============================================================

export interface SapB1Settings {
  /** Company database. */
  companyDb: string
  user: string
  /** Warehouse that sells; empty = SAP chooses, and the stock adds them all. */
  warehouse?: string
  /** Number of the price list the catalogue shows; empty = 1. */
  priceList?: number
  /** Days until delivery, which every order has to say; empty = 1. */
  deliveryDays?: number
}

type Row = Record<string, unknown>

const LIST_TIMEOUT_MS = 60_000
const TIMEOUT_MS = 15_000
const PAGE = 200

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')
const num = (v: unknown) => Number(v) || 0
const rowsOf = (v: unknown) => (Array.isArray(v) ? (v as Row[]) : [])
/** A text inside an OData address. */
const literal = (v: string) => encodeURIComponent(`'${v.replace(/'/g, "''")}'`)
/** A price in another currency is no price: shown as pesos it would be a gift. */
const netPrice = (price: Row | undefined, local: string) => (text(price?.Currency) === local ? num(price?.Price) : 0)
/** Today in Chile, or some days later, the way SAP writes a date. */
const day = (later = 0) => new Date(Date.now() + later * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })

/**
 * `fetcher` has no default: `pinnedFetch` only exists in Node, and a demo
 * may run this file in a browser. `./store` hands it in.
 */
export function createSapB1Adapter(
  baseUrl: string,
  password: string,
  settings: SapB1Settings,
  fetcher: ErpFetch,
): Required<ErpAdapter> {
  // People paste it with or without the service path.
  const root = `${baseUrl.replace(/\/+$/, '').replace(/\/b1s(\/v\d+)?$/, '')}/b1s/v2`
  // Logging in is a heavy job for SAP, and several at once can fail (SAP
  // note 3663692): everything this adapter asks shares one.
  // ponytail: one per adapter, so one per chat turn; keep it per connection if SAP feels it.
  let session: Promise<string> | null = null

  async function send(method: string, path: string, timeoutMs: number, headers: Record<string, string>, body?: unknown) {
    let res: Response
    let raw: string
    try {
      res = await fetcher(root + path, {
        method,
        headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      })
      raw = await res.text()
    } catch (err) {
      // `fetch` says "fetch failed" and keeps the reason (a certificate, an address) inside.
      const { message, cause } = err as Error
      throw new ErpError('unknown', `SAP no respondió: ${(cause as Error | undefined)?.message ?? message}`)
    }
    let data: Row | null = null
    try {
      data = JSON.parse(raw)
    } catch {
      // handled in `read`: an answer we can't read is not an answer
    }
    return { res, data }
  }

  function read(path: string, { res, data }: Awaited<ReturnType<typeof send>>): Row {
    const error = data?.error as Row | undefined
    const said = text(error?.message) || `SAP respondió ${res.status}`
    // With approvals on, SAP keeps the order as a draft and answers -2028:
    // neither taken nor refused.
    if (path === '/Orders' && text(error?.code) === '-2028') {
      throw new ErpError('unknown', 'puede haber quedado en SAP como borrador, esperando aprobación')
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 408) throw new ErpError('rejected', said)
    if (res.status !== 200 && res.status !== 201) throw new ErpError('unknown', said)
    if (data === null || typeof data !== 'object') throw new ErpError('unknown', 'SAP respondió algo que no se entiende')
    return data
  }

  async function login(): Promise<string> {
    const answer = await send('POST', '/Login', TIMEOUT_MS, {}, { CompanyDB: settings.companyDb, UserName: settings.user, Password: password })
    const id = text(read('/Login', answer).SessionId)
    if (!id) throw new ErpError('unknown', 'SAP no abrió la sesión')
    // ROUTEID, when it comes, keeps asking the node that opened it.
    const route = answer.res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => c.startsWith('ROUTEID='))
    return [`B1SESSION=${id}`, ...route].join('; ')
  }

  async function call(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {},
    again = true,
  ): Promise<Row> {
    session ??= login().catch((err) => {
      session = null
      throw err
    })
    const mine = session
    const answer = await send(method, path, options.timeoutMs ?? TIMEOUT_MS, { ...options.headers, Cookie: await mine }, options.body)
    // The session expired. SAP refused at the door, so nothing was done and
    // even an order can go again, once.
    if (answer.res.status === 401 && again) {
      if (session === mine) session = null
      return call(method, path, options, false)
    }
    return read(path, answer)
  }

  async function list(path: string, timeoutMs = LIST_TIMEOUT_MS): Promise<Row[]> {
    const all: Row[] = []
    for (let next = path; next; ) {
      const page = await call('GET', next, { headers: { Prefer: `odata.maxpagesize=${PAGE}` }, timeoutMs })
      if (!Array.isArray(page.value)) throw new ErpError('unknown', 'SAP respondió algo que no se entiende')
      all.push(...page.value)
      // The guide shows it both with and without the service path. Only what
      // follows is used, so the session never travels to another address.
      const link = text(page['@odata.nextLink']).replace(/^.*?\/b1s\/v2\//, '').replace(/^\/+/, '')
      next = link && `/${link}`
    }
    return all
  }

  // confirm: the SAP user may read the company details.
  const localCurrency = async () => text((await call('GET', '/CompanyService_GetAdminInfo')).LocalCurrency)

  const partner = (code: string) =>
    call('GET', `/BusinessPartners(${literal(code)})?$select=Frozen,CreditLimit,CurrentAccountBalance,OpenDeliveryNotesBalance,OpenOrdersBalance`)

  // Open orders count too, so several in a row can't go past the limit.
  // confirm: a limit of 0 means none, and open orders come with tax.
  const creditOf = (p: Row) => ({
    used: num(p.CurrentAccountBalance) + num(p.OpenDeliveryNotesBalance) + num(p.OpenOrdersBalance),
    limit: num(p.CreditLimit) || null,
  })

  const document = (o: ErpOrderRequest) => ({
    CardCode: o.customerCode,
    DocDueDate: day(settings.deliveryDays ?? 1),
    NumAtCard: o.reference,
    Comments: `Pedido por WhatsApp ${o.reference}`,
    // confirm: SAP prices a line that comes without one. `check` compares, so
    // a surprise stops the order.
    DocumentLines: o.lines.map((l) => ({ ItemCode: l.code, Quantity: l.quantity, WarehouseCode: settings.warehouse || undefined })),
  })

  /** Number of the order that carries our reference; empty when there is none. */
  const numberOf = async (reference: string) =>
    text((await list(`/Orders?$select=DocNum&$filter=NumAtCard%20eq%20${literal(reference)}`, TIMEOUT_MS))[0]?.DocNum)

  async function check(order: ErpOrderRequest) {
    const p = await partner(order.customerCode)
    if (p.Frozen === 'tYES') throw new ErpError('rejected', 'el cliente está inactivo en SAP')
    const doc = await call('POST', '/OrdersService_Preview', { body: { Document: document(order) } })
    const total = Number(doc.DocTotal)
    const net = total - Number(doc.VatSum)
    const quoted = order.lines.reduce((s, l) => s + Math.round(l.netPrice * l.quantity), 0)
    // A peso per line is rounding. More is a price we read wrong (a list with
    // tax, a discount over the whole document), and so is an amount missing.
    if (!(Math.abs(net - quoted) <= order.lines.length)) {
      throw new ErpError('rejected', `SAP calcula ${money(net)} neto y la cotización es de ${money(quoted)}`)
    }
    // SAP itself may only warn about this one.
    const { used, limit } = creditOf(p)
    if (limit !== null && used + total > limit) {
      throw new ErpError('rejected', `suma ${money(total)} con impuestos y al cliente le quedan ${money(Math.max(0, limit - used))} de crédito`)
    }
  }

  return {
    async catalog() {
      const priceList = settings.priceList ?? 1
      const stock = settings.warehouse ? 'ItemWarehouseInfoCollection' : 'QuantityOnStock,QuantityOrderedByCustomers'
      const [local, items] = await Promise.all([
        localCurrency(),
        // confirm: `Frozen` alone tells what is inactive; validity dates are left to the preview.
        list(`/Items?$select=ItemCode,ItemName,SalesUnit,SalesItemsPerUnit,InventoryItem,ItemPrices,${stock}&$filter=${encodeURIComponent("SalesItem eq 'tYES' and Frozen eq 'tNO'")}`),
      ])
      return {
        priceList: String(priceList),
        products: items.map((r) => {
          const here = settings.warehouse
            ? rowsOf(r.ItemWarehouseInfoCollection).find((w) => text(w.WarehouseCode) === settings.warehouse)
            : { InStock: r.QuantityOnStock, Committed: r.QuantityOrderedByCustomers }
          return {
            code: text(r.ItemCode),
            name: text(r.ItemName) || text(r.ItemCode),
            unit: text(r.SalesUnit) || 'unidad',
            // 0 when it isn't on this list: a customer may still have a price for it.
            netPrice: netPrice(rowsOf(r.ItemPrices).find((p) => p.PriceList === priceList), local),
            // Stock is counted in pieces and sold by the sales unit.
            stock: r.InventoryItem === 'tNO' ? null : Math.max(0, num(here?.InStock) - num(here?.Committed)) / (num(r.SalesItemsPerUnit) || 1),
          }
        }),
      }
    },

    async customers() {
      const partners = await list(
        `/BusinessPartners?$select=CardCode,CardName,FederalTaxID,Cellular,Phone1,Phone2,PriceListNum&$filter=${encodeURIComponent("CardType eq 'cCustomer' and Frozen eq 'tNO'")}`,
      )
      return partners.map((r) => ({
        code: text(r.CardCode),
        name: text(r.CardName) || text(r.CardCode),
        taxId: text(r.FederalTaxID) || null,
        phone: phoneKey(text(r.Cellular)) ?? phoneKey(text(r.Phone1)) ?? phoneKey(text(r.Phone2)),
        priceLists: [text(r.PriceListNum)].filter(Boolean),
      }))
    },

    async prices(customerCode, items) {
      const [local, ...found] = await Promise.all([
        localCurrency(),
        // ponytail: one request per item, all at once; a single $batch if that is too much for SAP.
        ...items.map((i) =>
          call('POST', '/CompanyService_GetItemPrice', {
            // confirm: what InventoryQuantity wants for an item sold by the box.
            body: { ItemPriceParams: { CardCode: customerCode, ItemCode: i.code, Date: day(), UoMQuantity: i.quantity, InventoryQuantity: i.quantity } },
          }),
        ),
      ])
      // confirm: `Price` comes with its `Discount` already taken off.
      return found.map((r) => netPrice(r, local))
    },

    credit: async (customerCode) => creditOf(await partner(customerCode)),

    check,

    async create(order) {
      const there = await numberOf(order.reference)
      if (there) return { number: there }
      // Nothing was sent yet: with no answer in here the order can't exist, so
      // it isn't the `unknown` that keeps the chat waiting for a person.
      await check(order).catch((err: Error) => {
        throw new ErpError('rejected', err.message)
      })
      try {
        const number = text((await call('POST', '/Orders', { body: document(order) })).DocNum)
        if (!number) throw new ErpError('unknown', 'SAP no devolvió el número del pedido')
        return { number }
      } catch (err) {
        if (err instanceof ErpError && err.kind === 'rejected') throw err
        // No clear answer and the order may be in: look for it, never send it again.
        const number = await numberOf(order.reference).catch(() => '')
        if (!number) throw err
        return { number }
      }
    },
  }
}
