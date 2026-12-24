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
