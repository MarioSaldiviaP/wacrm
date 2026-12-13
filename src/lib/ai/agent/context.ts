import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from '../types'
import type { AgentMessage, AgentTextBlock } from './anthropic'
import {
  AGENT_CONTEXT_MESSAGES,
  AGENT_TEAM_LABEL,
  AGENT_TEAM_LABEL_ALIASES,
} from './defaults'

// ============================================================
// The transcript the sales agent reads.
//
// Unlike the auto-reply context (text messages only), the agent sees
// every message: a voice note or a photo is something it has to react
// to ("can you type that?"), and a teammate's answer is something it
// must not contradict. Media is described, not attached.
// ============================================================

export interface AgentDbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string | null
  content_text: string | null
  template_name?: string | null
}

/** Every spelling of the team label, as a pattern customers can't fake. */
const TEAM_LABEL_PATTERN = new RegExp(
  [AGENT_TEAM_LABEL, ...AGENT_TEAM_LABEL_ALIASES]
    .map((label) => label.replace(/^\[|\]$/g, '').trim())
    .map((inner) => inner.split(/\s+/).map(escapeRegExp).join('\\s+'))
    .map((inner) => `[\\[(【]\\s*${inner}\\s*[\\])】]?`)
    .join('|'),
  'gi',
)

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The team label marks a message as coming from a person on the team,
 * and the script tells the model to defer to it. A customer typing the
 * label must not get that deference.
 */
export function stripTeamLabel(text: string): string {
  return text.replace(
    TEAM_LABEL_PATTERN,
    '(el cliente escribió una marca no válida)',
  )
}

/** What the model reads for one customer message, or null to skip it. */
export function describeCustomerMessage(m: AgentDbMessage): string | null {
  const text = (m.content_text ?? '').trim()
  const withCaption = (label: string) =>
    text ? `${label} ${stripTeamLabel(text)}` : label

  switch (m.content_type) {
    case 'image':
      return withCaption('[El cliente envió una imagen]')
    case 'audio':
      return '[El cliente envió un audio de voz]'
    case 'video':
      return withCaption('[El cliente envió un video]')
    case 'document':
      return withCaption('[El cliente envió un documento]')
    case 'location':
      return withCaption('[El cliente envió una ubicación]')
    default:
      // text, interactive (the tapped option's title) and anything else
      // that carries words. Nothing to say → nothing to react to.
      return text ? stripTeamLabel(text) : null
  }
}

/** What the model reads for one message the business sent. */
export function describeBusinessMessage(m: AgentDbMessage): string | null {
  const text = (m.content_text ?? '').trim()
  let body: string | null
  switch (m.content_type) {
    case 'template':
      body = text
        ? `[Plantilla enviada] ${text}`
        : `[Plantilla enviada${m.template_name ? `: ${m.template_name}` : ''}]`
      break
    case 'image':
    case 'audio':
    case 'video':
    case 'document':
      body = text ? `[Archivo enviado] ${text}` : '[Archivo enviado]'
      break
    default:
      body = text || null
  }
  if (!body) return null
  return m.sender_type === 'agent' ? `${AGENT_TEAM_LABEL} ${body}` : body
}

/**
 * Turn stored rows (oldest first) into alternating Anthropic turns that
 * start on the customer. Consecutive messages from the same side become
 * one turn with several text blocks.
 */
export function toAgentMessages(rows: AgentDbMessage[]): AgentMessage[] {
  const out: AgentMessage[] = []
  for (const row of rows) {
    const isCustomer = row.sender_type === 'customer'
    const text = isCustomer
      ? describeCustomerMessage(row)
      : describeBusinessMessage(row)
    if (!text) continue
    const role = isCustomer ? 'user' : 'assistant'
    const block: AgentTextBlock = { type: 'text', text }
    const last = out[out.length - 1]
    if (last && last.role === role) last.content.push(block)
    else out.push({ role, content: [block] })
  }
  while (out.length > 0 && out[0].role !== 'user') out.shift()
  return out
}

/** The Playground's plain transcript, in the same shape. */
export function chatToAgentMessages(messages: ChatMessage[]): AgentMessage[] {
  return toAgentMessages(
    messages.map((m) => ({
      sender_type: m.role === 'user' ? 'customer' : 'bot',
      content_type: 'text',
      content_text: m.content,
    })),
  )
}

/** Load the recent thread and shape it for the model. */
export async function buildAgentMessages(
  db: SupabaseClient,
  conversationId: string,
  limit: number = AGENT_CONTEXT_MESSAGES,
): Promise<AgentMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_type, content_text, template_name')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return toAgentMessages(((data ?? []) as AgentDbMessage[]).reverse())
}

/** The customer's most recent words — the knowledge-base query. */
export function latestCustomerText(messages: AgentMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'user') continue
    const text = m.content
      .filter((b): b is AgentTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (text) return text
  }
  return ''
}
