import { hashOf } from '@/lib/stream'
import type { TranscriptTurn } from '@/lib/voice/call-event'
import type { SheetContent } from './sheet'

// ============================================================
// A call as something to look at while it is heard: how open the voice
// is at every point, whose it is, and what is being said.
// ============================================================

/** What people say, without the stumbles of saying it. */
export const tidy = (text: string) =>
  text
    .replace(/["“”]/g, '')
    // Words cut half way: «produ-- ».
    .replace(/[\p{L}\d]+--\s*/gu, '')
    .replace(/(^|[\s,.])(?:eh|em|mmm+)(?=[\s,.])[,.]?/giu, '$1')
    // «es, es, es la coordinación».
    .replace(/(?<![\p{L}\d])([\p{L}]+)(?:,?\s+\1)+(?![\p{L}\d])/giu, '$1')
    .replace(/\s+([,.])/g, '$1')
    .replace(/([,.])(?:\s*,)+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()

/**
 * The voice across a width of `n` points: how open it is, 0 to 1, and
 * who has it. From the recording when it was measured; otherwise from
 * the turns, with the unevenness of somebody talking.
 */
export function voiceShape({ turns, seconds, peaks }: SheetContent['call'], n: number) {
  const open = new Float32Array(n)
  const theirs = new Uint8Array(n)
  const raw = new Float32Array(n)
  for (let i = 0, turn = 0; i < n; i++) {
    const at = (seconds * i) / Math.max(1, n - 1)
    while (turn < turns.length - 1 && turns[turn + 1].at <= at) turn++
    theirs[i] = turns[turn]?.role === 'user' ? 1 : 0
    if (peaks?.length) {
      raw[i] = (peaks[Math.min(peaks.length - 1, Math.round((at / seconds) * peaks.length))] ?? 0) / 99
    } else if (turns[turn]) {
      const end = turns[turn + 1]?.at ?? seconds
      const inside = Math.min(at - turns[turn].at, end - at)
      raw[i] = inside <= 0.4 ? 0.04 : 0.35 + 0.6 * hashOf(`${turn}:${Math.round(at * 2)}`)
    }
  }
  // Words become phrases: each point leans on the ones around it.
  const reach = Math.max(2, Math.round(n / 170))
  for (let i = 0; i < n; i++) {
    let sum = 0
    let weight = 0
    for (let k = -reach; k <= reach; k++) {
      const w = 1 - Math.abs(k) / (reach + 1)
      const v = raw[Math.min(n - 1, Math.max(0, i + k))]
      sum += v * w
      weight += w
    }
    open[i] = Math.min(1, sum / weight)
  }
  return { open, theirs }
}

export interface Caption {
  at: number
  role: TranscriptTurn['role']
  text: string
}

/** What is said, in pieces short enough to read while it is said. */
export function captionsOf(turns: TranscriptTurn[], seconds: number, max = 96): Caption[] {
  return turns.flatMap((turn, i) => {
    const text = tidy(turn.text)
    const pieces: string[] = []
    let rest = text
    while (rest.length > max) {
      const head = rest.slice(0, max)
      // At the end of a phrase when there is one far enough; if not, between two words.
      const phrase = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf(', '), head.lastIndexOf(': ')) + 1
      const cut = phrase > max * 0.45 ? phrase : Math.max(1, head.lastIndexOf(' '))
      pieces.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) pieces.push(rest)
    const lasts = Math.max(1, (turns[i + 1]?.at ?? seconds) - turn.at)
    let said = 0
    return pieces.map((piece) => {
      const at = turn.at + (lasts * said) / Math.max(1, text.length)
      said += piece.length
      return { at, role: turn.role, text: piece }
    })
  })
}
