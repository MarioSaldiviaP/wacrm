import { AiError } from '../types'
import { providerHttpError, toNetworkError } from '../providers/shared'
import { AGENT_ANTHROPIC_VERSION } from './defaults'
import type { AgentToolDefinition } from './tools'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

// ============================================================
// Anthropic Messages call for the sales agent.
//
// Separate from `../providers/anthropic` (plain text in, plain text
// out): the agent needs tool use, content blocks, a cached system
// prompt and the model's own thinking carried between tool rounds.
// ============================================================

const ANTHROPIC_URL =
  process.env.ANTHROPIC_MESSAGES_URL || 'https://api.anthropic.com/v1/messages'

/** `AiError.code` when Anthropic rejected the request body (HTTP 400). */
export const AGENT_BAD_REQUEST = 'bad_request'

export type AgentTextBlock = { type: 'text'; text: string }
export type AgentImageBlock = {
  type: 'image'
  source: { type: 'base64'; media_type: string; data: string }
}
export type AgentToolUseBlock = {
  type: 'tool_use'
  id: string
  name: string
  input: Record<string, unknown>
}
export type AgentToolResultBlock = {
  type: 'tool_result'
  tool_use_id: string
  content: string
}
/** Anything the API sent that we only pass back untouched (thinking). */
export type AgentOpaqueBlock = { type: string; [key: string]: unknown }

export type AgentContentBlock =
  | AgentTextBlock
  | AgentImageBlock
  | AgentToolUseBlock
  | AgentToolResultBlock
  | AgentOpaqueBlock

export interface AgentMessage {
  role: 'user' | 'assistant'
  content: AgentContentBlock[]
}

export interface AgentSystemBlock {
  type: 'text'
  text: string
  cache_control?: { type: 'ephemeral' }
}

export interface AgentRawUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

export interface AgentApiResponse {
  content: AgentContentBlock[]
  stop_reason: string | null
  usage: AgentRawUsage
}

export interface CallAgentArgs {
  apiKey: string
  model: string
  system: AgentSystemBlock[]
  messages: AgentMessage[]
  tools: AgentToolDefinition[]
  maxTokens: number
  timeoutMs: number
}

/**
 * Models that turned `output_config` down. Older Claude models don't
 * take an effort setting; the account's model is free text, so the
 * first call finds out and every later one skips the retry.
 */
const noEffortModels = new Set<string>()

/** Test hook — the set above is module state. */
export function resetAgentEffortCache(): void {
  noEffortModels.clear()
}

async function post(args: CallAgentArgs, withEffort: boolean): Promise<Response> {
  const body: Record<string, unknown> = {
    model: args.model,
    max_tokens: args.maxTokens,
    tools: args.tools,
    system: args.system,
    messages: args.messages,
  }
  if (withEffort) body.output_config = { effort: 'medium' }
  try {
    return await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'x-api-key': args.apiKey,
        'anthropic-version': AGENT_ANTHROPIC_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(args.timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }
}

/**
 * One Messages call. Throws `AiError` on any network or provider
 * failure; the caller decides what a failed turn means.
 */
export async function callAnthropicAgent(
  args: CallAgentArgs,
): Promise<AgentApiResponse> {
  let withEffort = !noEffortModels.has(args.model)
  let res = await post(args, withEffort)

  if (!res.ok && res.status === 400 && withEffort) {
    // Read the body from a clone so `providerHttpError` can still read
    // the original if this turns out to be some other 400.
    const detail = await res
      .clone()
      .text()
      .catch(() => '')
    if (/output_config|effort/i.test(detail)) {
      noEffortModels.add(args.model)
      withEffort = false
      res = await post(args, withEffort)
    }
  }

  if (!res.ok) {
    // A 400 means the request itself was turned down — the one failure
    // the caller can do something about (drop a photo, say), so it is
    // told apart from an outage.
    const rejected = res.status === 400
    const err = await providerHttpError('Anthropic', res)
    throw rejected
      ? new AiError(err.message, { code: AGENT_BAD_REQUEST, status: err.status })
      : err
  }

  const data = (await res.json().catch(() => null)) as {
    content?: unknown
    stop_reason?: unknown
    usage?: AgentRawUsage
  } | null
  if (!data || !Array.isArray(data.content)) {
    throw new AiError(t('ai.emptyResponse', { provider: 'Anthropic' }), {
      code: 'empty_response',
    })
  }
  return {
    content: data.content as AgentContentBlock[],
    stop_reason: typeof data.stop_reason === 'string' ? data.stop_reason : null,
    usage: data.usage ?? {},
  }
}

export function isTextBlock(b: AgentContentBlock): b is AgentTextBlock {
  return b.type === 'text' && typeof (b as AgentTextBlock).text === 'string'
}

export function isToolUseBlock(b: AgentContentBlock): b is AgentToolUseBlock {
  return (
    b.type === 'tool_use' &&
    typeof (b as AgentToolUseBlock).id === 'string' &&
    typeof (b as AgentToolUseBlock).name === 'string'
  )
}
