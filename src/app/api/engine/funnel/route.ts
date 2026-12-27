import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { findDemoTagIds } from '@/lib/contacts/demo-chat'
import { isMedium } from '@/lib/contacts/media'
import { parseOverviewRange } from '@/lib/dashboard/overview'
import { clientFunnel, type FunnelDeal, type FunnelMessage, type FunnelPerson } from '@/lib/engine/funnel'
import { loadOrigins, sourcesOf } from '@/lib/engine/origin'
import type { Move, Phase } from '@/lib/pipeline-path'
import { busiestPipelineId } from '@/lib/pipelines/busiest'
import { MAX_LINES } from '@/lib/stream'

const PAGE = 1000
// ponytail: reads the newest 10,000 messages of the period; move the
// count into a SQL function when an account writes more than that.
const PAGES = 10

/**
 * GET /api/engine/funnel?range=7[&people=1][&all=1]
 *
 * `people`: also the contact ids behind each step.
 * `all`: the sources count too whoever entered the pipeline without writing, as when they were called first.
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

    type Row = {
      sender_type: string
      created_at: string
      conversations: {
        id: string
        last_message_text: string | null
        contact: { id: string; name: string | null; phone: string | null } | null
      }
    }
    const readMessages = async () => {
      const rows: Row[] = []
      for (let page = 0; page < PAGES; page++) {
        const { data, error } = await db
          .from('messages')
          .select('sender_type, created_at, conversations!inner(id, account_id, last_message_text, contact:contacts(id, name, phone))')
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
    const readBuyers = async () => {
      const ids: string[] = []
      for (let page = 0; page < PAGES; page++) {
        const { data, error } = await db
          .from('customer_care')
          .select('contact_id')
          .eq('account_id', accountId)
          .not('last_order_at', 'is', null)
          .order('contact_id')
          .range(page * PAGE, (page + 1) * PAGE - 1)
        if (error) throw new Error(`funnel: ${error.message}`)
        ids.push(...data.map((c) => c.contact_id as string))
        if (data.length < PAGE) break
      }
      return new Set(ids)
    }
    const readDemos = async () => {
      const tags = await findDemoTagIds(db, accountId)
      if (tags.length === 0) return new Set<string>()
      const { data, error } = await db.from('contact_tags').select('contact_id').in('tag_id', tags)
      if (error) throw new Error(`funnel: ${error.message}`)
      return new Set(data.map((r) => r.contact_id as string))
    }

    const [rows, demos, pipelines, deals, account, calls, buyers] = await Promise.all([
      readMessages(),
      readDemos(),
      db.from('pipelines').select('id, stages:pipeline_stages(id, name, position, phase)').eq('account_id', accountId).order('created_at'),
      db.from('deals').select('contact_id, stage_id, status, pipeline_id, created_at, updated_at, moves:deal_moves(at, to_stage_id, to_phase)').eq('account_id', accountId).order('at', { referencedTable: 'moves' }),
      db.from('accounts').select('own_medium').eq('id', accountId).single(),
      db.from('voice_calls').select('contact_id, started_at').eq('account_id', accountId).gte('started_at', since).order('started_at', { ascending: false }),
      readBuyers(),
    ])
    const broken = pipelines.error ?? deals.error ?? account.error ?? calls.error
    if (broken) throw new Error(`funnel: ${broken.message}`)

    const messages = rows.flatMap((m): FunnelMessage[] => {
      const c = m.conversations.contact
      if (!c || demos.has(c.id)) return []
      return [{ contactId: c.id, conversationId: m.conversations.id, name: c.name || c.phone || '—', fromClient: m.sender_type === 'customer', at: m.created_at, last: m.conversations.last_message_text ?? undefined }]
    })

    // Talking on the phone is also being taken care of.
    for (const c of calls.data ?? []) if (c.contact_id) messages.push({ contactId: c.contact_id, conversationId: '', name: '', fromClient: false, at: c.started_at })

    const boards = pipelines.data as unknown as { id: string; stages: { id: string; name: string; position: number; phase: Phase | null }[] }[]
    const allDeals = deals.data ?? []
    const open = allDeals.filter((d) => d.status === 'open')
    const board = boards.find((p) => p.id === busiestPipelineId(boards, open))

    const steps = clientFunnel(
      messages,
      allDeals
        .filter((d) => d.pipeline_id === board?.id)
        .map((d): FunnelDeal => ({ contactId: d.contact_id, stageId: d.stage_id, won: d.status === 'won', lost: d.status === 'lost', at: d.updated_at, moves: d.moves as Move[] })),
      [...(board?.stages ?? [])].sort((a, b) => a.position - b.position),
      buyers,
    )
    // The same answer the pipeline gives for each one.
    const came = params.get('all') === '1'
      ? [...new Set([...steps[0].reached, ...allDeals.flatMap((d) => (d.contact_id && d.created_at >= since && !demos.has(d.contact_id) ? [d.contact_id as string] : []))])]
      : steps[0].reached
    const origins = await loadOrigins(db, came)

    const drawn = (people: FunnelPerson[]) => people.slice(0, MAX_LINES).map((p) => ({ ...p, origin: origins.get(p.id) }))
    return NextResponse.json(
      {
        steps: steps.map((s) => ({
          ...s,
          here: drawn(s.here),
          out: drawn(s.out),
          waiting: s.here.length,
          left: s.out.length,
          reached: withPeople ? s.reached : [],
        })),
        sources: sourcesOf(steps.map((s, i) => ({ reached: i === 0 ? came : s.reached, here: s.here.map((p) => p.id) })), (id) => origins.get(id), isMedium(account.data!.own_medium) ? account.data!.own_medium : null),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
