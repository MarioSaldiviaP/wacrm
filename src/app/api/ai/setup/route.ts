import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { scanSite, type ScanResult } from '@/lib/ai/setup/crawl'
import { normalizeSiteUrl, SetupFetchError } from '@/lib/ai/setup/fetch-page'
import {
  loadSetupConfig,
  SETUP_RUN_COLUMNS,
  toRunView,
  type SetupBlocker,
  type SetupRunRow,
} from '@/lib/ai/setup/runs'
import { SETUP_LIMITS } from '@/lib/ai/setup/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// Reading up to six pages, each with its own timeout, inside one
// overall budget of 25 seconds.
export const maxDuration = 60

function blockerMessage(blocker: SetupBlocker): string {
  if (blocker === 'not_anthropic') return t('ai.setup.needsAnthropic')
  if (blocker === 'key_unreadable') return t('ai.storedKeyUndecryptable')
  return t('ai.setup.needsKey')
}

function fetchErrorMessage(err: SetupFetchError): string {
  switch (err.code) {
    case 'invalid_url':
      return t('ai.setup.urlInvalid')
    case 'blocked':
      return t('ai.setup.siteBlocked')
    case 'timeout':
      return t('ai.setup.siteTimeout')
    case 'http_error':
      return t('ai.setup.siteHttpError', { status: String(err.httpStatus ?? '') })
    case 'not_html':
      return t('ai.setup.siteNotHtml')
    case 'too_many_redirects':
      return t('ai.setup.siteRedirects')
    default:
      return t('ai.setup.siteUnreachable')
  }
}

/**
 * GET /api/ai/setup  (admin+)
 *
 * The account's latest setup run, and whether a new one can start.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const [{ blocker }, latest] = await Promise.all([
      loadSetupConfig(supabase, accountId),
      supabase
        .from('ai_setup_runs')
        .select(SETUP_RUN_COLUMNS)
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])
    if (latest.error) {
      console.error('[ai/setup GET] error:', latest.error)
      return NextResponse.json({ error: t('ai.setup.loadFailed') }, { status: 500 })
    }
    return NextResponse.json({
      run: latest.data ? toRunView(latest.data as SetupRunRow) : null,
      blocker,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/setup  (admin+)   { url?, text? }
 *
 * Step 1: read the business's site (and keep the owner's notes). Uses
 * no AI — but refuses to start without the key the next steps need, so
 * nobody reads a site and then finds out they can't go on.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-setup:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : ''
    const extraText = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!rawUrl && !extraText) {
      return NextResponse.json({ error: t('ai.setup.inputRequired') }, { status: 400 })
    }
    if (extraText.length > SETUP_LIMITS.extraTextChars) {
      return NextResponse.json(
        { error: t('ai.setup.textTooLong', { max: SETUP_LIMITS.extraTextChars }) },
        { status: 400 },
      )
    }
    const url = rawUrl ? normalizeSiteUrl(rawUrl) : null
    if (rawUrl && !url) {
      return NextResponse.json({ error: t('ai.setup.urlInvalid') }, { status: 400 })
    }

    const { blocker } = await loadSetupConfig(supabase, accountId)
    if (blocker) {
      return NextResponse.json(
        { error: blockerMessage(blocker), code: blocker },
        { status: 400 },
      )
    }

    // A bound on the account's own key and on how often we knock on
    // somebody's site.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { count, error: countErr } = await supabase
      .from('ai_setup_runs')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .gte('created_at', since)
    if (countErr) {
      console.error('[ai/setup POST] count error:', countErr)
      return NextResponse.json({ error: t('ai.setup.loadFailed') }, { status: 500 })
    }
    if ((count ?? 0) >= SETUP_LIMITS.runsPerDay) {
      return NextResponse.json(
        { error: t('ai.setup.dailyLimit', { max: SETUP_LIMITS.runsPerDay }), code: 'daily_limit' },
        { status: 429 },
      )
    }

    let scan: ScanResult | null = null
    if (url) {
      try {
        scan = await scanSite(url)
      } catch (err) {
        if (err instanceof SetupFetchError) {
          return NextResponse.json(
            { error: fetchErrorMessage(err), code: `site_${err.code}` },
            { status: 422 },
          )
        }
        throw err
      }
    }

    const corpus = scan?.corpus ?? ''
    if (corpus.length + extraText.length < SETUP_LIMITS.minMaterialChars) {
      return NextResponse.json(
        {
          error: t('ai.setup.tooLittle', { chars: corpus.length }),
          code: 'too_little',
          pages: scan?.pages ?? [],
        },
        { status: 422 },
      )
    }

    const { data, error } = await supabase
      .from('ai_setup_runs')
      .insert({
        account_id: accountId,
        created_by: userId,
        source_url: scan?.url ?? null,
        extra_text: extraText,
        status: 'scanned',
        site_title: scan?.siteTitle ?? '',
        pages: scan?.pages ?? [],
        contacts: scan?.contacts ?? {},
        corpus,
      })
      .select(SETUP_RUN_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[ai/setup POST] insert error:', error)
      return NextResponse.json({ error: t('ai.setup.saveFailed') }, { status: 500 })
    }
    return NextResponse.json({ run: toRunView(data as SetupRunRow) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
