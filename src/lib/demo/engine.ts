import { createDesk, money, quantity, searchable, searchWords, type DeskResult, type OrderDesk } from '@/lib/erp/desk'
import { memoryChat, memoryErp, type MemoryChat } from '@/lib/erp/memory'
import type { ErpOrder, ErpProduct } from '@/lib/erp/types'
import { DEMO_WORLDS, type DemoShop, type DemoViewId } from './worlds'

// ============================================================
// The demo company at work, in memory.
//
// What the customer means is read with plain rules instead of a model,
// so the demo needs no key and always behaves the same. Everything after
// that (price, stock, quote, confirmation, order) is `@/lib/erp/desk`,
// the same code the live agent uses. Nothing leaves the browser.
// ============================================================

export type ShopStatus = 'pendiente' | 'contactado' | 'por_validar' | 'en_erp' | 'no_compra' | 'persona'

export interface DemoMessage {
  from: 'cliente' | 'agente'
  text: string
  at: number
}

export interface DemoRow extends DemoShop {
  status: ShopStatus
  reason: string | null
  messages: DemoMessage[]
  order: ErpOrder | null
  typing: boolean
}

export interface DemoState {
  rows: DemoRow[]
  products: ErpProduct[]
  alerts: { shop: string; name: string; text: string; at: number }[]
  /** Orders go straight into the ERP; off = a person validates each. */
  writes: boolean
  covering: boolean
}

const NUMBERS: Record<string, number> = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, diez: 10, doce: 12, veinte: 20 }
const REASONS: [RegExp, string][] = [
  [/caro|precio|mayorista|barato/, 'Precio'],
  [/queda|tengo|mercaderia|stock/, 'Todavía tiene stock'],
  [/otro proveedor|competencia|le compro a/, 'Compra a otro'],
]

/** "10 kilos de salchicha y 6 de butifarra" → what and how much of each. */
export function readOrder(text: string): { quantity: number; what: string }[] {
  return text
    .split(/,(?!\d)|;|\n|\s+y\s+|\s+m[aá]s\s+/i)
    .flatMap((part) => {
      const m = /(\d+(?:[.,]\d+)?)\s*(.*)/.exec(part) ?? new RegExp(`\\b(${Object.keys(NUMBERS).join('|')})\\s+(.+)`, 'i').exec(part)
      if (!m) return []
      const n = NUMBERS[m[1].toLowerCase()] ?? Number(m[1].replace(',', '.'))
      return m[2].trim() ? [{ quantity: n, what: m[2] }] : []
    })
}

interface Thread {
  chat: MemoryChat
  desk: OrderDesk
  /** Waiting for the customer to say which product they meant. */
  asking: { quantity: number; options: ErpProduct[]; rest: { code: string; quantity: number }[] } | null
  offered: boolean
  askedWhy: boolean
}

