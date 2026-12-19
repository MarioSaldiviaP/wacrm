import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { generateReply } from '@/lib/ai/generate'
import { AiError } from '@/lib/ai/types'
import { logAiUsage } from '@/lib/ai/usage'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { BRIEF_PROMPT, MAX_BRIEF_TEXT, parseBrief } from '@/lib/voice/brief'

const t = getT('Api')

/**
 * POST /api/voice/brief  (admin+)  { text }
 *
 * Reads the request in plain words with the account's own AI and
 * returns the card to review. Calls nobody and stores nothing.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`voice-brief:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { text?: unknown } | null
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > MAX_BRIEF_TEXT) {
      return NextResponse.json(
        { error: t('voice.noteLength', { max: MAX_BRIEF_TEXT }) },
        { status: 400 },
      )
    }
    const config = await loadAiConfig(supabase, accountId)
    if (!config) {
      return NextResponse.json({ error: t('ai.notConfigured') }, { status: 400 })
    }

    const { text: answer, usage } = await generateReply({
      config,
      systemPrompt: BRIEF_PROMPT,
      messages: [{ role: 'user', content: text }],
    })
    after(async () => {
      try {
        await logAiUsage(supabaseAdmin(), {
          accountId,
          conversationId: null,
          mode: 'draft',
          provider: config.provider,
          model: config.model,
          usage,
        })
      } catch (err) {
        console.error('[voice/brief] usage log skipped:', err)
      }
    })
    return NextResponse.json({ brief: parseBrief(answer, text) })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
