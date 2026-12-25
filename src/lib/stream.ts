// The shape of a process: every line is somebody who comes in from the
// left with the rest, goes through the agent, and falls out of the current
// at the stage where they are now. Pure geometry; stream components draw it.

export interface Traveler {
  id: string
  name: string
  /** The stage they are in, counting from 0, or OUT. */
  at: number
  /** Somebody is taking them forward. */
  moving: boolean
  /** How recently they moved, 0 to 1: it sets how fast their line runs. */
  pace: number
  /** What brought them in… */
  medium?: string
  /** …and which of the ways in that is, counting from the top. */
  from?: number
  /** Whose line this one comes out of, when that line opens. */
  was?: string
}

/** Room on the left for the ways in: how wide it is, and how high each one leaves from. */
export interface Lead {
  width: number
  gates: number[]
}

export interface Strand {
  id: string
  was?: string
  moving: boolean
  pace: number
  /** x, y, x, y… always SAMPLES points, evenly apart, so one shape can turn into another. */
  path: Float32Array
  /** How long the line is, in pixels. */
  length: number
  /** The fraction of it that runs with the current, before falling. */
  level: number
  /** They left the path… */
  out: boolean
  /** …and go down with the others who did, as one thread. How far from it each one falls when it opens. */
  fan: number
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
const EDGE = 16
/** `at` of whoever left the path: from the agent they go down, not on. */
export const OUT = -1
/** Where the agent stands: that part of the lead, and of the height. */
export const HUB = { x: 0.8, y: 0.4 }
/** Where the lines of the ways in begin: that part of the lead. */
export const GATE = 0.55
/** By here they are level with the agent, under its plate: none runs over its name. */
const DOOR = HUB.x - 0.075

type Point = [x: number, y: number]
/** From one height to another without a corner. */
const glide = ([x, y]: Point, to: Point): Point[] =>
  Array.from({ length: 17 }, (_, k) => {
    const u = k / 16
    return [x + (to[0] - x) * u, y + (to[1] - y) * u * u * (3 - 2 * u)]
  })
/** A quarter turn, from running across to falling. */
const turn = ([x, y]: Point, to: Point): Point[] =>
  Array.from({ length: 21 }, (_, a) => {
    const angle = (Math.PI / 2) * (a / 20)
    return [x + (to[0] - x) * Math.sin(angle), to[1] - (to[1] - y) * Math.cos(angle)]
  })

/**
 * One line per person inside a box. Who goes furthest runs on top, so no
 * line crosses another, and each stage gets its own in the order given.
 * With a `lead`, each one leaves its way in and goes through the agent:
 * from there it goes on, or down with the rest of those who left the path.
 */
export function processStrands(people: Traveler[], stages: number, w: number, h: number, lead?: Lead): Strand[] {
  const step = perLine(people.length)
  const last = lead ? OUT : 0
  const shown = (step === 1 ? people : people.filter((_, i) => i % step === 0)).filter((p) => p.at >= last && p.at < stages)
  if (!shown.length || w <= 0) return []
  const left = lead?.width ?? 0
  const column = (w - left) / stages
  const hub = lead && { x: left * HUB.x, y: h * HUB.y }
  // Who is still to leave each way in: the highest in the current goes first.
  const leaving = (lead?.gates ?? []).map((y, gate) => ({ y, all: shown.filter((p) => p.from === gate).length, gone: 0 }))
  // Those of the first stage fall as they leave the agent; the current is of the ones that go on.
  const going = shown.filter((p) => p.at > 0).length
  const dy = hub ? Math.min(10, (hub.y - TOP) / Math.max(1, going - 1)) : Math.min(7, (h * 0.46) / shown.length)
  const top = hub ? hub.y - Math.max(0, going - 1) * dy : TOP
  let above = 0 // lines of later stages, which run above
  const strands: Strand[] = []
  for (let at = stages - 1; at >= last; at--) {
    const here = shown.filter((p) => p.at === at)
    const dx = at === OUT ? Math.min(3, 60 / here.length) : Math.min(20, (column - EDGE * 2) / Math.max(1, here.length - 1))
    // Backwards: the last one of the stage is its highest line.
    here.map((p, i) => [p, i] as const).reverse().forEach(([p, i]) => {
      // The first of the stage falls first: it is the lowest line of its group.
      const rank = above + here.length - 1 - i
      const y = top + rank * dy
      const x = hub && at === OUT ? hub.x : left + column * at + EDGE + i * dx
      const fall = x - TURN - i * dx
      const points: Point[] = []
      if (hub) {
        const inside: Point = [hub.x, hub.y + (rank - (shown.length - 1) / 2) * Math.min(2, 28 / shown.length)]
        const gate = p.from === undefined ? undefined : leaving[p.from]
        if (gate) points.push(...glide([left * GATE, gate.y + (gate.gone++ - (gate.all - 1) / 2) * Math.min(1.6, 24 / gate.all)], [left * DOOR, inside[1]]), inside)
        if (at === OUT) points.push([x, hub.y + 20])
        else if (at === 0) points.push(...turn(inside, [x, Math.min(inside[1] + x - hub.x, h - 10)]))
        // All of them open as far, whatever stage they go to: that way none crosses.
        else points.push(...glide(inside, [Math.min(hub.x + 170, left + column + EDGE - TURN - 1), y]))
      }
      if (!hub) points.push([Math.min(-8, fall - 1), y])
      if (!hub || at > 0) points.push(...turn([fall, y], [x, Math.min(y + TURN + i * dy, h - 10)]))
      points.push([x, at === OUT ? h : h - 9])
      const { path, length } = even(points)
      const runs = hub && at === OUT ? length - (h - hub.y) : hub && at === 0 ? 0 : Math.max(0, fall - Math.max(0, points[0][0]))
      strands.push({ id: p.id, was: p.was, moving: p.moving, pace: p.pace, path, length, level: runs / length, out: at === OUT, fan: at === OUT ? (i - (here.length - 1) / 2) * dx : 0 })
    })
    above += here.length
  }
  return strands
}

/** The stage where most people stopped, or null when everybody moves. */
export function needleOf(people: Pick<Traveler, 'at' | 'moving'>[]): { at: number; stopped: number } | null {
  const by = new Map<number, number>()
  for (const p of people) if (!p.moving) by.set(p.at, (by.get(p.at) ?? 0) + 1)
  let worst: { at: number; stopped: number } | null = null
  for (const [at, stopped] of by) if (stopped > (worst?.stopped ?? 0)) worst = { at, stopped }
  return worst
}
