import { getT } from '@/lib/i18n/translate'

// The agent's own lines in a deal's notes. They carry a mark, so they never
// mix with what a person wrote, and each kind is replaced by its newest:
// what the chat says of them, what they said on the phone, what comes next.

const t = getT('AgentEngine')

export const AGENT_NOTE = '🤖 '
const NEXT = `${AGENT_NOTE}${t('nextAction')}: `
const CALL = `${AGENT_NOTE}${t('callNote')}: `

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Rewrites the agent's lines and leaves anything a person wrote untouched. */
export function mergeDealNotes(existing: string | null, update: { summary?: string; call?: string; next?: string }): string {
  const lines = (existing ?? '').split('\n')
  const own = (is: (line: string) => boolean) => lines.find((l) => l.startsWith(AGENT_NOTE) && is(l))
  const summary = update.summary ? AGENT_NOTE + oneLine(update.summary) : own((l) => !l.startsWith(NEXT) && !l.startsWith(CALL))
  const call = update.call ? CALL + oneLine(update.call) : own((l) => l.startsWith(CALL))
  const next = update.next ? NEXT + oneLine(update.next) : own((l) => l.startsWith(NEXT))
  const rest = lines.filter((l) => !l.startsWith(AGENT_NOTE)).join('\n').trim()
  return [summary, call, next, rest].filter(Boolean).join('\n')
}

/** The score it last wrote down, 0 when it never did. */
export const scoreIn = (notes: string | null | undefined): number =>
  Number(notes?.match(new RegExp(`^${AGENT_NOTE}\\D*(\\d+)/100`, 'mu'))?.[1] ?? 0)
