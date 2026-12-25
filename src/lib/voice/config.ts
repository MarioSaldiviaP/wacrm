import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'

export interface VoiceConfigRow {
  id: string
  account_id: string
  api_key: string | null
  webhook_secret: string | null
  agent_id: string | null
  phone_number_id: string | null
  completed_tag_id: string | null
  outbound_enabled: boolean
  transcribe_enabled: boolean
  note_voice_id: string | null
  control_agent_id: string | null
  visit_calls: boolean
  visit_agent_id: string | null
}

/** Needs the service-role client: no browser session can read this table. */
export async function loadVoiceConfig(
  admin: SupabaseClient,
  accountId: string,
): Promise<VoiceConfigRow | null> {
  const { data, error } = await admin
    .from('voice_configs')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(`voice_configs: ${error.message}`)
  return data as VoiceConfigRow | null
}

export function voiceApiKey(config: VoiceConfigRow | null): string | null {
  return config?.api_key ? decrypt(config.api_key) : null
}

/** Everything a call needs that doesn't come from whoever is called. */
export interface VoiceLine {
  apiKey: string
  agentId: string
  phoneNumberId: string
}

/**
 * The line that asks how a visit went, or null while it can't: the calls
 * are off, or their answer could never come back.
 */
export function visitLine(config: VoiceConfigRow | null): VoiceLine | null {
  const apiKey = voiceApiKey(config)
  if (!apiKey || !config?.visit_calls || !config.outbound_enabled || !config.webhook_secret) return null
  if (!config.visit_agent_id || !config.phone_number_id) return null
  return { apiKey, agentId: config.visit_agent_id, phoneNumberId: config.phone_number_id }
}
