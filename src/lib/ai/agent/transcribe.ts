import type { SupabaseClient } from '@supabase/supabase-js'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { transcribeAudio } from '@/lib/voice/elevenlabs'
import type { AgentDbMessage } from './context'
import { AGENT_MAX_AUDIO_BYTES } from './defaults'
import { createAgentMediaFetcher } from './media'

/**
 * Turns the customer's voice notes into words, for accounts that
 * switched it on in Settings → Voice. The text is saved on the message,
 * so each note is paid for once and the team can read it in the inbox.
 *
 * Best effort, like the photos: on any failure it returns null and the
 * agent still reads "[the customer sent a voice note]".
 */
export function createAudioTranscriber(
  db: SupabaseClient,
  accountId: string,
): (row: AgentDbMessage) => Promise<string | null> {
  const fetchMedia = createAgentMediaFetcher(db, accountId)
  // Read once per turn, and only when there is a note to transcribe.
  let key: Promise<string | null> | null = null
  const apiKey = () =>
    (key ??= loadVoiceConfig(db, accountId).then((config) =>
      config?.transcribe_enabled ? voiceApiKey(config) : null,
    ))

  return async (row) => {
    try {
      const secret = await apiKey()
      if (!secret) return null
      const file = await fetchMedia(row, {
        maxBytes: AGENT_MAX_AUDIO_BYTES,
        accepts: (mime) => mime.startsWith('audio/'),
      })
      if (!file) return null
      const text = await transcribeAudio(secret, file.bytes, file.mime)
      if (!text) return null
      if (row.id) {
        const { error } = await db
          .from('messages')
          .update({ content_text: text })
          .eq('id', row.id)
        if (error) console.warn('[ai agent] transcript not saved:', error.message)
      }
      return text
    } catch (err) {
      console.warn(
        '[ai agent] could not transcribe a voice note:',
        err instanceof Error ? err.message : err,
      )
      return null
    }
  }
}
