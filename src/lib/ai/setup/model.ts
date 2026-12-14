// ============================================================
// One structured-output call for the setup sweep.
//
// Rides on the sales agent's Messages client so it inherits the request
// shape that is known to work with the account's model (API version,
// effort fallback, error mapping). The model is asked to answer by
// calling a single tool; its arguments are the structured result. If a
// model answers in text instead, the JSON is read from there.
// ============================================================

import { AiError, type AiUsage } from '../types'
import { normalizeUsage } from '../providers/shared'
import {
  callAnthropicAgent,
  isTextBlock,
  isToolUseBlock,
  type AgentApiResponse,
  type CallAgentArgs,
} from '../agent/anthropic'
import type { AgentToolDefinition } from '../agent/tools'

/** Output budget per call. Covers the model's thinking too. */
export const SETUP_MAX_TOKENS = 8000

/** Per-call timeout; the routes allow two minutes. */
export const SETUP_MODEL_TIMEOUT_MS = 100_000

export interface SetupTool {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export interface StructuredCallArgs {
  apiKey: string
  model: string
  system: string
  user: string
  tool: SetupTool
  timeoutMs?: number
  /** Injected in tests. */
  call?: (args: CallAgentArgs) => Promise<AgentApiResponse>
}

export interface StructuredCallResult {
  /** The tool's arguments, or JSON found in a text answer; null if neither. */
  data: Record<string, unknown> | null
  /** Any plain text the model wrote. */
  text: string
  usage: AiUsage | null
  /** The answer hit the output budget and is incomplete. */
  truncated: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The first balanced-looking JSON object in a text answer. */
export function jsonFromText(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function callStructured(
  args: StructuredCallArgs,
): Promise<StructuredCallResult> {
  const call = args.call ?? callAnthropicAgent
  const res = await call({
    apiKey: args.apiKey,
    model: args.model,
    system: [{ type: 'text', text: args.system }],
    messages: [{ role: 'user', content: [{ type: 'text', text: args.user }] }],
    // The agent's tool type narrows `name` to its own six tools; this
    // call carries a different one over the same wire format.
    tools: [args.tool as unknown as AgentToolDefinition],
    maxTokens: SETUP_MAX_TOKENS,
    timeoutMs: args.timeoutMs ?? SETUP_MODEL_TIMEOUT_MS,
  })

  if (res.stop_reason === 'refusal') {
    throw new AiError('The model declined to answer', { code: 'refusal', status: 502 })
  }

  const text = res.content
    .filter(isTextBlock)
    .map((b) => b.text)
    .join('\n')
    .trim()
  const toolUse = res.content.filter(isToolUseBlock).find((b) => b.name === args.tool.name)
  const data = toolUse && isRecord(toolUse.input) ? toolUse.input : jsonFromText(text)

  return {
    data,
    text,
    usage: normalizeUsage({
      prompt:
        (res.usage.input_tokens ?? 0) +
        (res.usage.cache_read_input_tokens ?? 0) +
        (res.usage.cache_creation_input_tokens ?? 0),
      completion: res.usage.output_tokens,
    }),
    truncated: res.stop_reason === 'max_tokens',
  }
}
