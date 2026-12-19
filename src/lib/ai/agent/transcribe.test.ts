import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ config: vi.fn(), transcribe: vi.fn() }))

vi.mock('@/lib/voice/config', () => ({
  loadVoiceConfig: h.config,
  voiceApiKey: () => 'key',
}))
vi.mock('@/lib/voice/elevenlabs', () => ({ transcribeAudio: h.transcribe }))

import { pendingAudioRows, toAgentMessages, type AgentDbMessage } from './context'
import { createAudioTranscriber } from './transcribe'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const note = (over: Partial<AgentDbMessage> = {}) =>
  ({
    id: 'm1',
    sender_type: 'customer',
    content_type: 'audio',
    content_text: null,
    media_url: `/api/media/chat-media/account-${ACCOUNT}/inbound/1-audio.ogg`,
    media_type: 'audio/ogg; codecs=opus',
    ...over,
  }) as AgentDbMessage

const download = vi.fn(async () => ({ data: new Blob(['x']), error: null }))
const update = vi.fn()
const db = {
  from: () => ({ update: (v: unknown) => ({ eq: async (_c: string, id: string) => (update(id, v), { error: null }) }) }),
  storage: { from: () => ({ download }) },
} as unknown as SupabaseClient

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  h.config.mockResolvedValue({ transcribe_enabled: true })
  h.transcribe.mockResolvedValue('¿Tienen despacho?')
})

describe('createAudioTranscriber', () => {
  it('returns the words and saves them on the message', async () => {
    expect(await createAudioTranscriber(db, ACCOUNT)(note())).toBe('¿Tienen despacho?')
    expect(h.transcribe).toHaveBeenCalledWith('key', expect.any(Uint8Array), 'audio/ogg')
    expect(update).toHaveBeenCalledWith('m1', { content_text: '¿Tienen despacho?' })
  })

  it('downloads nothing when the account has it off', async () => {
    h.config.mockResolvedValue({ transcribe_enabled: false })
    expect(await createAudioTranscriber(db, ACCOUNT)(note())).toBeNull()
    expect(download).not.toHaveBeenCalled()
  })

  it("never reads another account's file", async () => {
    const media_url = `/api/media/chat-media/account-${OTHER}/inbound/1-audio.ogg`
    expect(await createAudioTranscriber(db, ACCOUNT)(note({ media_url }))).toBeNull()
    expect(download).not.toHaveBeenCalled()
  })

  it('falls back to null when the service fails', async () => {
    h.transcribe.mockRejectedValue(new Error('down'))
    expect(await createAudioTranscriber(db, ACCOUNT)(note())).toBeNull()
  })
})

describe('voice notes in the conversation', () => {
  it('picks only the notes after the last reply that have no text yet', () => {
    const rows = [
      note({ id: 'old' }),
      note({ id: 'reply', sender_type: 'bot', content_type: 'text', content_text: 'hola' }),
      note({ id: 'done', content_text: 'ya transcrito' }),
      note({ id: 'new' }),
    ]
    expect(pendingAudioRows(rows).map((r) => r.id)).toEqual(['new'])
  })

  it('shows the agent what the note says', () => {
    expect(JSON.stringify(toAgentMessages([note({ content_text: '¿Tienen despacho?' })]))).toContain(
      '¿Tienen despacho?',
    )
  })
})
