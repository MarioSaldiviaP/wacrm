'use client'

import { useCallback, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'

import { ease, hashOf, processStrands, SAMPLES, type Strand, type Traveler } from '@/lib/stream'
import { cn } from '@/lib/utils'
import { lightOf, MotionCanvas, type Frame } from './motion-canvas'

interface Line extends Strand {
  /** Where it was before the last change. */
  from: Float32Array | null
  /** Where it is going through, without the sway of the current. */
  base: Float32Array
  /** What is on screen. */
  now: Float32Array
  /** How lit it is, 0 to 1: it comes and goes, never at once. */
  glow: number
}
interface Picture {
  people: Traveler[] | null
  stages: number
  w: number
  h: number
  /** Where the current starts, past the ways in. */
  left: number
  since: number
  first: boolean
  lines: Line[]
  /** When it was last drawn. */
  t: number
  /** How present the hand is, 0 to 1. */
  near: number
}
/** How far the hand is felt, in pixels. */
const REACH = 64

const DOT = 3.5
const COMET = 9

/** The whole line, smoothed through its points. */
export function trace(ctx: CanvasRenderingContext2D, path: Float32Array) {
  const last = path.length / 2 - 1
  ctx.beginPath()
  ctx.moveTo(path[0], path[1])
  for (let i = 1; i < last; i++) {
    const x = path[i * 2]
    const y = path[i * 2 + 1]
    ctx.quadraticCurveTo(x, y, (x + path[i * 2 + 2]) / 2, (y + path[i * 2 + 3]) / 2)
  }
  ctx.lineTo(path[last * 2], path[last * 2 + 1])
}

/** Where a line is at a fraction of its length. */
export function along(path: Float32Array, u: number): [number, number] {
  const last = path.length / 2 - 1
  const f = Math.min(1, Math.max(0, u)) * last
  const i = Math.min(last - 1, Math.floor(f))
  const k = f - i
  return [path[i * 2] + (path[i * 2 + 2] - path[i * 2]) * k, path[i * 2 + 1] + (path[i * 2 + 3] - path[i * 2 + 1]) * k]
}

/** Marks that run along a line, the faster the more recent it is. Returns how close one is to arriving. */
export function run(ctx: CanvasRenderingContext2D, line: { path: Float32Array; length: number }, t: number, pace: number, seed: number, strength = 1) {
  const { path, length } = line
  const speed = 46 + 74 * pace
  const every = 210 + 170 * seed
  let arrival = 0
  ctx.lineCap = 'round'
  ctx.lineWidth = 2.25
  for (let s = (t * speed + seed * every * 3) % every; s < length + speed; s += every) {
    if (s > length) {
      arrival = Math.max(arrival, 1 - (s - length) / speed)
      continue
    }
    for (let j = 0; j < COMET && s - j * 4 > 0; j++) {
      const a = along(path, (s - j * 4) / length)
      const b = along(path, (s - (j + 1) * 4) / length)
      ctx.globalAlpha = strength * (1 - j / COMET)
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
  }
  return arrival
}

/**
 * A process at work: one line per person, falling at the stage where
 * they are. Lit and running: somebody takes them forward. Grey, still
 * and hollow: nobody does. There is no other colour to learn. Under the
 * hand they answer as strings do: the ones it touches light up and ring.
 */
export function ProcessStream({
  people,
  stages,
  gates = 0,
  gateRef,
  lit,
  onLit,
  onPick,
  tell,
  paused,
  className,
}: {
  /** In the order each stage lists them. */
  people: Traveler[]
  /** How many stages the process has. */
  stages: number
  /** How many ways in there are, and what stands over them: it is as wide. */
  gates?: number
  gateRef?: RefObject<HTMLElement | null>
  /** The people to bring forward; the rest step back. */
  lit?: ReadonlySet<string> | null
  /** The one under the pointer. */
  onLit?: (ids: ReadonlySet<string> | null) => void
  onPick?: (id: string) => void
  /** What to say about one of them under their name. */
  tell?: (id: string) => ReactNode
  paused?: boolean
  className?: string
}) {
  const [tip, setTip] = useState<{ who: Traveler; x: number; y: number } | null>(null)
  const picture = useRef<Picture>({ people: null, stages: 0, w: 0, h: 0, left: 0, since: 0, first: true, lines: [], t: 0, near: 0 })
  const hand = useRef({ x: 0, y: 0, on: false })
  const under = useRef<string | null>(null)

  const draw = useCallback(
    (frame: Frame) => {
      const { ctx, t, still, ink, ...box } = frame
      // Taller than wide: the same current, running down instead of across.
      const down = box.h > box.w
      const [w, h] = down ? [box.h, box.w] : [box.w, box.h]
      if (down) ctx.transform(0, 1, 1, 0, 0, 0)
      const pic = picture.current
      if (pic.people !== people || pic.w !== w || pic.h !== h || pic.stages !== stages) {
        const before = new Map(pic.w === w ? pic.lines.map((l) => [l.id, l]) : [])
        const left = gates ? (gateRef?.current?.offsetWidth ?? 0) : 0
        pic.lines = processStrands(people, stages, w, h, gates ? { width: left, gates } : undefined).map((s) => {
          const was = before.get(s.id)
          return { ...s, from: was?.base.slice() ?? null, base: s.path.slice(), now: s.path.slice(), glow: was?.glow ?? 0 }
        })
        pic.first = pic.people === null || (pic.first && t < 0.5)
        Object.assign(pic, { people, stages, w, h, left, since: t })
      }
      const lines = pic.lines
      const front = (l: Line) => !lit || lit.has(l.id)
      const light = lightOf(frame, w)
      const soon = still ? 1 : 1 - Math.exp((pic.t - t) * 9)
      pic.t = t
      pic.near += (Number(hand.current.on) - pic.near) * soon
      const one = lit?.size === 1
      const swing = Math.min(2.2, (h * 0.46) / Math.max(1, lines.length) / 3)

      lines.forEach((l, i) => {
        // The first time they come in one after the other; later, a line only flows to its new place.
        const k = still ? 1 : ease((t - pic.since - (l.from ? 0 : pic.first ? Math.min(0.9, i * 0.022) : 0)) / 1.1)
        let touch = 0
        for (let s = 0; s < SAMPLES; s++) {
          const u = s / (SAMPLES - 1)
          if (l.from) {
            l.base[s * 2] = l.from[s * 2] + (l.path[s * 2] - l.from[s * 2]) * k
            l.base[s * 2 + 1] = l.from[s * 2 + 1] + (l.path[s * 2 + 1] - l.from[s * 2 + 1]) * k
          } else {
            const [x, y] = along(l.path, u * k)
            l.base[s * 2] = x
            l.base[s * 2 + 1] = y
          }
          const x = l.base[s * 2]
          const free = l.moving && l.level ? Math.min(1, Math.max(0, (l.level - u) / l.level) * 2.5, Math.max(0, x - pic.left) / 90) : 0
          l.now[s * 2] = x
          l.now[s * 2 + 1] = l.base[s * 2 + 1] + Math.sin(x * 0.012 - t * 0.9) * swing * free
          const far = pic.near > 0.01 ? Math.hypot(x - hand.current.x, l.base[s * 2 + 1] - hand.current.y) / REACH : 9
          if (far > 2.5) continue
          const pull = Math.exp(-far * far) * pic.near
          touch = Math.max(touch, pull)
          if (l.moving) l.now[s * 2 + 1] += Math.sin(t * 17 + i * 1.7 + x * 0.05) * 1.6 * pull
        }
        const target = !front(l) ? 0.13 : one ? 1 : lit ? 0.85 : (l.moving ? 0.56 : 0.45) + 0.4 * touch
        l.glow += (target - l.glow) * soon
      })

      const ordered = [...lines].sort((a, b) => Number(front(a)) - Number(front(b)) || Number(a.moving) - Number(b.moving))
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'

      // The bed of the current: what moves has body.
      ctx.strokeStyle = light
      ctx.lineWidth = 13
      for (const l of ordered) {
        if (!l.moving) continue
        ctx.globalAlpha = l.glow * 0.085
        trace(ctx, l.now)
        ctx.stroke()
      }

      for (const l of ordered) {
        ctx.strokeStyle = l.moving ? light : ink.muted
        ctx.lineWidth = 1.25 + Math.max(0, l.glow - 0.6) * 2.5
        ctx.globalAlpha = l.glow
        trace(ctx, l.now)
        ctx.stroke()
      }

      for (const l of ordered) {
        const on = front(l)
        const [x, y] = along(l.now, 1)
        if (l.moving && !still) {
          ctx.strokeStyle = light
          const arrival = run(ctx, { path: l.now, length: l.length }, t, l.pace, hashOf(l.id), Math.min(1, l.glow * 1.7))
          if (arrival > 0 && on) {
            ctx.globalAlpha = arrival * 0.55
            ctx.lineWidth = 1.25
            ctx.beginPath()
            ctx.arc(x, y, DOT + 6 * (1 - arrival), 0, Math.PI * 2)
            ctx.stroke()
          }
        }
        ctx.globalAlpha = Math.min(1, 0.1 + l.glow * 1.7)
        ctx.beginPath()
        ctx.arc(x, y, one && on ? DOT + 2 : DOT, 0, Math.PI * 2)
        ctx.fillStyle = l.moving ? light : ink.card
        ctx.fill()
        if (l.moving) continue
        ctx.lineWidth = 1.5
        ctx.strokeStyle = one && on ? ink.text : ink.muted
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    },
    [people, stages, gates, gateRef, lit],
  )

  /** From the box to the drawing, and back: they differ when it runs down. */
  const turn = (box: DOMRect, x: number, y: number) => (box.height > box.width ? [y, x] : [x, y])

  /** The line closest to the pointer. */
  const find = (e: MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const [x, y] = turn(box, e.clientX - box.left, e.clientY - box.top)
    let best: { line: Line; far: number } | null = null
    for (const line of picture.current.lines) {
      for (let s = 0; s < SAMPLES; s++) {
        const far = Math.hypot(line.now[s * 2] - x, line.now[s * 2 + 1] - y)
        if (far < 14 && far < (best?.far ?? Infinity)) best = { line, far }
      }
    }
    return best?.line ?? null
  }

  return (
    <div
      className={cn('relative h-44', className)}
      onPointerMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect()
        const [hx, hy] = turn(box, e.clientX - box.left, e.clientY - box.top)
        hand.current = { x: hx, y: hy, on: true }
        if (!onLit) return
        const line = find(e)
        e.currentTarget.style.cursor = line && onPick ? 'pointer' : ''
        if ((line?.id ?? null) === under.current) return
        under.current = line?.id ?? null
        const who = people.find((p) => p.id === line?.id)
        if (!line || !who) {
          setTip(null)
          return onLit(null)
        }
        const [x, y] = turn(box, ...along(line.now, 1))
        setTip({ who, x, y })
        onLit(new Set([line.id]))
      }}
      onPointerLeave={() => {
        hand.current.on = false
        if (!under.current) return
        under.current = null
        setTip(null)
        onLit?.(null)
      }}
      onClick={
        onPick &&
        ((e) => {
          const line = find(e)
          if (line) onPick(line.id)
        })
      }
    >
      <MotionCanvas draw={draw} paused={paused} />
      {tip && (
        <div
          role="status"
          className="pointer-events-none absolute z-20 w-56 -translate-x-1/2 -translate-y-[calc(100%+0.75rem)] rounded-[13px] bg-popover px-3 py-2 text-left shadow-lg ring-1 ring-foreground/10"
          style={{ left: `clamp(7.5rem, ${tip.x}px, calc(100% - 7.5rem))`, top: tip.y }}
        >
          <p className="truncate text-sm font-medium">{tip.who.name}</p>
          {tell && <div className="mt-0.5 text-xs text-muted-foreground">{tell(tip.who.id)}</div>}
        </div>
      )}
    </div>
  )
}
