import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { findDemoTagIds } from '@/lib/contacts/demo-chat'
import { parseOverviewRange } from '@/lib/dashboard/overview'
import { clientFunnel, type FunnelDeal, type FunnelMessage } from '@/lib/engine/funnel'
import { busiestPipelineId } from '@/lib/pipelines/busiest'

const PAGE = 1000
// ponytail: reads the newest 10,000 messages of the period; move the
// count into a SQL function when an account writes more than that.
const PAGES = 10

/**
 * GET /api/engine/funnel?range=7[&people=1]
 *
 * `people`: also the contact ids behind each step.
 *
 * Any member: who wrote in the period and how far each one got, from the
 * first message to the last stage of the busiest pipeline. Demo chats
 * are tests, so they stay out.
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
      conversations: { id: string; last_message_text: string | null; contact: { id: string; name: string | null; phone: string | null } | null }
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
    const readDemos = async () => {
      const tags = await findDemoTagIds(db, accountId)
      if (tags.length === 0) return new Set<string>()
      const { data, error } = await db.from('contact_tags').select('contact_id').in('tag_id', tags)
      if (error) throw new Error(`funnel: ${error.message}`)
      return new Set(data.map((r) => r.contact_id as string))
    }

    const [rows, demos, pipelines, deals] = await Promise.all([
      readMessages(),
      readDemos(),
      db.from('pipelines').select('id, stages:pipeline_stages(id, name, position)').eq('account_id', accountId).order('created_at'),
      db.from('deals').select('contact_id, stage_id, status, pipeline_id').eq('account_id', accountId),
    ])
    const broken = pipelines.error ?? deals.error
    if (broken) throw new Error(`funnel: ${broken.message}`)

    const messages = rows.flatMap((m): FunnelMessage[] => {
      const c = m.conversations.contact
      if (!c || demos.has(c.id)) return []
      return [{ contactId: c.id, conversationId: m.conversations.id, name: c.name || c.phone || '—', fromClient: m.sender_type === 'customer', at: m.created_at, last: m.conversations.last_message_text ?? undefined }]
    })
    const boards = pipelines.data as unknown as { id: string; stages: { id: string; name: string; position: number }[] }[]
    const allDeals = deals.data ?? []
    const open = allDeals.filter((d) => d.status === 'open')
    const board = boards.find((p) => p.id === busiestPipelineId(boards, open))

    return NextResponse.json(
      {
        steps: clientFunnel(
          messages,
          allDeals
            .filter((d) => d.pipeline_id === board?.id)
            .map((d): FunnelDeal => ({ contactId: d.contact_id, stageId: d.stage_id, won: d.status === 'won' })),
          [...(board?.stages ?? [])].sort((a, b) => a.position - b.position),
        ).map((s) => ({ ...s, here: s.here.slice(0, 3), waiting: s.here.length, reached: withPeople ? s.reached : [] })),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
