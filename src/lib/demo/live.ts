import type { SupabaseClient } from '@supabase/supabase-js'

import { createDesk, money, quantity, type DeskResult } from '@/lib/erp/desk'
import { memoryChat } from '@/lib/erp/memory'
import { phoneKey } from '@/lib/erp/phone'
import { createSapB1Adapter } from '@/lib/erp/sap-b1'
import { createSapSim, type SapSeed } from '@/lib/erp/sap-b1-sim'
import { alertTitle, fileOrder, newReference } from '@/lib/erp/store'
import type { ErpOrder, ErpProduct } from '@/lib/erp/types'
import { persistBotMessage } from '@/lib/whatsapp/engine-send'
import { demoCustomers, type DemoWorld } from './world'

// ============================================================
// Orders that come in while a demo is being watched.
//
// Only the words are written beforehand. Who is asking, what they pay, how
// much is left, whether it fits their credit and the number of the order
// come from the order desk of the real chats, which asks a SAP Business One
// that lives in memory through the real adapter. Nothing leaves the server.
// ============================================================

const PRICE_LIST = 3

/** The company of the demo, as its SAP would have it. */
function sapOf(world: DemoWorld, now: number): SapSeed {
  const { products, volume = [] } = world.erp!
  return {
    companyDb: 'DEMO', user: 'demo', password: crypto.randomUUID(), firstDocNum: 20418, now: () => now,
    items: products.map(([code, name, unit, net, stock]) => ({ code, name, unit, prices: { [PRICE_LIST]: net }, stock: { '01': stock } })),
    partners: demoCustomers(world).map(({ company, phone, erp }) => ({
      code: erp.code, name: company, phone, priceList: PRICE_LIST, creditLimit: erp.credit?.limit, balance: erp.credit?.used,
      special: volume.map(([item, from, price]) => ({ item, from, price })),
    })),
  }
}

/** One message of the chat, and what came with it. */
export interface Beat {
  phone: string
  /** c: the customer · b: the assistant. */
  who: 'c' | 'b'
  text: string
  /** The order, as this message leaves it. */
  order?: ErpOrder
  /** What the team is told. */
  alert?: { title: string; body: string }
}

const plain = (name: string) => name[0].toLowerCase() + name.slice(1)

/** What the assistant says to each answer of the desk. */
function answer({ code, products = [], order }: DeskResult, name: string, listed: ErpProduct[]): string {
  if (code === 'no_stock') {
    const left = products.map((p) => `de ${plain(p.name)} me quedan ${quantity(p.stock!)} ${p.unit}`).join(' y ')
    return `Hola ${name}, ${left}. Lo demás está completo. ¿Te sirve así?`
  }
  if (code === 'quoted') {
    const cheaper = order!.lines.some((l) => l.netPrice < listed.find((p) => p.code === l.code)!.netPrice)
    return [
      `Queda así, ${name}:`,
      ...order!.lines.map((l) => `${quantity(l.quantity)} ${l.unit} de ${plain(l.name)}, a ${money(l.netPrice)}`),
      `Total ${money(order!.netTotal)} más IVA${cheaper ? ', con tu precio por cantidad' : ''}.`,
      '¿Lo confirmo?',
    ].join('\n')
  }
  if (code === 'created') return `Listo, ${name}. Tu pedido quedó ingresado con el número ${order!.number}. El equipo coordina contigo la entrega.`
  if (code === 'rejected') return `${name}, lo reviso con el equipo y te confirmo por aquí.`
  throw new Error(`demo order: nothing to say to «${code}»`)
}

