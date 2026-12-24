import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { findDemoTagIds } from '@/lib/contacts/demo-chat'
import { isMedium } from '@/lib/contacts/media'
import { parseOverviewRange } from '@/lib/dashboard/overview'
import { clientFunnel, type FunnelDeal, type FunnelMessage } from '@/lib/engine/funnel'
import { COUNTS_MS, originOf, sourcesOf, touchesOf, touchOf, type Origin, type Reached, type Touch } from '@/lib/engine/origin'
import { busiestPipelineId } from '@/lib/pipelines/busiest'
import { MAX_LINES } from '@/lib/stream'

const PAGE = 1000
// ponytail: reads the newest 10,000 messages of the period; move the
// count into a SQL function when an account writes more than that.
const PAGES = 10

/**
 * GET /api/engine/funnel?range=7[&people=1]
 *
 * `people`: also the contact ids behind each step.
 *
 * Any member: who wrote in the period, what brought them and how far each
 * one got, from the first message to the last stage of the busiest
 * pipeline. Demo chats are tests, so they stay out.
 */
export async function GET(request: Request) {
  try {
    const { supabase: db, accountId } = await getCurrentAccount()
    const params = new URL(request.url).searchParams
    const range = parseOverviewRange(params.get('range'))
    const withPeople = params.get('people') === '1'
    const since = new Date(Date.now() - range * 86_400_000).toISOString()

    // What was sent just before the period may be what brought somebody in it.
    const before = new Date(Date.parse(since) - COUNTS_MS).toISOString()

    type Row = {
      sender_type: string
      ai_generated: boolean | null
      created_at: string
      conversations: {
        id: string
        last_message_text: string | null
        contact: { id: string; name: string | null; phone: string | null; referral_source: Reached['referral_source'] } | null
      }
    }
    const readMessages = async () => {
      const rows: Row[] = []
      for (let page = 0; page < PAGES; page++) {
        const { data, error } = await db
          .from('messages')
          .select('sender_type, ai_generated, created_at, conversations!inner(id, account_id, last_message_text, contact:contacts(id, name, phone, referral_source))')
          .eq('conversations.account_id', accountId)
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .order('id')
          .range(page * PAGE, (page + 1) * PAGE - 1)
        if (error) throw new Error(`funnel: ${error.message}`)
        rows.push(...(data as unknown as Row[]))
        if (data.length < PAGE) break
      }
      return rows
    }
    const readDemos = async () => {
      const tags = await findDemoTagIds(db, accountId)
      if (tags.length === 0) return new Set<string>()
      const { data, error } = await db.from('contact_tags').select('contact_id').in('tag_id', tags)
      if (error) throw new Error(`funnel: ${error.message}`)
      return new Set(data.map((r) => r.contact_id as string))
    }

    const [rows, demos, pipelines, deals, calls, campaigns, runs, account] = await Promise.all([
      readMessages(),
      readDemos(),
      db.from('pipelines').select('id, stages:pipeline_stages(id, name, position)').eq('account_id', accountId).order('created_at'),
      db.from('deals').select('contact_id, stage_id, status, pipeline_id').eq('account_id', accountId),
      db.from('voice_calls').select('contact_id, started_at, scenario').eq('account_id', accountId).gte('started_at', before),
      db.from('broadcast_recipients').select('contact_id, sent_at, replied_at, broadcast:broadcasts!inner(name, account_id)').eq('broadcast.account_id', accountId).gte('replied_at', since),
      // ponytail: the newest 1,000 runs; past that, some show up as "on their own".
      db.from('automation_logs').select('contact_id, created_at, automation:automations(name)').eq('account_id', accountId).gte('created_at', before).order('created_at', { ascending: false }),
      db.from('accounts').select('own_medium').eq('id', accountId).single(),
    ])
    const broken = pipelines.error ?? deals.error ?? calls.error ?? campaigns.error ?? runs.error ?? account.error
    if (broken) throw new Error(`funnel: ${broken.message}`)

    const messages = rows.flatMap((m): FunnelMessage[] => {
      const c = m.conversations.contact
      if (!c || demos.has(c.id)) return []
      return [{ contactId: c.id, conversationId: m.conversations.id, name: c.name || c.phone || '—', fromClient: m.sender_type === 'customer', at: m.created_at, last: m.conversations.last_message_text ?? undefined }]
    })

    // What reached each one, and when they first wrote: from the oldest message to the newest.
    const known = new Map<string, { touches: Touch[]; wrote?: string }>()
    for (const m of [...rows].reverse()) {
      const c = m.conversations.contact
      if (!c) continue
      const who = known.get(c.id) ?? { touches: touchesOf(c) }
      known.set(c.id, who)
      const touch = who.wrote ? null : touchOf(m)
      if (touch) who.touches.push(touch)
      if (m.sender_type === 'customer') who.wrote ??= m.created_at
    }
    const reach = (rows: { contact_id: string | null }[], as: (row: never) => Reached) => {
      for (const row of rows) known.get(row.contact_id ?? '')?.touches.push(...touchesOf(as(row as never)))
    }
    reach(calls.data!, (row) => ({ voice_calls: [row] }))
    reach(campaigns.data!, (row) => ({ broadcast_recipients: [row] }))
    reach(runs.data!, (row) => ({ automation_logs: [row] }))
    const origins = new Map<string, Origin>([...known].flatMap(([id, { touches, wrote }]) => (wrote ? [[id, originOf(touches, wrote)]] : [])))

    const boards = pipelines.data as unknown as { id: string; stages: { id: string; name: string; position: number }[] }[]
    const allDeals = deals.data ?? []
    const open = allDeals.filter((d) => d.status === 'open')
    const board = boards.find((p) => p.id === busiestPipelineId(boards, open))

    const steps = clientFunnel(
      messages,
      allDeals
        .filter((d) => d.pipeline_id === board?.id)
        .map((d): FunnelDeal => ({ contactId: d.contact_id, stageId: d.stage_id, won: d.status === 'won', lost: d.status === 'lost' })),
      [...(board?.stages ?? [])].sort((a, b) => a.position - b.position),
    )

    return NextResponse.json(
      {
        steps: steps.map((s) => ({
          ...s,
          here: s.here.slice(0, MAX_LINES).map((p) => ({ ...p, origin: origins.get(p.id) })),
          waiting: s.here.length,
          reached: withPeople ? s.reached : [],
        })),
        sources: sourcesOf(steps.map((s) => ({ reached: s.reached, here: s.here.map((p) => p.id) })), (id) => origins.get(id), isMedium(account.data!.own_medium) ? account.data!.own_medium : null),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
