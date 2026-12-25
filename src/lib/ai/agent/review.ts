import { AGENT_SILENT_SENTINEL } from './defaults'
import { ORDER_TOOL_NAMES } from './order-tools'
import { AGENT_TOOL_NAMES } from './tools'
import { VISIT_TOOL_NAME } from './visit-tools'
import type { AgentMessage } from './anthropic'
import { isTextBlock } from './anthropic'

// ============================================================
// A second look at a reply before the client gets it. Plain checks, no
// model call: only a reply that fails one is written again.
// ============================================================

export interface ReplyReview {
  /** What to fix, in words the model can act on. Empty = send it. */
  fix: string[]
  /** It shows our insides; if a rewrite doesn't cure it, it must not go out. */
  block: boolean
}

const words = (text: string) =>
  new Set(text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) ?? [])

/** Nearly the same message: 8 of every 10 words are shared. */
export function sameMessage(a: string, b: string): boolean {
  const x = words(a)
  const y = words(b)
  if (x.size < 4 || y.size < 4) return false
  const shared = [...x].filter((w) => y.has(w)).length
  return shared / (x.size + y.size - shared) >= 0.8
}

const MONEY =
  /(?:us\$|usd|clp|uf|\$)\s*(\d[\d.,]*)|(\d[\d.,]*)\s*(?:usd|clp|uf\b|d[oó]lares|pesos|%)/gi
const digits = (n: string) => n.replace(/[.,]+$/, '').replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')

/** Prices and percentages in `reply` that no source mentions. */
export function unsourcedFigures(reply: string, sources: string): string[] {
  const known = new Set((sources.match(/\d[\d.,]*/g) ?? []).map(digits))
  return [...reply.matchAll(MONEY)].filter((m) => !known.has(digits(m[1] ?? m[2]))).map((m) => m[0].trim())
}

/** `sources`: what we know or said ourselves, never what the person wrote: a price they typed is not ours. */
export function reviewReply(reply: string, sent: string[], sources: string): ReplyReview {
  const fix: string[] = []
  const block =
    /\{\{.*?\}\}|\[(?:nombre|empresa|producto|fecha|completar)[^\]]*\]/i.test(reply) ||
    [...AGENT_TOOL_NAMES, ...ORDER_TOOL_NAMES, VISIT_TOOL_NAME, AGENT_SILENT_SENTINEL].some((name) => reply.includes(name)) ||
    /\b(?:la|tu|su) ficha (?:de|interna)\b|base de conocimiento/i.test(reply)
  if (block) fix.push('muestra algo interno (una herramienta, la ficha o un espacio sin completar). Quítalo')

  const figures = unsourcedFigures(reply, sources)
  if (figures.length) {
    fix.push(
      `da una cifra que no está en tu información: ${figures.join(', ')}. Quítala y di que el equipo lo confirma, salvo que la hayas calculado con datos que sí tienes. Si la escribió la persona, puedes nombrarla como suya, pero nunca confirmarla como precio o descuento`,
    )
  }
  if (sent.some((previous) => sameMessage(reply, previous))) {
    fix.push('repite casi igual un mensaje que ya enviaste. Di algo nuevo que responda a lo último que escribió')
  }
  if ((reply.match(/\?/g) ?? []).length > 2) fix.push('hace demasiadas preguntas. Deja solo la más importante')
  return { fix, block }
}

const textOf = (m: AgentMessage) => m.content.filter(isTextBlock).map((b) => b.text)

/** What the business already said on the thread. */
export const sentTexts = (messages: AgentMessage[]) =>
  messages.filter((m) => m.role === 'assistant').flatMap(textOf)

/** The thread plus the rejected draft and why, for the rewrite. */
export function withReview(messages: AgentMessage[], draft: string, fix: string[]): AgentMessage[] {
  return [
    ...messages,
    { role: 'assistant', content: [{ type: 'text', text: draft }] },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `(Revisión interna; la persona no vio tu borrador.) Tu borrador ${fix.join('. Además, ')}. Escribe solo el mensaje corregido, sin comentar esta revisión.`,
        },
      ],
    },
  ]
}