/** The whole scene, asked to a SAP that starts from the world. */
export async function playOrders(world: DemoWorld, now = Date.now()) {
  const seed = sapOf(world, now)
  const erp = createSapB1Adapter('https://sap.invalid', seed.password, { companyDb: seed.companyDb, user: seed.user, priceList: PRICE_LIST }, createSapSim(seed).fetcher)
  const people = new Map(demoCustomers(world).map((c) => [c.name, c]))
  const known = await erp.customers()
  const chats = new Map<string, { memory: ReturnType<typeof memoryChat>; desk: ReturnType<typeof createDesk>; products: ErpProduct[] }>()
  const beats: Beat[] = []

  for (const { who, says, wants } of world.live ?? []) {
    const { phone } = people.get(who)!
    const { products, priceList } = await erp.catalog()
    if (!chats.has(who)) {
      // Recognised by their phone, as in a real chat.
      const customer = known.find((c) => c.phone === phoneKey(phone)) ?? null
      const shelf: ErpProduct[] = []
      const memory = memoryChat({ customer, products: shelf, priceList, now: () => now, reference: newReference })
      chats.set(who, { memory, desk: createDesk(memory.store, erp, { writes: true, now: () => now }), products: shelf })
    }
    const chat = chats.get(who)!
    chat.products.splice(0, Infinity, ...products)
    const alerted = chat.memory.alerts.length
    chat.memory.heard()
    const result = wants ? await chat.desk.quote(wants.map(([code, n]) => ({ code, quantity: n }))) : await chat.desk.confirm()
    const [body] = chat.memory.alerts.slice(alerted)
    beats.push(
      { phone, who: 'c', text: says },
      {
        phone, who: 'b', text: answer(result, who.split(' ')[0], products),
        ...(result.order && { order: { ...chat.memory.orders.at(-1)! } }),
        ...(body && { alert: { title: alertTitle(who), body } }),
      },
    )
  }
  return { beats, erp }
}

// Time to read what was just said, and what the ERP shows beside it.
const PAUSE_MS = { first: 4000, c: 3800, b: 2600 }
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/**
 * Gets the scene ready for a demo that was just filled. `chat` is where it
 * starts and `play` writes it, at the pace of a conversation.
 */
export async function prepareLive(db: SupabaseClient, accountId: string, userId: string, world: DemoWorld, pause = wait) {
  const { beats } = await playOrders(world)
  const { data, error } = await db
    .from('contacts')
    .select('id, phone, conversations(id)')
    .eq('account_id', accountId)
    .in('phone', beats.map((b) => b.phone))
  if (error) throw new Error(`contacts: ${error.message}`)
  const chats = new Map((data ?? []).map((c) => [c.phone as string, { contact_id: c.id as string, conversation_id: c.conversations[0].id as string }]))

  const play = async () => {
    try {
      for (const [i, beat] of beats.entries()) {
        await pause(PAUSE_MS[i ? beat.who : 'first'])
        await write(db, { account_id: accountId, ...chats.get(beat.phone)! }, userId, beat)
      }
    } catch (err) {
      // The demo was loaded again: these chats are gone, and so is the scene.
      console.warn('[demo live]', err instanceof Error ? err.message : err)
    }
  }
  return { chat: chats.get(beats[0].phone)!.conversation_id, play }
}

async function write(db: SupabaseClient, mine: { account_id: string; contact_id: string; conversation_id: string }, userId: string, { who, text, order, alert }: Beat) {
  const { account_id: accountId, conversation_id: conversationId } = mine
  const row = { content_type: 'text', content_text: text, message_id: `demo-${crypto.randomUUID()}` }
  const must = ({ error }: { error: { message: string } | null }) => {
    if (error) throw new Error(error.message)
  }
  if (who === 'c') {
    must(await db.from('messages').insert({ ...row, conversation_id: conversationId, sender_type: 'customer', status: 'delivered' }))
    const now = new Date().toISOString()
    must(await db.from('conversations').update({ status: 'open', unread_count: 1, last_message_text: text, last_message_at: now, updated_at: now }).eq('id', conversationId))
    return
  }
  // The order goes first: the message is what makes the screens look again.
  if (order) {
    const { reference, status, customerCode, lines, netTotal, number, error } = order
    must(await db.from('erp_orders').upsert(
      { ...mine, provider: 'sap_b1', reference, status, customer_code: customerCode, lines, net_total: netTotal, number, error, updated_at: new Date().toISOString() },
      { onConflict: 'reference' },
    ))
    if (status === 'created') await fileOrder(db, accountId, mine.contact_id, number!, lines)
  }
  await persistBotMessage(db, { accountId, conversationId, lastMessageText: text, row: { ...row, ai_generated: true, status: 'read' } })
  // Answered: there is nothing left to read.
  must(await db.from('conversations').update({ unread_count: 0 }).eq('id', conversationId))
  if (alert) must(await db.from('notifications').insert({ ...mine, ...alert, user_id: userId, type: 'ai_agent_handoff' }))
}
