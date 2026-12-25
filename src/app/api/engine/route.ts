import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseOverviewRange } from '@/lib/dashboard/overview'
import { demoWorldOf } from '@/lib/demo/account'
import { messageStation, type EngineData, type FlowEvent, type Piece } from '@/lib/engine/flow'
import { loadVoiceConfig } from '@/lib/voice/config'

type Person = { id: string; name: string | null; company: string | null } | null

/**
 * GET /api/engine?range=7
 *
 * Any member: what moved in the period, client by client, and
 * which parts of the system are set up. Only flags, counts and dates of
 * a configuration leave the server, never its keys.
 */
export async function GET(request: Request) {
  try {
    const { supabase: db, accountId } = await getCurrentAccount()
    const since = new Date(Date.now() - parseOverviewRange(new URL(request.url).searchParams.get('range')) * 86_400_000).toISOString()

    const messages = (columns: string, head = false) =>
      db
        .from('messages')
        .select(`${columns}, conversations!inner(id, account_id, contact:contacts(id, name, company))`, head ? { count: 'exact', head } : {})
        .eq('conversations.account_id', accountId)
        .gte('created_at', since)
    const mine = (table: string, columns: string) => db.from(table).select(columns).eq('account_id', accountId)

    const [msgs, received, followUps, byAgent, sent, calls, deals, wa, ai, docs, seqs, templates, pipelines, flows, broadcasts, quick, people, voice, demo] =
      await Promise.all([
        messages('id, sender_type, ai_generated, created_at').order('created_at', { ascending: false }).limit(150),
        messages('id', true).eq('sender_type', 'customer'),
        messages('id', true).eq('sender_type', 'bot').eq('ai_generated', false),
        messages('id', true).eq('ai_generated', true),
        messages('id', true).neq('sender_type', 'customer'),
        db.from('voice_calls').select('id, started_at, contact:contacts(id, name, company)', { count: 'exact' })
          .eq('account_id', accountId).gte('started_at', since).order('started_at', { ascending: false }).limit(50),
        db.from('deals').select('id, updated_at, contact:contacts(id, name, company)', { count: 'exact' })
          .eq('account_id', accountId).gte('updated_at', since).order('updated_at', { ascending: false }).limit(50),
        mine('whatsapp_config', 'status, updated_at, user_id').maybeSingle(),
        mine('ai_configs', 'is_active, auto_reply_enabled, agent_alert_phone, updated_at, created_by').maybeSingle(),
        mine('ai_knowledge_documents', 'updated_at, user_id:created_by').order('updated_at', { ascending: false }),
        mine('automations', 'updated_at, user_id').eq('is_active', true).order('updated_at', { ascending: false }),
        mine('message_templates', 'updated_at, user_id').eq('status', 'APPROVED').order('updated_at', { ascending: false }),
        mine('pipelines', 'updated_at:created_at, user_id').order('created_at', { ascending: false }),
        mine('flows', 'updated_at, user_id').eq('status', 'active').order('updated_at', { ascending: false }),
        mine('broadcasts', 'updated_at, user_id').neq('status', 'draft').order('updated_at', { ascending: false }),
        mine('quick_replies', 'updated_at, user_id').order('updated_at', { ascending: false }),
        mine('profiles', 'user_id, full_name'),
        loadVoiceConfig(supabaseAdmin(), accountId),
        demoWorldOf(db, accountId),
      ])
    const broken = [msgs, received, followUps, byAgent, sent, calls, deals, wa, ai, docs, seqs, templates, pipelines, flows, broadcasts, quick].find((r) => r.error)
    if (broken?.error) throw new Error(`engine: ${broken.error.message}`)

    const event = (id: string, station: FlowEvent['station'], at: string, c: Person, href: string): FlowEvent[] =>
      c ? [{ id, station, at, contactId: c.id, name: c.name || c.company || '—', href }] : []
    type Msg = { id: string; sender_type: string; ai_generated: boolean | null; created_at: string; conversations: { id: string; contact: Person } }
    const events = [
      ...((msgs.data ?? []) as unknown as Msg[]).flatMap((m) =>
        event(m.id, messageStation(m), m.created_at, m.conversations.contact, `/inbox?c=${m.conversations.id}`)),
      ...((calls.data ?? []) as unknown as { id: string; started_at: string; contact: Person }[]).flatMap((c) =>
        event(c.id, 'call', c.started_at, c.contact, `/calls?id=${c.id}`)),
      ...((deals.data ?? []) as unknown as { id: string; updated_at: string; contact: Person }[]).flatMap((d) =>
        event(d.id, 'deal', d.updated_at, d.contact, '/pipelines')),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

    const names = new Map(((people.data ?? []) as unknown as { user_id: string; full_name: string | null }[]).map((p) => [p.user_id, p.full_name]))
    type Row = { updated_at: string | null; user_id: string | null }
    const list = (key: Piece['key'], data: unknown): Piece => {
      const rows = (data ?? []) as Row[]
      return { key, configured: rows.length > 0, count: rows.length, setAt: rows[0]?.updated_at, setBy: names.get(rows[0]?.user_id ?? '') }
    }
    const w = wa.data as unknown as (Row & { status: string }) | null
    const a = ai.data as unknown as { is_active: boolean; auto_reply_enabled: boolean; agent_alert_phone: string | null; updated_at: string; created_by: string | null } | null
    const byAi = { setAt: a?.updated_at, setBy: names.get(a?.created_by ?? '') }

    const body: EngineData = {
      counts: {
        received: received.count ?? 0,
        answered: (sent.count ?? 0) - (followUps.count ?? 0),
        followUp: followUps.count ?? 0,
        call: calls.count ?? 0,
        deal: deals.count ?? 0,
      },
      byAgent: byAgent.count ?? 0,
      events,
      pieces: [
        { key: 'whatsapp', configured: w?.status === 'connected', setAt: w?.updated_at, setBy: names.get(w?.user_id ?? '') },
        { key: 'agent', configured: !!a?.is_active && a.auto_reply_enabled, ...byAi },
        list('knowledge', docs.data),
        list('sequences', seqs.data),
        list('templates', templates.data),
        { key: 'voice', configured: !!voice?.api_key && !!voice.agent_id && voice.outbound_enabled },
        list('pipeline', pipelines.data),
        list('flows', flows.data),
        list('broadcasts', broadcasts.data),
        list('quickReplies', quick.data),
        { key: 'teamAlert', configured: !!a?.agent_alert_phone, ...(a?.agent_alert_phone ? byAi : {}) },
        // A demo shows the whole system on; it can't hold the credentials.
      ].map((piece) => (demo ? { ...piece, configured: true } : piece)) as Piece[],
    }
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
