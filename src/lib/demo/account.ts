import type { SupabaseClient } from '@supabase/supabase-js'

import type { SendMessageParams, SendMessageResult } from '@/lib/whatsapp/send-message'

/**
 * The made-up business an account shows; null for a real one.
 * Throws when it can't be read: a demo must never pass for a real account.
 */
export async function demoWorldOf(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data, error } = await db.from('accounts').select('demo_world').eq('id', accountId).single()
  if (error) throw new Error(`accounts: ${error.message}`)
  return data.demo_world
}

/** What the team writes in a demo stays in its chat and goes nowhere. */
export async function saveDemoMessage(db: SupabaseClient, m: SendMessageParams): Promise<SendMessageResult> {
  const whatsappMessageId = `demo-${crypto.randomUUID()}`
  const text = m.interactivePayload?.body ?? m.contentText ?? null
  const { data, error } = await db
    .from('messages')
    .insert({
      conversation_id: m.conversationId,
      sender_type: 'agent',
      sender_id: m.senderId ?? null,
      content_type: m.messageType,
      content_text: text,
      media_url: m.mediaUrl || null,
      template_name: m.templateName || null,
      interactive_payload: m.interactivePayload ?? null,
      message_id: whatsappMessageId,
      status: 'sent',
      reply_to_message_id: m.replyToMessageId || null,
    })
    .select('id')
    .single()
  if (error) throw new Error(`messages: ${error.message}`)
  const now = new Date().toISOString()
  await db
    .from('conversations')
    .update({ last_message_text: text ?? `[${m.messageType}]`, last_message_at: now, updated_at: now })
    .eq('id', m.conversationId)
  return { messageId: data.id, whatsappMessageId }
}