export function createDemo(
  view: DemoViewId,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  company = DEMO_WORLDS[view].company,
) {
  const world = { ...DEMO_WORLDS[view], company }
  const products = world.products.map((p) => ({ ...p }))
  const erp = memoryErp(products)
  const listeners = new Set<() => void>()
  const threads = new Map<string, Thread>()
  let references = 7310

  let state: DemoState = {
    products,
    alerts: [],
    writes: false,
    covering: false,
    rows: world.shops.map((s) => ({ ...s, status: 'pendiente', reason: null, messages: [], order: null, typing: false })),
  }
  const set = (patch: Partial<DemoState>) => {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  }
  const row = (id: string) => state.rows.find((r) => r.id === id)!
  const edit = (id: string, patch: Partial<DemoRow>) => set({ rows: state.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  const alert = (id: string, text: string) => set({ alerts: [{ shop: id, name: row(id).name, text, at: Date.now() }, ...state.alerts] })
  const write = (id: string, from: DemoMessage['from'], text: string) => edit(id, { messages: [...row(id).messages, { from, text, at: Date.now() }] })

  function thread(id: string): Thread {
    let t = threads.get(id)
    if (!t) {
      const shop = row(id)
      const chat = memoryChat({
        customer: { code: shop.id, name: shop.name, taxId: null, phone: null, priceLists: [world.priceList] },
        products,
        priceList: world.priceList,
        reference: () => `PW-${++references}`,
      })
      const heard = chat.store.alert
      chat.store.alert = async (reason) => {
        await heard(reason)
        alert(id, reason)
      }
      t = { chat, desk: null!, asking: null, offered: false, askedWhy: false }
      threads.set(id, t)
    }
    t.desk = createDesk(t.chat.store, erp, { writes: state.writes })
    return t
  }

  const person = (id: string, why: string, reply: string) => {
    alert(id, why)
    edit(id, { status: 'persona', reason: why })
    return reply
  }

  function quoteText(id: string, r: DeskResult): string {
    if (r.code === 'quoted' && r.order) {
      const { lines, netTotal } = r.order
      edit(id, { status: 'contactado', reason: null })
      const byWeight = lines.some((l) => l.unit === 'kg')
      return [
        ...lines.map((l) => `• ${quantity(l.quantity)} ${l.unit === 'unidad' ? '×' : l.unit} ${l.name}: ${money(l.netPrice * l.quantity)}`),
        `Total neto ${money(netTotal)}, más impuestos.`,
        ...(byWeight ? ['Lo que va por kilo se ajusta al peso despachado.'] : []),
        '¿Lo confirmo?',
      ].join('\n')
    }
    if (r.code === 'no_stock') return r.products!.map((p) => `De ${p.name} me quedan ${quantity(p.stock!)} ${p.unit}.`).join('\n') + '\n¿Cuánto te anoto?'
    if (r.code === 'pending') return 'Tu pedido anterior está en revisión. Una persona del equipo te confirma.'
    return person(id, 'Pedido que no se pudo cotizar', 'Lo reviso con el equipo y te confirmamos por aquí.')
  }

  async function quote(id: string, items: { code: string; quantity: number }[]) {
    return quoteText(id, await thread(id).desk.quote(items))
  }

  async function answer(id: string, text: string): Promise<string> {
    const t = thread(id)
    const shop = row(id)
    const said = searchable(text)
    const last = await t.chat.store.lastOrder()
    const open = last?.status === 'quoted' ? last : null

    if (/no me escrib|dar de baja|darme de baja/.test(said)) {
      edit(id, { permission: false, status: 'no_compra', reason: 'Pidió no recibir mensajes' })
      return 'Listo, no te escribimos más.'
    }
    if (/reclamo|mal estado|vencid|malo\b/.test(said)) return person(id, 'Reclamo', 'Lamento lo que pasó. Ya avisé a una persona del equipo para que lo vea contigo.')
    if (/vendedor/.test(said)) return person(id, 'Prefiere al vendedor', 'Claro. Le aviso para que coordine contigo la visita.')

    // One order per store and week in the demo: what comes after it is the team's.
    if ((last?.status === 'review' || last?.status === 'created') && /\d|siempre|agreg|quiero|mandame/.test(said)) {
      alert(id, `Quiere cambiar el pedido ${last.reference}`)
      return `Ya tengo tu pedido ${last.reference}. Le aviso al equipo para que lo cambie contigo.`
    }

    if (t.asking) {
      const { options, quantity: n, rest } = t.asking
      const picked = options.filter((p) => searchWords(text).some((w) => searchable(p.name).includes(w)))
      if (picked.length === 1) {
        t.asking = null
        return quote(id, [...rest, { code: picked[0].code, quantity: n }])
      }
    }

    // A number in a question about something else is not an order.
    const wanted = /cred|dia|plazo|cheque|factura|despach/.test(said) ? [] : readOrder(text)
    if (wanted.length) {
      const items: { code: string; quantity: number }[] = []
      let asking: Thread['asking'] = null
      for (const w of wanted) {
        const { products: found } = await t.desk.find(w.what)
        if (!found?.length) return `No encontré «${w.what.replace(/^de\s+/i, '')}». ¿Cómo lo conoces?`
        if (found.length > 1) asking = { quantity: w.quantity, options: found, rest: items }
        else items.push({ code: found[0].code, quantity: w.quantity })
      }
      // "Agrega 3 de queso" changes the open quote; anything else replaces it.
      if (open && /agreg|sum[ae]|tambien|mejor|cambi/.test(said)) {
        const adds = /agreg|sum[ae]|tambien/.test(said)
        for (const l of open.lines) {
          const same = items.find((i) => i.code === l.code)
          if (!same) items.push(l)
          else if (adds) same.quantity += l.quantity
        }
      }
      if (asking) {
        t.asking = asking
        return `Tengo estos:\n${asking.options.map((p) => `• ${p.name}: ${money(p.netPrice)} por ${p.unit}`).join('\n')}\n¿Cuál te anoto?`
      }
      return quote(id, items)
    }

    if (/lo de siempre|lo mismo|mismo pedido/.test(said)) return quote(id, shop.usual.map(([code, n]) => ({ code, quantity: n })))

    if (/^(si|ya|dale|ok|listo|perfecto|bueno|confirm)/.test(said)) {
      if (!open) {
        if (last?.status === 'review' || last?.status === 'created') return 'Tu pedido ya está recibido.'
        return t.offered ? quote(id, shop.usual.map(([code, n]) => ({ code, quantity: n }))) : '¿Qué te anoto?'
      }
      const r = await t.desk.confirm()
      if (r.code === 'received' && r.order) {
        edit(id, { status: 'por_validar', reason: null })
        return `Recibido, pedido ${r.order.reference}. El equipo lo valida y te confirma el despacho.`
      }
      if (r.code === 'created' && r.order) {
        take(r.order)
        edit(id, { status: 'en_erp', reason: null })
        return `Listo, tu pedido quedó ingresado con el número ${r.order.number}.`
      }
      return quoteText(id, r)
    }

    if (/^no\b|no gracias|no quiero|caro|queda|tengo|otro proveedor/.test(said) || t.askedWhy) {
      const reason = REASONS.find(([re]) => re.test(said))?.[1] ?? (t.askedWhy ? text.trim() : null)
      if (!reason) {
        t.askedWhy = true
        return 'Entiendo. ¿Es por precio, todavía te queda o compras en otro lado?'
      }
      t.askedWhy = false
      edit(id, { status: 'no_compra', reason })
      return reason === 'Precio' ? 'Gracias por decírmelo. Se lo paso al equipo.' : 'Perfecto, te escribo la próxima semana.'
    }

    if (/cuanto|precio|valor|tienen|hay|stock/.test(said)) {
      const words = said.replace(/\b(cuanto|cuesta|vale|precio|valor|tienen|tienes|hay|stock|que|es|esta)\b/g, ' ')
      const { products: found } = await t.desk.find(words)
      if (found?.length) return found.map((p) => `${p.name}: ${money(p.netPrice)} neto por ${p.unit}, quedan ${quantity(p.stock ?? 0)}.`).join('\n') + '\n¿Cuánto te anoto?'
    }
    return person(id, `Pregunta: ${text.trim().slice(0, 80)}`, 'Eso lo ve una persona del equipo. Ya le avisé para que te responda por aquí.')
  }

  /** An order that went in takes its units off the shelf. */
  function take(order: ErpOrder) {
    for (const l of order.lines) {
      const p = products.find((x) => x.code === l.code)
      if (p?.stock != null) p.stock = Math.max(0, p.stock - l.quantity)
    }
    set({ products: products.map((p) => ({ ...p })) })
  }

  const syncOrder = async (id: string) => edit(id, { order: { ...(await thread(id).chat.store.lastOrder())! } })

  async function open(id: string) {
    const shop = row(id)
    if (shop.messages.length || !shop.permission) return
    thread(id).offered = true
    const usual = shop.usual.map(([code]) => products.find((p) => p.code === code)!.name)
    write(id, 'agente', `Hola ${shop.owner}, te escribe el asistente de ${world.company}. Esta semana no alcanzamos a pasar por ${shop.name}. ¿Te repito lo de siempre? ${usual.join(', ')}.`)
    edit(id, { status: 'contactado' })
  }

  async function say(id: string, text: string) {
    if (!text.trim() || row(id).typing) return
    write(id, 'cliente', text.trim())
    thread(id).chat.heard()
    edit(id, { typing: true })
    await pause(650)
    const reply = await answer(id, text)
    edit(id, { typing: false })
    write(id, 'agente', reply)
    if (thread(id).chat.orders.length) await syncOrder(id)
  }

  /** The supervisor's click: the order goes into the ERP, once. */
  async function validate(id: string) {
    const { chat } = thread(id)
    const order = chat.orders.find((o) => o.status === 'review')
    if (!order) return
    order.status = 'sending'
    const { number } = await erp.create({ reference: order.reference, customerCode: order.customerCode, lines: order.lines })
    await chat.store.settle(order.id, 'created', { number })
    take(order)
    write(id, 'agente', `Tu pedido quedó confirmado con el número ${number}.`)
    edit(id, { status: 'en_erp' })
    await syncOrder(id)
  }

  return {
    world,
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    get: () => state,
    open,
    say,
    validate,
    setWrites: (writes: boolean) => set({ writes }),
    /** Writes to every store that allowed it and wasn't written to yet. */
    async cover() {
      if (state.covering) return
      set({ covering: true })
      for (const { id } of state.rows) {
        if (!row(id).permission || row(id).messages.length) continue
        await open(id)
        await pause(350)
        for (const text of row(id).says) await say(id, text)
      }
      set({ covering: false })
    },
  }
}

export type Demo = ReturnType<typeof createDemo>

export function totals({ rows }: DemoState) {
  const ordered = rows.filter((r) => r.status === 'por_validar' || r.status === 'en_erp')
  return {
    contacted: rows.filter((r) => r.messages.length).length,
    orders: ordered.length,
    net: ordered.reduce((s, r) => s + (r.order?.netTotal ?? 0), 0),
    toValidate: rows.filter((r) => r.status === 'por_validar').length,
    person: rows.filter((r) => r.status === 'persona').length,
    atRisk: rows.reduce((s, r) => s + r.monthly, 0),
  }
}
