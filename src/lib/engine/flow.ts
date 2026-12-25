// The dashboard's moving strip: what happened with each client, in order.

/** What can happen with a client. */
export type Station = 'received' | 'answered' | 'followUp' | 'call' | 'deal'

export interface FlowEvent {
  id: string
  station: Station
  at: string
  contactId: string
  name: string
  href: string
}

/** A bot message the model did not write was sent by a sequence, a flow or a broadcast. */
export function messageStation(m: { sender_type: string; ai_generated: boolean | null }): Station {
  if (m.sender_type === 'customer') return 'received'
  return m.sender_type === 'bot' && !m.ai_generated ? 'followUp' : 'answered'
}

export const PIECES = [
  'whatsapp', 'agent', 'knowledge', 'sequences', 'templates', 'voice',
  'pipeline', 'flows', 'broadcasts', 'quickReplies', 'teamAlert',
] as const
export type PieceKey = (typeof PIECES)[number]

export interface Piece {
  key: PieceKey
  configured: boolean
  count?: number
  /** Last time someone touched its configuration, and who. */
  setAt?: string | null
  setBy?: string | null
}

export interface EngineData {
  counts: Record<Station, number>
  /** Of the answers, the ones the agent wrote. */
  byAgent: number
  events: FlowEvent[]
  pieces: Piece[]
}
