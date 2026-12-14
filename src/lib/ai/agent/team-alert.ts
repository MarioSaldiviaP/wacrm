import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { normalizePhone, parseInternationalPhone, phonesMatch } from '@/lib/whatsapp/phone-utils'
import { TEAM_ALERT_TEMPLATE } from './team-alert-template'

// ------------------------------------------------------------
// WhatsApp alerts to the team.
//
// The agent already leaves a notification in the app when a prospect
// asks for a demo or for a person. That only reaches someone looking at
// the app. This sends the same alert to a phone, from the business's
// own WhatsApp line.
//
// It has to be a template: the team's phone is almost never inside the
// 24-hour window with the business number. The template is a fixed
// utility one, `aviso_equipo`, that each account submits to Meta once
// (Agents → Sales agent → "Alert by WhatsApp").
//
// Every send can cost money (a utility template outside an open
// window), so three things hold it back:
//   - it is off until someone types a number;
//   - one alert per conversation per hour;
//   - a daily cap per account.
// And it never throws: a failed alert must not fail the agent's turn.
// ------------------------------------------------------------

export { TEAM_ALERT_TEMPLATE } from './team-alert-template'

export const TEAM_ALERT_LIMITS = {
  /** No second alert for the same conversation within this long. */
  perConversationMs: 60 * 60 * 1000,
  /** Alerts an account may send in 24 hours. */
  perDay: 30,
  /** Characters of each template variable. */
  maxParam: 240,
} as const

/**
 * A number typed by a person → the digits Meta takes, or null when it
 * is not a full international number. The plus sign is required on
 * purpose: "912345678" is a Chilean mobile to the person typing it and
 * a number in another country to Meta.
 */
export function parseAlertPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return parseInternationalPhone(raw)
}

/**
 * A template variable Meta will accept: one line, no tabs, no runs of
 * spaces, not too long, and no trailing full stop (the template adds
 * its own after each variable).
 */
export function alertParam(text: string): string {
  const oneLine = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/[.。\s]+$/u, '')
  const cut =
    oneLine.length > TEAM_ALERT_LIMITS.maxParam
      ? `${oneLine.slice(0, TEAM_ALERT_LIMITS.maxParam - 1).trimEnd()}…`
      : oneLine
  return cut || '-'
}

/** True when `phone` is the number the team gets its alerts on. */
export function isTeamAlertPhone(
  phone: string | null | undefined,
  alertPhone: string | null | undefined,
): boolean {
  if (!phone || !alertPhone) return false
  const a = normalizePhone(phone)
  const b = normalizePhone(alertPhone)
  if (a.length < 8 || b.length < 8) return false
  return phonesMatch(a, b)
}

export type TeamAlertOutcome =
  | 'sent'
  | 'off' // no number configured
  | 'no_template' // the account has no approved `aviso_equipo`
  | 'not_connected' // no WhatsApp line
  | 'throttled' // already alerted for this conversation, or daily cap
  | 'failed'

export interface TeamAlertArgs {
  db: SupabaseClient
  accountId: string
  conversationId: string | null
  /** Digits only, as stored in `ai_configs.agent_alert_phone`. */
  alertPhone: string | null | undefined
  /** The notification type: ai_agent_demo, ai_agent_handoff, … */
  kind: string
  title: string
  detail: string
  now?: number
}

async function countSince(
  db: SupabaseClient,
  filters: Record<string, string>,
  sinceIso: string,
): Promise<number> {
  let query = db
    .from('ai_team_alerts')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'sent')
    .gte('created_at', sinceIso)
  for (const [column, value] of Object.entries(filters)) query = query.eq(column, value)
  const { count, error } = await query
  // If the log can't be read, behave as if the limit were reached:
  // an alert that may cost money is not sent blind.
  if (error) return Number.POSITIVE_INFINITY
  return count ?? 0
}

/**
 * Send the alert to the team's phone. Resolves to what happened and
 * never throws.
 */
export async function sendTeamAlert(args: TeamAlertArgs): Promise<TeamAlertOutcome> {
  const { db, accountId, conversationId, kind } = args
  const now = args.now ?? Date.now()
  const to = args.alertPhone ? normalizePhone(args.alertPhone) : ''
  if (!/^[0-9]{8,15}$/.test(to)) return 'off'

  try {
    const { data: templates, error: tplErr } = await db
      .from('message_templates')
      .select('name, language, status')
      .eq('account_id', accountId)
      .eq('name', TEAM_ALERT_TEMPLATE)
    if (tplErr) throw new Error(tplErr.message)
    const approved = ((templates ?? []) as { language: string | null; status: string | null }[])
      .filter((t) => String(t.status ?? '').toUpperCase() === 'APPROVED' && t.language)
      .sort((a, b) => String(a.language).localeCompare(String(b.language)))[0]
    if (!approved) return 'no_template'

    if (conversationId) {
      const recent = await countSince(
        db,
        { account_id: accountId, conversation_id: conversationId },
        new Date(now - TEAM_ALERT_LIMITS.perConversationMs).toISOString(),
      )
      if (recent > 0) return 'throttled'
    }
    const today = await countSince(
      db,
      { account_id: accountId },
      new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    )
    if (today >= TEAM_ALERT_LIMITS.perDay) return 'throttled'

    const { data: config, error: cfgErr } = await db
      .from('whatsapp_config')
      .select('phone_number_id, access_token')
      .eq('account_id', accountId)
      .maybeSingle()
    if (cfgErr) throw new Error(cfgErr.message)
    const line = config as { phone_number_id?: string | null; access_token?: string | null } | null
    if (!line?.phone_number_id || !line.access_token) return 'not_connected'

    const sent = await sendTemplateMessage({
      phoneNumberId: line.phone_number_id,
      accessToken: decrypt(line.access_token),
      to,
      accountId,
      templateName: TEAM_ALERT_TEMPLATE,
      language: approved.language as string,
      params: [alertParam(args.title), alertParam(args.detail)],
    })

    await record(db, {
      accountId,
      conversationId,
      kind,
      status: 'sent',
      messageId: sent.messageId || null,
      error: null,
    })
    return 'sent'
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[ai agent] team alert failed:', message)
    await record(db, {
      accountId,
      conversationId,
      kind,
      status: 'failed',
      messageId: null,
      error: message.slice(0, 300),
    })
    return 'failed'
  }
}

/**
 * Meta accepted an alert and reported afterwards that it could not be
 * delivered (no payment method on the account, most often). Flip its
 * row so the settings screen tells the truth and the alert stops
 * counting against the limits. A no-op for any other message id.
 */
export async function markTeamAlertFailed(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
  reason: string,
): Promise<void> {
  if (!messageId) return
  try {
    const { error } = await db
      .from('ai_team_alerts')
      .update({ status: 'failed', error: reason.slice(0, 300) })
      .eq('account_id', accountId)
      .eq('message_id', messageId)
    if (error) console.error('[ai agent] team alert status failed:', error.message)
  } catch (err) {
    console.error('[ai agent] team alert status failed:', err)
  }
}

async function record(
  db: SupabaseClient,
  row: {
    accountId: string
    conversationId: string | null
    kind: string
    status: 'sent' | 'failed'
    messageId: string | null
    error: string | null
  },
): Promise<void> {
  try {
    const { error } = await db.from('ai_team_alerts').insert({
      account_id: row.accountId,
      conversation_id: row.conversationId,
      kind: row.kind,
      status: row.status,
      message_id: row.messageId,
      error: row.error,
    })
    if (error) console.error('[ai agent] team alert log failed:', error.message)
  } catch (err) {
    console.error('[ai agent] team alert log failed:', err)
  }
}
