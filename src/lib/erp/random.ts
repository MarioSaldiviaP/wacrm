import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'
import { phoneKey } from './phone'
import { ErpError, type ErpAdapter, type ErpCustomer, type ErpFetch, type ErpOrderRequest, type ErpProduct } from './types'

// ============================================================
// Random ERP.
//
// Random publishes no API manual. Paths and field names come from
// reading a public third-party connector (Socomarca, WooCommerce); the
// calls below were NOT yet run against a real Random. What a first
// connection has to confirm is marked `confirm:`.
// ============================================================

export interface RandomSettings {
  /** Company code inside Random. */
  empresa: string
  /** Company RUT, no dots or dash: the customer list asks for it. */
  rut: string
  /** Document type for an order. */
  tido: string
  modalidad: string
  /** Warehouse; empty = the one set for the modality. */
  bodega?: string
}

type Row = Record<string, unknown>

const LIST_TIMEOUT_MS = 180_000
const ORDER_TIMEOUT_MS = 15_000

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')
const rowsOf = (v: unknown, key: string): Row[] => {
  const list = Array.isArray(v) ? v : (v as Row | null)?.[key]
  return Array.isArray(list) ? (list as Row[]) : []
}

export function createRandomAdapter(
  baseUrl: string,
  token: string,
  settings: RandomSettings,
  fetcher: ErpFetch = pinnedFetch,
): ErpAdapter {
  const base = baseUrl.replace(/\/+$/, '')

  async function call(method: string, path: string, timeoutMs: number, body?: unknown): Promise<unknown> {
    let res: Response
    let raw: string
    try {
      res = await fetcher(base + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      })
      raw = await res.text()
    } catch (err) {
      throw new ErpError('unknown', err instanceof Error ? err.message : 'sin respuesta')
    }
    let data: unknown = null
    try {
      data = JSON.parse(raw)
    } catch {
      // handled below: an answer we can't read is not an answer
    }
    const said = text((data as Row | null)?.message)
    if (res.status >= 400 && res.status < 500 && res.status !== 408) {
      throw new ErpError('rejected', said || `Random respondió ${res.status}`)
    }
    if (res.status !== 200 && res.status !== 201) throw new ErpError('unknown', said || `Random respondió ${res.status}`)
    if (data === null || typeof data !== 'object') throw new ErpError('unknown', 'Random respondió algo que no se entiende')
    if ((data as Row).error) throw new ErpError('rejected', said || 'Random rechazó la operación')
    return (data as Row).data ?? data
  }

  const document = (o: ErpOrderRequest) => ({
    datos: {
      empresa: settings.empresa,
      codigoEntidad: o.customerCode,
      tido: settings.tido,
      modalidad: settings.modalidad,
      // No price travels: Random prices the line itself.
      lineas: o.lines.map((l) => ({ cantidad: l.quantity, codigoProducto: l.code })),
      observacion: 'Pedido por WhatsApp',
      kobo: settings.bodega ?? '',
      texto1: `WhatsApp ${o.reference}`,
    },
  })

  return {
    async catalog() {
      const [prices, items, stock] = await Promise.all([
        call('GET', `/web32/precios/pidelistaprecio?empresa=${encodeURIComponent(settings.empresa)}`, LIST_TIMEOUT_MS),
        call('GET', '/productos?tipr=FPN', LIST_TIMEOUT_MS),
        call('GET', `/stock/detalle?modalidad=${encodeURIComponent(settings.modalidad)}`, LIST_TIMEOUT_MS),
      ])
      const names = new Map(rowsOf(items, 'data').map((r) => [text(r.KOPR), text(r.NOKOPR)]))
      const units = new Map<string, number>()
      for (const r of rowsOf(stock, 'data')) {
        if (settings.bodega && text(r.KOBO) !== settings.bodega) continue
        const code = text(r.KOPR)
        units.set(code, (units.get(code) ?? 0) + (Number(r.STFI1) || 0))
      }
      const products: ErpProduct[] = []
      for (const r of rowsOf(prices, 'datos')) {
        const code = text(r.kopr)
        // confirm: first unit = the one `cantidad` is counted in.
        const unit = rowsOf(r.unidades, '')[0]
        const net = Number((rowsOf(unit?.prunneto, '')[0] as Row | undefined)?.f)
        if (!code || !names.get(code) || !(net > 0)) continue
        products.push({ code, name: names.get(code)!, unit: text(unit?.nombre) || 'unidad', netPrice: net, stock: units.get(code) ?? null })
      }
      return { priceList: text((prices as Row).nombre) || null, products }
    },

    async customers() {
      const rows = rowsOf(
        await call('GET', `/web32/entidades?empresa=${encodeURIComponent(settings.empresa)}&rut=${encodeURIComponent(settings.rut)}`, LIST_TIMEOUT_MS),
        'data',
      )
      // One row per branch: same code, one customer.
      const byCode = new Map<string, ErpCustomer>()
      for (const r of rows) {
        const code = text(r.KOEN)
        if (!code) continue
        const known = byCode.get(code)
        const phone = phoneKey(text(r.FOEN))
        if (known) known.phone ??= phone
        else {
          byCode.set(code, {
            code,
            name: text(r.NOKOEN) || code,
            taxId: text(r.RTEN) || null,
            phone,
            priceLists: Array.isArray(r.KOLTVEN) ? r.KOLTVEN.map(text).filter(Boolean) : [],
          })
        }
      }
      return [...byCode.values()]
    },

    async check(order) {
      await call('POST', '/web32/documento?dryRun=true', ORDER_TIMEOUT_MS, document(order))
    },

    async create(order) {
      const r = (await call('POST', '/web32/documento', ORDER_TIMEOUT_MS, document(order))) as Row
      const number = text(r.numero) || text(r.idmaeedo)
      // Accepted but with no number: it may well exist.
      if (!number) throw new ErpError('unknown', 'Random no devolvió el número del documento')
      return { number }
    },
  }
}
