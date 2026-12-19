import type { TranscriptTurn } from './call-event'
import type { DemoRecord } from './demo'

/** The few fields the figures need; a full call row fits too. */
export type CallFigures = Pick<DemoRecord, 'answered' | 'interest' | 'next_step' | 'outcome'> & {
  status: 'started' | 'done' | 'failed'
  duration_secs: number | null
  cost_usd: number | string | null
  started_at?: string
  accepts_whatsapp?: boolean | null
}

/** Agreed something and nobody has written what came of it. */
export const needsFollowUp = (c: Pick<CallFigures, 'next_step' | 'outcome'>) =>
  !!c.next_step && !c.outcome

export function callStats(calls: CallFigures[]) {
  // A call still ringing is neither answered nor missed yet.
  const ended = calls.filter((c) => c.status !== 'started')
  return {
    total: calls.length,
    ended: ended.length,
    answered: ended.filter((c) => c.answered).length,
    writes: calls.filter((c) => c.accepts_whatsapp).length,
    interested: calls.filter((c) => c.interest === 'high' || c.interest === 'medium').length,
    minutes: Math.round(calls.reduce((s, c) => s + (c.duration_secs ?? 0), 0) / 60),
    costUsd: calls.reduce((s, c) => s + Number(c.cost_usd ?? 0), 0),
    followUps: calls.filter(needsFollowUp).length,
  }
}

/** Calls on each of the last `days` local days, oldest first. */
export function callsPerDay(calls: CallFigures[], days: number, now = new Date()): number[] {
  const perDay = new Map<string, number>()
  for (const c of calls) {
    if (!c.started_at) continue
    const day = new Date(c.started_at).toDateString()
    perDay.set(day, (perDay.get(day) ?? 0) + 1)
  }
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i))
    return perDay.get(day.toDateString()) ?? 0
  })
}

/** Each turn with how long it lasted: until the next one began. */
export function speakingTurns(transcript: TranscriptTurn[], duration: number | null) {
  return transcript.map((turn, i) => ({
    ...turn,
    seconds: Math.max(1, (transcript[i + 1]?.at ?? duration ?? turn.at) - turn.at),
  }))
}
