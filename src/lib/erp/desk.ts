import { ErpError, type ErpAdapter, type ErpCustomer, type ErpLine, type ErpOrder, type ErpProduct } from './types'

// ============================================================
// The order desk: what the agent may do with an ERP.
//
// The model says what the customer wants; everything that costs money
// is decided here. Prices come from the ERP and the amounts are worked
// out in code. An order is written only from a quote the customer
// answered, and at most once.
//
// Storage is behind `DeskStore` so the live chat (Supabase) and the
// demo screen (memory) run these same rules.
// ============================================================

/** Older than this and prices or stock may have moved: a person answers. */
export const CATALOG_MAX_AGE_MS = 26 * 60 * 60 * 1000
export const QUOTE_MAX_AGE_MS = 2 * 60 * 60 * 1000
const MAX_LINES = 40
const MAX_FOUND = 8

export interface DeskStore {
  /** The ERP customer behind this chat; null when there is none, or more than one. */
  customer(): Promise<ErpCustomer | null>
  catalogInfo(): Promise<{ syncedAt: string | null; priceList: string | null }>
  findProducts(words: string[], limit: number): Promise<ErpProduct[]>
  productsByCode(codes: string[]): Promise<ErpProduct[]>
  /** Newest order of this chat that isn't `replaced`. */
  lastOrder(): Promise<ErpOrder | null>
  /** Saves the quote and marks this chat's earlier open quotes as replaced. With an `error`, the ERP already said no. */
  saveQuote(q: { customerCode: string; lines: ErpLine[]; netTotal: number; error?: string }): Promise<ErpOrder>
  /** quoted → `to`, atomically. False when someone else already took it. */
  claim(id: string, to: 'sending' | 'review'): Promise<boolean>
  settle(id: string, status: 'created' | 'rejected' | 'unknown', result: { number?: string; error?: string }): Promise<void>
  lastCustomerMessageAt(): Promise<string | null>
  alert(reason: string): Promise<void>
}

export type DeskCode =
  | 'found' | 'not_found' | 'no_customer' | 'stale' | 'other_list' | 'bad_lines' | 'no_stock'
  | 'quoted' | 'rejected' | 'erp_down' | 'pending' | 'no_quote' | 'expired' | 'not_confirmed'
  | 'price_changed' | 'received' | 'created' | 'already'

export interface DeskResult {
  code: DeskCode
  /** What the model is told. */
  text: string
  products?: ErpProduct[]
  order?: ErpOrder
}

const PERSON = 'El equipo ya fue avisado. Dile que una persona se lo confirma y sigue atendiendo lo demás.'

