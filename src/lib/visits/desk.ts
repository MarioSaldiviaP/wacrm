import type { AgentExecContext } from '@/lib/ai/agent/execute'
import { isVisitStep, str, type AgentToolInput } from '@/lib/ai/agent/tools'
import { VISIT_RESULT } from '@/lib/ai/agent/visit-tools'
import { momentAt, type VisitOutcome } from './plan'
import { officeOf, visitMoved, visitSaid } from './run'
import { bookVisit, openVisit, type VisitRow } from './store'
import { visitWhen } from './templates'

// What the assistant can do with a visit from the chat: write down the one
// they ask for and what they say about it. Confirming is for a person.

export interface VisitDesk {
  /** What it reads about the visit in hand; '' when there is none. */
  about: string
  /** They asked for one: it waits for somebody of the team to confirm it. */
  request: (input: AgentToolInput) => Promise<void>
  /** They said something about the one they have. */
  note: (input: AgentToolInput) => Promise<string>
}

const RESULT: Record<string, VisitOutcome> = {
  le_intereso: 'interested', lo_piensa: 'thinking', no_le_intereso: 'declined', no_fue: 'no_show',
}

/** The visit as one line of the person's file. In Spanish, like the rest of it. */
function describeVisit(visit: VisitRow, zone: string, now: number): string {
  const what = `Visita: «${visit.title}»`
  if (visit.status === 'todo') {
    return visit.starts_at
      ? `${what}, pedida para el ${visitWhen(visit.starts_at, zone, 'es')}. El equipo todavía no la confirma.`
      : `${what}, pedida, sin día y hora todavía.`
  }
  if (!visit.starts_at) return `${what}, el equipo la está viendo.`
  if (Date.parse(visit.starts_at) > now) {
    const who = visit.seller ? `, con ${visit.seller}` : ''
    return `${what}, ${visitWhen(visit.starts_at, zone, 'es')}${who}. Confirmada por el equipo.${visit.attending_at ? ' Ya dijo que va.' : ''}`
  }
  return `${what}, fue el ${visitWhen(visit.starts_at, zone, 'es', false)}. Todavía no cuenta cómo le fue${visit.asked_at ? ', y ya se lo preguntamos' : ''}.`
}

type Chat = Pick<AgentExecContext, 'db' | 'accountId' | 'contactId' | 'demoChat' | 'profile'>

/** Null where visits are not looked after, and in the team's own tests. */
export async function loadVisitDesk({ db, accountId, contactId, demoChat, profile }: Chat): Promise<VisitDesk | null> {
  if (demoChat) return null
  const { data: account } = await db.from('accounts').select('visits_on').eq('id', accountId).maybeSingle()
  if (!account?.visits_on) return null
  const office = await officeOf(db, accountId)
  const current = () => openVisit(db, accountId, contactId)
  const who = { accountId, contactId, source: 'agent' as const }
  const momentIn = (input: AgentToolInput) => momentAt(str(input, 'fecha'), str(input, 'hora'), office.zone)?.toISOString() ?? null
  const open = await current()

  return {
    about: open ? describeVisit(open, office.zone, Date.now()) : '',
    async request(input) {
      if (!isVisitStep(profile)) return
      const visit = await current()
      // One already agreed is changed with the other tool, never from here.
      if (visit?.status === 'doing') return
      const at = momentIn(input)
      const what = str(input, 'que').slice(0, 120) || visit?.title || profile!.stepLabel
      await bookVisit(db, who, visit, {
        // Without an exact hour, their own words are all there is.
        title: at || visit ? what : [what, str(input, 'cuando')].filter(Boolean).join(' · ').slice(0, 200),
        starts_at: at ?? visit?.starts_at ?? null,
        confirmed: false,
      })
    },
    async note(input) {
      const visit = await current()
      if (!visit) return VISIT_RESULT.none
      const said = { reason: str(input, 'motivo'), detail: str(input, 'detalle'), by: 'customer' as const }
      const what = str(input, 'que_paso')
      const happened = !!visit.starts_at && Date.parse(visit.starts_at) < Date.now()

      if (what === 'va') {
        if (visit.status !== 'doing') return VISIT_RESULT.unconfirmed
        const { error } = await db.from('care_items').update({ attending_at: new Date().toISOString() }).eq('id', visit.id)
        if (error) throw new Error(`visit: ${error.message}`)
        return VISIT_RESULT.going
      }
      if (what === 'cambia') {
        const moved = await bookVisit(db, who, visit, { starts_at: momentIn(input), confirmed: false })
        await visitMoved(db, office, moved, said.detail)
        return VISIT_RESULT.moved
      }
      // Before going, not wanting it any more is not going.
      if (what === 'cancela' || (!happened && (what === 'no_le_intereso' || what === 'no_fue'))) {
        await visitSaid(db, office, visit, { ...said, outcome: 'cancelled' })
        return VISIT_RESULT.cancelled
      }
      if (!happened) return VISIT_RESULT.early
      if (!RESULT[what]) return VISIT_RESULT.none
      await visitSaid(db, office, visit, { ...said, outcome: RESULT[what] })
      return VISIT_RESULT.noted
    },
  }
}
