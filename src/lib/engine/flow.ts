// The dashboard's moving strip: what happened with each client, in order.

/** Where a client passes through, left to right. */
export const STATIONS = ['received', 'answered', 'followUp', 'call', 'deal'] as const
export type Station = (typeof STATIONS)[number]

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

/** Each client once, at the station of their newest event; newest client first. */
export function whereClientsAre(events: FlowEvent[]): Record<Station, FlowEvent[]> {
  const out = Object.fromEntries(STATIONS.map((s) => [s, []])) as unknown as Record<Station, FlowEvent[]>
  const seen = new Set<string>()
  for (const e of [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    if (seen.has(e.contactId)) continue
    seen.add(e.contactId)
    out[e.station].push(e)
  }
  return out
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
  events: FlowEvent[]
  pieces: Piece[]
}