export const money = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`
export const quantity = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 3 })

/** Accent-free words, plurals cut, so "longanizas" finds "LONGANIZA". */
export function searchWords(text: string): string[] {
  return searchable(text)
    .split(' ')
    .filter((w) => w.length > 1 && !['de', 'del', 'la', 'el', 'las', 'los', 'con', 'para', 'kg', 'kilo', 'kilos', 'caja', 'cajas'].includes(w))
    .map((w) => (w.length > 4 ? w.replace(/(es|s)$/, '') : w))
    .slice(0, 6)
}

export function searchable(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

const describe = (lines: ErpLine[]) =>
  lines
    .map((l) => `- ${quantity(l.quantity)} ${l.unit} ${l.name}: ${money(l.netPrice)} c/u, ${money(l.netPrice * l.quantity)}`)
    .join('\n')

/**
 * `writes` off = the ERP is only read: a confirmed order waits for a
 * person, who enters it. That is how every connection starts.
 */
export function createDesk(
  store: DeskStore,
  erp: ErpAdapter,
  { writes = false, now = Date.now }: { writes?: boolean; now?: () => number } = {},
) {
  /** The customer and a fresh catalogue on their own list, or why not. */
  async function ready(): Promise<{ customer: ErpCustomer } | DeskResult> {
    const customer = await store.customer()
    if (!customer) {
      await store.alert('Este número no está asociado a un cliente del ERP')
      return { code: 'no_customer', text: `Este número no está asociado a un cliente del ERP. No des precios ni pidas el RUT para verlos. ${PERSON}` }
    }
    const { syncedAt, priceList } = await store.catalogInfo()
    const at = Date.parse(syncedAt ?? '')
    if (!Number.isFinite(at) || now() - at > CATALOG_MAX_AGE_MS) {
      await store.alert('Los precios del ERP no se actualizan hace más de un día')
      return { code: 'stale', text: `Los precios no están al día. No des precios. ${PERSON}` }
    }
    // The catalogue holds one list. Quoting it to a customer who is on
    // another would show a price that isn't theirs, unless the ERP says
    // what each one pays (`priced`).
    if (!erp.prices && customer.priceLists.length && priceList && !customer.priceLists.includes(priceList)) {
      await store.alert(`${customer.name} tiene otra lista de precios`)
      return { code: 'other_list', text: `Este cliente tiene una lista de precios distinta. No des precios. ${PERSON}` }
    }
    return { customer }
  }

  /** The same products at what this customer pays for that quantity (1 when not said), if the ERP can tell. */
  async function priced(customer: ErpCustomer, products: ErpProduct[], quantities = new Map<string, number>()): Promise<ErpProduct[] | DeskResult> {
    if (!erp.prices || !products.length) return products
    try {
      const prices = await erp.prices(customer.code, products.map((p) => ({ code: p.code, quantity: quantities.get(p.code) ?? 1 })))
      return products.map((p, i) => ({ ...p, netPrice: prices[i] }))
    } catch (err) {
      await store.alert(`El ERP no entregó los precios de ${customer.name}: ${err instanceof Error ? err.message : err}`)
      return { code: 'erp_down', text: `El sistema no responde. No des precios ni des por tomado el pedido. ${PERSON}` }
    }
  }

  /** An order whose fate is unclear blocks new ones: repeating it could double it. */
  async function unclear(): Promise<DeskResult | null> {
    const last = await store.lastOrder()
    if (last && (last.status === 'sending' || last.status === 'unknown')) {
      return { code: 'pending', order: last, text: `El pedido ${last.reference} está en revisión. No lo repitas ni tomes otro. ${PERSON}` }
    }
    return null
  }

  return {
    /** One line the model reads every turn: it can't see its earlier tool calls. */
    async state(): Promise<string> {
      const o = await store.lastOrder()
      if (!o) return 'Pedidos en este chat: ninguno todavía.'
      const what = {
        quoted: `cotizado por ${money(o.netTotal)} neto, falta que la persona lo confirme`,
        review: 'recibido, el equipo lo está validando',
        sending: 'en revisión, no lo repitas',
        unknown: 'en revisión, no lo repitas',
        created: `ingresado con el número ${o.number}`,
        rejected: 'no fue aceptado, el equipo lo está viendo',
        replaced: 'reemplazado',
      }[o.status]
      return `Último pedido de este chat (${o.reference}): ${what}.`
    },

    async find(text: string): Promise<DeskResult> {
      const gate = await ready()
      if ('code' in gate) return gate
      const words = searchWords(text)
      const products = await priced(gate.customer, words.length ? await store.findProducts(words, MAX_FOUND) : [])
      if (!Array.isArray(products)) return products
      if (!products.length) return { code: 'not_found', text: 'Sin resultados. Prueba con menos palabras o pregunta cómo lo conoce.' }
      return {
        code: 'found',
        products,
        text:
          products
            .map((p) => `${p.code} · ${p.name} · ${p.netPrice > 0 ? `${money(p.netPrice)} neto por ${p.unit}` : 'sin precio'} · ${p.stock === null ? 'stock sin dato' : `stock ${quantity(p.stock)}`}`)
            .join('\n') +
          '\nSi hay más de uno que calza, pregunta cuál. No elijas por la persona.' +
          (erp.prices ? ' Es el precio por una unidad; por cantidad puede cambiar y sale al cotizar.' : ''),
      }
    },

    async quote(items: { code: string; quantity: number }[]): Promise<DeskResult> {
      const pending = await unclear()
      if (pending) return pending
      const gate = await ready()
      if ('code' in gate) return gate

      const wanted = new Map<string, number>()
      for (const i of items) wanted.set(i.code, (wanted.get(i.code) ?? 0) + i.quantity)
      const valid = wanted.size > 0 && wanted.size <= MAX_LINES && [...wanted.values()].every((q) => Number.isFinite(q) && q > 0)
      const found = await priced(gate.customer, valid ? await store.productsByCode([...wanted.keys()]) : [], wanted)
      if (!Array.isArray(found)) return found
      if (!valid || found.length !== wanted.size || found.some((p) => !(p.netPrice > 0))) {
        return { code: 'bad_lines', text: 'Hay un código o una cantidad que no sirve, o un producto sin precio. Búscalo de nuevo antes de cotizar.' }
      }
      const short = found.filter((p) => p.stock !== null && p.stock < wanted.get(p.code)!)
      if (short.length) {
        return {
          code: 'no_stock',
          products: short,
          text: `No alcanza el stock: ${short.map((p) => `${p.name}, quedan ${quantity(p.stock!)} ${p.unit}`).join('; ')}. Ofrece lo que queda u otro producto.`,
        }
      }
      const lines = found.map((p) => ({ code: p.code, name: p.name, unit: p.unit, quantity: wanted.get(p.code)!, netPrice: p.netPrice }))
      const netTotal = lines.reduce((s, l) => s + Math.round(l.netPrice * l.quantity), 0)
      const asked = { customerCode: gate.customer.code, lines, netTotal }
      try {
        if (writes) await erp.check({ reference: 'REVISION', customerCode: gate.customer.code, lines })
      } catch (err) {
        if (err instanceof ErpError && err.kind === 'rejected') {
          // Kept, so the team sees what was asked and the next turn knows it was refused.
          const order = await store.saveQuote({ ...asked, error: err.message })
          await store.alert(`El ERP no aceptó el pedido: ${err.message}`)
          return { code: 'rejected', order, text: `El sistema no acepta este pedido. No expliques el motivo interno. ${PERSON}` }
        }
        await store.alert('El ERP no respondió al revisar un pedido')
        return { code: 'erp_down', text: `El sistema no responde. No des por tomado el pedido. ${PERSON}` }
      }
      const order = await store.saveQuote(asked)
      return {
        code: 'quoted',
        order,
        text: `Pedido armado, todavía no enviado:\n${describe(lines)}\nTotal neto ${money(netTotal)}, más impuestos.${lines.some((l) => l.unit.toLowerCase() === 'kg') ? ' Lo que va por kilo se ajusta al peso despachado.' : ''}\nMuéstralo tal cual y pregunta si lo confirma. No cambies ningún monto.`,
      }
    },

    async confirm(): Promise<DeskResult> {
      const last = await store.lastOrder()
      if (last?.status === 'review') {
        return { code: 'already', order: last, text: `El pedido ${last.reference} ya está recibido y el equipo lo está validando. No lo repitas.` }
      }
      if (last?.status === 'created') {
        return { code: 'already', order: last, text: `Ese pedido ya está ingresado con el número ${last.number}. No lo repitas.` }
      }
      const pending = await unclear()
      if (pending) return pending
      if (!last || last.status !== 'quoted') return { code: 'no_quote', text: 'No hay un pedido por confirmar. Cotiza primero.' }
      const quotedAt = Date.parse(last.createdAt)
      if (now() - quotedAt > QUOTE_MAX_AGE_MS) return { code: 'expired', text: 'La cotización venció. Cotiza otra vez y vuelve a preguntar.' }
      // The yes must come after the customer saw the amounts: the model
      // cannot quote and confirm in the same breath.
      const said = Date.parse((await store.lastCustomerMessageAt()) ?? '')
      if (!(said > quotedAt)) return { code: 'not_confirmed', text: 'La persona todavía no responde a esta cotización. Muéstrale el total y espera su confirmación.' }

      const gate = await ready()
      if ('code' in gate) return gate
      const quantities = new Map(last.lines.map((l) => [l.code, l.quantity]))
      const today = await priced(gate.customer, await store.productsByCode([...quantities.keys()]), quantities)
      if (!Array.isArray(today)) return today
      if (last.lines.some((l) => today.find((p) => p.code === l.code)?.netPrice !== l.netPrice)) {
        return { code: 'price_changed', text: 'Cambió un precio desde la cotización. Cotiza otra vez y muestra el total nuevo.' }
      }

      if (!writes) {
        if (!(await store.claim(last.id, 'review'))) return { code: 'already', order: last, text: 'Ese pedido ya está recibido. No lo repitas.' }
        await store.alert(`Pedido ${last.reference} por validar: neto ${money(last.netTotal)}`)
        return {
          code: 'received',
          order: { ...last, status: 'review' },
          text: `Pedido ${last.reference} recibido. El equipo lo valida y confirma el despacho. No digas que ya está ingresado ni des fecha de entrega.`,
        }
      }

      if (!(await store.claim(last.id, 'sending'))) return { code: 'already', order: last, text: 'Ese pedido ya se está ingresando. No lo repitas.' }
      try {
        const { number } = await erp.create({ reference: last.reference, customerCode: last.customerCode, lines: last.lines })
        await store.settle(last.id, 'created', { number })
        return { code: 'created', order: { ...last, status: 'created', number }, text: `Pedido ingresado con el número ${number}. Dáselo a la persona.` }
      } catch (err) {
        const no = err instanceof ErpError && err.kind === 'rejected'
        const status = no ? 'rejected' : 'unknown'
        const message = err instanceof Error ? err.message : String(err)
        await store.settle(last.id, status, { error: message })
        await store.alert(
          no
            ? `El ERP no aceptó el pedido ${last.reference}: ${message}`
            : `Revisar en el ERP si existe el pedido ${last.reference} antes de repetirlo: no hubo una respuesta clara (${message})`,
        )
        return {
          code: no ? 'rejected' : 'erp_down',
          order: { ...last, status },
          text: `El pedido ${last.reference} no quedó confirmado. No digas que está ingresado. ${PERSON}`,
        }
      }
    },
  }
}

export type OrderDesk = ReturnType<typeof createDesk>
