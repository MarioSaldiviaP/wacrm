// The order tools: only offered to accounts connected to an ERP. The
// rules live in `@/lib/erp/desk`; here is just what the model sees.
// Model-facing, so in Spanish like `./tools`.

import type { OrderDesk } from '@/lib/erp/desk'
import type { AgentToolDefinition, AgentToolInput } from './tools'

export const ORDER_TOOL_NAMES = ['buscar_producto', 'cotizar_pedido', 'confirmar_pedido'] as const
export type OrderToolName = (typeof ORDER_TOOL_NAMES)[number]

const ORDER_FAILED =
  'No se pudo revisar ahora. No des precios ni digas que el pedido quedó tomado; dile que el equipo se lo confirma.'

export const ORDER_TOOLS: AgentToolDefinition[] = [
  {
    name: 'buscar_producto',
    description:
      'Busca productos en el sistema de la empresa y devuelve código, precio neto de este cliente y stock. Úsala antes de decir cualquier precio o disponibilidad.',
    input_schema: {
      type: 'object',
      properties: { texto: { type: 'string', description: 'Un producto, en pocas palabras' } },
      required: ['texto'],
    },
  },
  {
    name: 'cotizar_pedido',
    description:
      'Arma el pedido completo con los códigos de buscar_producto y devuelve el total. Reemplaza la cotización anterior, así que incluye siempre todas las líneas. No envía nada.',
    input_schema: {
      type: 'object',
      properties: {
        lineas: {
          type: 'array',
          items: {
            type: 'object',
            properties: { codigo: { type: 'string' }, cantidad: { type: 'number', description: 'En la unidad que devolvió la búsqueda' } },
            required: ['codigo', 'cantidad'],
          },
        },
      },
      required: ['lineas'],
    },
  },
  {
    name: 'confirmar_pedido',
    description:
      'Toma el último pedido cotizado. Úsala solo cuando la persona ya vio el total y respondió que sí. Si pidió un cambio, cotiza de nuevo.',
    input_schema: { type: 'object', properties: {} },
  },
]

/** Each order tool, ready to run. One that fails never leaves a price standing. */
export const orderRunners = (desk: OrderDesk) =>
  Object.fromEntries(
    ORDER_TOOL_NAMES.map((name) => [
      name,
      (input: AgentToolInput) =>
        runOrderTool(desk, name, input).catch((err) => {
          console.error(`[ai agent] tool ${name} failed:`, err)
          return ORDER_FAILED
        }),
    ]),
  )

async function runOrderTool(desk: OrderDesk, name: OrderToolName, input: AgentToolInput): Promise<string> {
  if (name === 'buscar_producto') return (await desk.find(typeof input.texto === 'string' ? input.texto : '')).text
  if (name === 'confirmar_pedido') return (await desk.confirm()).text
  const lines = Array.isArray(input.lineas) ? input.lineas : []
  return (
    await desk.quote(
      lines.map((l) => ({ code: String((l as AgentToolInput)?.codigo ?? '').trim(), quantity: Number((l as AgentToolInput)?.cantidad) })),
    )
  ).text
}
