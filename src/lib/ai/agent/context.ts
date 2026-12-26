import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from '../types'
import type {
  AgentContentBlock,
  AgentImageBlock,
  AgentMessage,
  AgentTextBlock,
} from './anthropic'
import {
  AGENT_CONTEXT_MESSAGES,
  AGENT_MAX_AUDIOS_PER_TURN,
  AGENT_MAX_IMAGES_PER_TURN,
  AGENT_TEAM_LABEL,
  AGENT_TEAM_LABEL_ALIASES,
} from './defaults'
import {
  isReadableImageType,
  isStickerType,
  type AgentImageLoader,
} from './media'

// ============================================================
// The transcript the sales agent reads.
//
// Unlike the auto-reply context (text messages only), the agent sees
// every message: a voice note or a photo is something it has to react
// to ("can you type that?"), and a teammate's answer is something it
// must not contradict. Media is described in a line; the photos the
// customer has just sent are attached as well, so the model can read a
// screenshot instead of asking for it to be typed out.
// ============================================================

export interface AgentDbMessage {
  id?: string
  message_id?: string | null
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string | null
  content_text: string | null
  template_name?: string | null
  /** Where the attachment lives (`/api/media/...` or Meta's proxy). */
  media_url?: string | null
  /** Meta's MIME type for the attachment. */
  media_type?: string | null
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
      // WhatsApp delivers stickers as WebP images.
      return isStickerType(m.media_type)
        ? '[El cliente envió un sticker]'
        : withCaption('[El cliente envió una imagen]')
    case 'audio':
      // The words are there once the note has been transcribed.
      return withCaption('[El cliente envió un audio de voz]')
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
 * The photos worth showing the model: the ones in the customer's newest
 * burst — everything after the last message the business sent — newest
 * first, up to the per-turn limit. Older photos were already answered
 * and stay a description.
 */
export function pendingImageRows(
  rows: AgentDbMessage[],
  limit: number = AGENT_MAX_IMAGES_PER_TURN,
): AgentDbMessage[] {
  const picked: AgentDbMessage[] = []
  for (let i = rows.length - 1; i >= 0 && picked.length < limit; i--) {
    const row = rows[i]
    if (row.sender_type !== 'customer') break
    if (
      row.content_type === 'image' &&
      row.media_url &&
      isReadableImageType(row.media_type)
    ) {
      picked.push(row)
    }
  }
  return picked.reverse()
}

/** The customer's newest voice notes that nobody has transcribed yet. */
export function pendingAudioRows(rows: AgentDbMessage[]): AgentDbMessage[] {
  const picked: AgentDbMessage[] = []
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    if (row.sender_type !== 'customer' || picked.length >= AGENT_MAX_AUDIOS_PER_TURN) break
    if (row.content_type === 'audio' && row.media_url && !row.content_text?.trim()) {
      picked.push(row)
    }
  }
  return picked
}

/**
 * Turn stored rows (oldest first) into alternating Anthropic turns that
 * start on the customer. Consecutive messages from the same side become
 * one turn with several blocks. A row found in `images` gets its photo
 * attached ahead of its description.
 */
export function toAgentMessages(
  rows: AgentDbMessage[],
  images?: ReadonlyMap<AgentDbMessage, AgentImageBlock>,
): AgentMessage[] {
  const out: AgentMessage[] = []
  for (const row of rows) {
    const isCustomer = row.sender_type === 'customer'
    const text = isCustomer
      ? describeCustomerMessage(row)
      : describeBusinessMessage(row)
    if (!text) continue
    const role = isCustomer ? 'user' : 'assistant'
    const blocks: AgentContentBlock[] = []
    const image = isCustomer ? images?.get(row) : undefined
    if (image) blocks.push(image)
    blocks.push({ type: 'text', text } satisfies AgentTextBlock)
    const last = out[out.length - 1]
    if (last && last.role === role) last.content.push(...blocks)
    else out.push({ role, content: blocks })
  }
  while (out.length > 0 && out[0].role !== 'user') out.shift()
  return out
}

/** The same transcript with every photo taken back out. */
export function withoutImages(messages: AgentMessage[]): AgentMessage[] {
  return messages.map((m) => ({
    ...m,
    content: m.content.filter((b) => b.type !== 'image'),
  }))
}

/** True when at least one photo is attached to the transcript. */
export function hasImages(messages: AgentMessage[]): boolean {
  return messages.some((m) => m.content.some((b) => b.type === 'image'))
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

export interface BuildAgentMessagesOptions {
  limit?: number
  /** Fetches a photo's bytes. Omit to keep every photo a description. */
  loadImage?: AgentImageLoader
  /** Turns a voice note into words. Omit to keep it a description. */
  transcribe?: (row: AgentDbMessage) => Promise<string | null>
  /** WhatsApp's id of the message being answered: it reads last, even if a reply crossed with it. */
  answering?: string
}

/** Load the recent thread and shape it for the model. */
export async function buildAgentMessages(
  db: SupabaseClient,
  conversationId: string,
  options: BuildAgentMessagesOptions = {},
): Promise<AgentMessage[]> {
  const { limit = AGENT_CONTEXT_MESSAGES, loadImage, transcribe, answering } = options
  const { data, error } = await db
    .from('messages')
    .select(
      'id, message_id, sender_type, content_type, content_text, template_name, media_url, media_type',
    )
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  const rows = ((data ?? []) as AgentDbMessage[]).reverse()
  const asked = answering ? rows.findIndex((r) => r.message_id === answering) : -1
  if (asked >= 0) rows.push(...rows.splice(asked, 1))
  if (transcribe) {
    await Promise.all(
      pendingAudioRows(rows).map(async (row) => {
        row.content_text = (await transcribe(row)) ?? row.content_text
      }),
    )
  }
  if (!loadImage) return toAgentMessages(rows)

  const images = new Map<AgentDbMessage, AgentImageBlock>()
  await Promise.all(
    pendingImageRows(rows).map(async (row) => {
      // The loader never throws; a photo it can't fetch stays described.
      const block = await loadImage(row)
      if (block) images.set(row, block)
    }),
  )
  return toAgentMessages(rows, images)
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
