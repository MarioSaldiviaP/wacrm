import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAiConfig } from '@/lib/ai/config'
import { isDemoContact } from '@/lib/contacts/demo-chat'
import { flagUnanswered } from './execute'

/**
 * Meta accepted one of the agent's replies and later reported it could
 * not deliver it. The customer got nothing and the send itself did not
 * throw, so this status is the only place the team can learn about it.
 *
 * Only the agent's own replies: a person sees the failed mark on what
 * they sent, and broadcasts have their own report. Never throws.
 */
export async function alertFailedAgentReply(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; wamid: string },
): Promise<void> {
  const { accountId, conversationId, wamid } = args
  try {
    const { data: message } = await db
      .from('messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .eq('message_id', wamid)
      .eq('ai_generated', true)
      .eq('status', 'failed')
      .maybeSingle()
    if (!message) return
    const { data: conversation } = await db
      .from('conversations')
      .select('contact_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!conversation?.contact_id) return
    const contactId = conversation.contact_id as string
    const config = await loadAiConfig(db, accountId, { requireActive: false })
    await flagUnanswered({
      db,
      accountId,
      conversationId,
      contactId,
      ownerUserId: '', // flagUnanswered creates no row that needs an author
      handoffAgentId: config?.handoffAgentId ?? null,
      alertPhone: config?.agentAlertPhone ?? null,
      // Unreadable tags only cost the "demo" mark, never the alert.
      demoChat: await isDemoContact(db, accountId, contactId).catch(() => false),
      pipelineId: null,
    })
  } catch (err) {
    console.error('[ai agent] failed-reply alert failed:', err)
  }
}
