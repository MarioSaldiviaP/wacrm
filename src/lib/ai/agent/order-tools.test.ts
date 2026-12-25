import { afterEach, expect, it, vi } from 'vitest'
import { createDesk } from '@/lib/erp/desk'
import { memoryChat, memoryErp } from '@/lib/erp/memory'
import { ORDER_TOOLS, orderRunners } from './order-tools'
import { runAgentTurn } from './run'

afterEach(() => vi.unstubAllGlobals())

it('the agent loop reaches the order desk, and only when there is one', async () => {
  const products = [{ code: 'LON', name: 'Longaniza', unit: 'kg', netPrice: 5490, stock: 40 }]
  const chat = memoryChat({ customer: { code: 'C1', name: 'Uno', taxId: null, phone: null, priceLists: [] }, products, priceList: null })
  const desk = createDesk(chat.store, memoryErp(products))
  const sent: string[] = []
  const script = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'cotizar_pedido', input: { lineas: [{ codigo: 'LON', cantidad: 10 }] } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Son $54.900 neto. ¿Lo confirmas?' }] },
  ]
  let i = 0
  vi.stubGlobal('fetch', async (_: string, init: { body: string }) => {
    sent.push(init.body)
    return new Response(JSON.stringify({ ...script[i++ % 2], usage: {} }), { status: 200 })
  })
  const turn = (connected: boolean) =>
    runAgentTurn({
      apiKey: 'k', model: 'm', system: [{ type: 'text', text: 's' }], timeoutMs: 1000, tools: ORDER_TOOLS,
      messages: [{ role: 'user', content: [{ type: 'text', text: '10 kilos de longaniza' }] }],
      executeTool: async () => '',
      extra: connected ? orderRunners(desk) : undefined,
    })
  expect((await turn(true)).reply).toContain('54.900')
  expect(sent[1]).toContain('$54.900')
  expect(chat.orders[0].netTotal).toBe(54900)
  await turn(false)
  expect(sent[3]).toContain('Herramienta desconocida')
})
