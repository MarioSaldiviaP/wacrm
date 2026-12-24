// The shape of a process: every line is somebody who comes in from the
// left with the rest, and falls out of the current at the stage where
// they are now. Pure geometry; stream components draw it.

export interface Traveler {
  id: string
  name: string
  /** The stage they are in, counting from 0. */
  at: number
  /** Somebody is taking them forward. */
  moving: boolean
  /** How recently they moved, 0 to 1: it sets how fast their line runs. */
  pace: number
  /** Which way in they came through, counting from the top… */
  from?: number
  /** …and the medium. */
  medium?: string
}

/** Room on the left for the ways in: how wide it is and how many there are. */
export interface Lead {
  width: number
  gates: number
}

export interface Strand {
  id: string
  moving: boolean
  pace: number
  /** x, y, x, y… always SAMPLES points, evenly apart, so one shape can turn into another. */
  path: Float32Array
  /** How long the line is, in pixels. */
  length: number
  /** The fraction of it that runs with the current, before falling. */
  level: number
}

export const SAMPLES = 72
/** More lines than this say nothing new: each one then stands for several people. */
export const MAX_LINES = 90
/** Nobody touched it in this long: it stopped. */
export const STOPPED_MS = 7 * 86_400_000

export const ease = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3
/** The same number for the same id, 0 to 1. */
export function hashOf(id: string) {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return ((h >>> 0) % 1000) / 1000
}

/** 1 = touched now, 0 = at the limit where it counts as stopped. */
export const paceOf = (iso: string | null | undefined, now: number) =>
  iso ? Math.min(1, Math.max(0, 1 - (now - Date.parse(iso)) / STOPPED_MS)) : 0

/** How many people each line stands for. */
export const perLine = (people: number) => Math.max(1, Math.ceil(people / MAX_LINES))

/** The same line with its points evenly apart, and how long it is. */
export function even(points: [number, number][], samples = SAMPLES): { path: Float32Array; length: number } {
  const far = [0]
  for (let i = 1; i < points.length; i++) far.push(far[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  const length = far[far.length - 1]
  const path = new Float32Array(samples * 2)
  for (let s = 0, i = 1; s < samples; s++) {
    const d = (length * s) / (samples - 1)
    while (i < points.length - 1 && far[i] < d) i++
    const k = far[i] > far[i - 1] ? (d - far[i - 1]) / (far[i] - far[i - 1]) : 0
    path[s * 2] = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * k
    path[s * 2 + 1] = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * k
  }
  return { path, length }
}

const TOP = 14
const TURN = 34
const EDGE = 21
/** Where the lines of all the ways in mix into one current. */
export const MIX = 72

/**
 * One line per person inside a box. Who goes furthest runs on top, so no
 * line ever crosses another, and each stage gets its own in the order given.
 * With a `lead`, each one leaves its way in and joins the current from there.
 */
export function processStrands(people: Traveler[], stages: number, w: number, h: number, lead?: Lead): Strand[] {
  const step = perLine(people.length)
  const shown = (step === 1 ? people : people.filter((_, i) => i % step === 0)).filter((p) => p.at >= 0 && p.at < stages)
  if (!shown.length || w <= 0) return []
  const left = lead?.width ?? 0
  const column = (w - left) / stages
  // Who is still to leave each way in: the highest in the current goes first.
  const leaving = Array.from({ length: lead?.gates ?? 0 }, (_, gate) => ({ all: shown.filter((p) => p.from === gate).length, gone: 0 }))
  const dy = Math.min(7, (h * 0.46) / shown.length)
  let below = 0 // lines of later stages, which run above
  const out: Strand[] = []
  for (let at = stages - 1; at >= 0; at--) {
    const here = shown.filter((p) => p.at === at)
    const dx = Math.min(20, (column - EDGE * 2) / Math.max(1, here.length - 1))
    // Backwards: the last one of the stage is its highest line.
    here.map((p, i) => [p, i] as const).reverse().forEach(([p, i]) => {
      // The first of the stage falls first: it is the lowest line of its group.
      const y = TOP + (below + here.length - 1 - i) * dy
      const x = left + column * at + EDGE + i * dx
      const rx = TURN + i * dx
      const ry = Math.min(TURN + i * dy, h - 10 - y)
      const gate = lead && p.from !== undefined ? leaving[p.from] : undefined
      const start = gate ? left - MIX : Math.min(left - 8, x - rx - 1)
      const points: [number, number][] = gate ? [] : [[start, y]]
      if (lead && gate) {
        const spread = Math.min(1.6, 16 / gate.all)
        const from = [start, (h * (p.from! + 0.5)) / lead.gates + (gate.gone++ - (gate.all - 1) / 2) * spread]
        const to = Math.min(left, x - rx - 1)
        for (let k = 0; k <= 16; k++) {
          const u = k / 16
          points.push([from[0] + (to - from[0]) * u, from[1] + (y - from[1]) * u * u * (3 - 2 * u)])
        }
      }
      for (let a = 0; a <= 20; a++) {
        const angle = (Math.PI / 2) * (a / 20)
        points.push([x - rx + rx * Math.sin(angle), y + ry - ry * Math.cos(angle)])
      }
      points.push([x, h - 9])
      const { path, length } = even(points)
      out.push({ id: p.id, moving: p.moving, pace: p.pace, path, length, level: Math.max(0, x - rx - Math.max(0, start)) / length })
    })
    below += here.length
  }
  return out
}

/** The stage where most people stopped, or null when everybody moves. */
export function needleOf(people: Pick<Traveler, 'at' | 'moving'>[]): { at: number; stopped: number } | null {
  const by = new Map<number, number>()
  for (const p of people) if (!p.moving) by.set(p.at, (by.get(p.at) ?? 0) + 1)
  let worst: { at: number; stopped: number } | null = null
  for (const [at, stopped] of by) if (stopped > (worst?.stopped ?? 0)) worst = { at, stopped }
  return worst
}
