// ============================================================
// The ElevenLabs endpoints this app uses, over plain fetch.
// Server only: every call carries the account's own API key.
// ============================================================

/** Local rehearsals point this at a stand-in, so no phone ever rings. */
const API = process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io/v1'

export const isSampleVoice = () => !!process.env.ELEVENLABS_API_BASE

/** Transcribes WhatsApp voice notes. */
export const TRANSCRIBE_MODEL = 'scribe_v3'
/** Reads voice notes written in the inbox. */
export const SPEECH_MODEL = 'eleven_multilingual_v2'

export class VoiceApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(`ElevenLabs ${status}: ${detail}`)
    this.name = 'VoiceApiError'
  }
}

async function request(
  apiKey: string,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 15_000, headers, ...rest } = init
  const res = await fetch(`${API}${path}`, {
    ...rest,
    headers: { ...headers, 'xi-api-key': apiKey },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new VoiceApiError(res.status, body.slice(0, 300))
  }
  return res
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

export interface VoiceOption {
  id: string
  label: string
}

export async function listAgents(apiKey: string): Promise<VoiceOption[]> {
  const res = await request(apiKey, '/convai/agents?page_size=100')
  const { agents = [] } = (await res.json()) as {
    agents?: { agent_id: string; name?: string }[]
  }
  return agents.map((a) => ({ id: a.agent_id, label: a.name || a.agent_id }))
}

export async function listPhoneNumbers(apiKey: string): Promise<VoiceOption[]> {
  const res = await request(apiKey, '/convai/phone-numbers')
  const rows = (await res.json()) as {
    phone_number_id: string
    phone_number?: string
    label?: string
  }[]
  return rows.map((n) => ({
    id: n.phone_number_id,
    label: [n.label, n.phone_number].filter(Boolean).join(' · ') || n.phone_number_id,
  }))
}

export async function listVoices(apiKey: string): Promise<VoiceOption[]> {
  const res = await request(apiKey, '/voices')
  const { voices = [] } = (await res.json()) as {
    voices?: { voice_id: string; name?: string }[]
  }
  return voices.map((v) => ({ id: v.voice_id, label: v.name || v.voice_id }))
}

/** Places a real phone call. Returns ElevenLabs' id for it. */
export async function startOutboundCall(
  apiKey: string,
  args: {
    agentId: string
    phoneNumberId: string
    /** With the leading `+`. */
    toNumber: string
    variables: Record<string, string>
  },
): Promise<string> {
  const res = await request(apiKey, '/convai/twilio/outbound-call', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      agent_id: args.agentId,
      agent_phone_number_id: args.phoneNumberId,
      to_number: args.toNumber,
      conversation_initiation_client_data: { dynamic_variables: args.variables },
    }),
    timeoutMs: 30_000,
  })
  const data = (await res.json()) as {
    success?: boolean
    message?: string
    conversation_id?: string
  }
  if (!data.success || !data.conversation_id) {
    // Answered, and the answer is no: nothing was dialed.
    throw new VoiceApiError(422, data.message ?? 'call not accepted')
  }
  return data.conversation_id
}

async function create(apiKey: string, path: string, body: unknown) {
  const res = await request(apiKey, path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), timeoutMs: 30_000 })
  return res.json()
}

export const createTool = async (apiKey: string, tool: unknown): Promise<string> =>
  (await create(apiKey, '/convai/tools', { tool_config: tool })).id

export const createAgent = async (apiKey: string, agent: unknown): Promise<string> =>
  (await create(apiKey, '/convai/agents/create', agent)).agent_id

/** An agent of the workspace as it is set up, for another one to take after it. */
export async function getAgent(apiKey: string, agentId: string): Promise<{ conversation_config?: Record<string, unknown> }> {
  return (await request(apiKey, `/convai/agents/${encodeURIComponent(agentId)}`)).json()
}

/** The address one browser can use to talk to a private agent. Good for a few minutes. */
export async function getSignedUrl(apiKey: string, agentId: string): Promise<string> {
  const res = await request(apiKey, `/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`)
  return ((await res.json()) as { signed_url: string }).signed_url
}

export function getCallAudio(apiKey: string, conversationId: string): Promise<Response> {
  return request(
    apiKey,
    `/convai/conversations/${encodeURIComponent(conversationId)}/audio`,
    { timeoutMs: 30_000 },
  )
}

export async function transcribeAudio(
  apiKey: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> {
  const form = new FormData()
  form.set('model_id', TRANSCRIBE_MODEL)
  form.set('tag_audio_events', 'false')
  form.set('file', new Blob([new Uint8Array(bytes)], { type: mimeType }), 'audio')
  const res = await request(apiKey, '/speech-to-text', {
    method: 'POST',
    body: form,
    timeoutMs: 20_000,
  })
  const data = (await res.json()) as { text?: string }
  return (data.text ?? '').trim()
}

/** MP3, which WhatsApp takes as an audio message. */
export async function synthesizeSpeech(
  apiKey: string,
  voiceId: string,
  text: string,
): Promise<ArrayBuffer> {
  const res = await request(
    apiKey,
    `/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ text, model_id: SPEECH_MODEL }),
      timeoutMs: 45_000,
    },
  )
  return res.arrayBuffer()
}
