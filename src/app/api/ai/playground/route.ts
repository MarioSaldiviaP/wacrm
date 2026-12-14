import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { generateReply } from '@/lib/ai/generate'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { latestUserMessage } from '@/lib/ai/query'
import { AiError, type ChatMessage } from '@/lib/ai/types'
import { aiRequestTimeoutMs } from '@/lib/ai/defaults'
import { AGENT_DEFAULTS } from '@/lib/ai/agent/defaults'
import { chatToAgentMessages } from '@/lib/ai/agent/context'
import { createSimExecutor } from '@/lib/ai/agent/execute'
import { buildAgentSystem, runAgentTurn } from '@/lib/ai/agent/run'
import {
  agentToolsFor,
  buildAgentState,
  isAgentToolName,
  type AgentAction,
} from '@/lib/ai/agent/tools'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// A sales-agent turn can take several model round-trips (one per tool
// call); give it the same headroom the webhook has.
export const maxDuration = 60

// Keep the tested transcript bounded, mirroring the live context window.
const MAX_TURNS = 20

// Sales-agent mode reads a longer window live; mirror that too.
const MAX_AGENT_TURNS = 30
// Actions the client may echo back as "already done in this chat".
const MAX_AGENT_ACTIONS = 60

/** The client-held action log, validated — it shapes the system prompt. */
function parseActions(raw: unknown): AgentAction[] {
  if (!Array.isArray(raw)) return []
  const out: AgentAction[] = []
  for (const item of raw.slice(-MAX_AGENT_ACTIONS)) {
    if (!item || typeof item !== 'object') continue
    const { tool, detail } = item as { tool?: unknown; detail?: unknown }
    if (!isAgentToolName(tool)) continue
    out.push({
      tool,
      detail: typeof detail === 'string' ? detail.slice(0, 300) : '',
    })
  }
  return out
}

/**
 * POST /api/ai/playground  (agent+)
 *
 * Test-chat with the account's agent WITHOUT touching WhatsApp. Runs the
 * exact same path the auto-reply bot uses — knowledge-base retrieval +
 * `auto_reply` system prompt + the configured provider — so what you see
 * here is what a real customer would get. Reads the config even when the
 * master switch is off (requireActive:false) so you can try it before
 * going live. Stateless: the client sends the running transcript each turn.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-playground:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const rawMessages = Array.isArray(body?.messages) ? body.messages : null
    if (!rawMessages) {
      return NextResponse.json({ error: t('ai.messagesRequired') }, { status: 400 })
    }

    const allMessages: ChatMessage[] = rawMessages.filter(
      (m: unknown): m is ChatMessage =>
        !!m &&
        typeof m === 'object' &&
        ((m as ChatMessage).role === 'user' ||
          (m as ChatMessage).role === 'assistant') &&
        typeof (m as ChatMessage).content === 'string' &&
        (m as ChatMessage).content.trim().length > 0,
    )
    const messages = allMessages.slice(-MAX_TURNS)

    if (messages.length === 0) {
      return NextResponse.json(
        { error: t('ai.sendMessageToTest') },
        { status: 400 },
      )
    }

    const config = await loadAiConfig(supabase, accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/playground] loadAiConfig error:', err)
      throw new AiError(t('ai.storedKeyUndecryptable'), {
        code: 'key_decrypt_failed',
        status: 400,
      })
    })
    if (!config) {
      return NextResponse.json(
        {
          error: t('ai.noAgentConfigured'),
          code: 'ai_not_configured',
        },
        { status: 400 },
      )
    }

    const knowledge = await retrieveKnowledge(
      supabase,
      accountId,
      config,
      latestUserMessage(messages),
    )

    // Sales-agent mode: the same loop the webhook runs, as a dry run.
    // The tools answer the model as they would live but write nothing;
    // what they would have done comes back in `actions` so the tester
    // sees it, and the client echoes the running list on the next turn
    // (this route is stateless) to keep "already done" accurate.
    if (config.agentMode && config.provider === 'anthropic') {
      const done = parseActions(body?.actions)
      const taken: AgentAction[] = [...done]
      const profile = config.agentProfile ?? null
      const result = await runAgentTurn({
        apiKey: config.apiKey,
        model: config.model,
        system: buildAgentSystem({
          userPrompt: config.systemPrompt,
          knowledge,
          state: buildAgentState(done, profile),
          timezone: config.agentTimezone || AGENT_DEFAULTS.timezone,
          profile,
        }),
        messages: chatToAgentMessages(allMessages.slice(-MAX_AGENT_TURNS)),
        tools: agentToolsFor(profile),
        timeoutMs: aiRequestTimeoutMs(),
        executeTool: createSimExecutor(taken, profile),
      })
      return NextResponse.json({
        reply: result.reply,
        handoff: false,
        agent: true,
        silent: result.silent,
        problem: result.problem,
        actions: taken.slice(done.length),
        step_label: profile?.stepLabel ?? null,
      })
    }

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
    })

    const { text, handoff } = await generateReply({ config, systemPrompt, messages })
    return NextResponse.json({ reply: text, handoff })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
