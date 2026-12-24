'use client'

import { useCallback, useRef } from 'react'

import { lightOf, MotionCanvas, type Frame } from '@/components/stream/motion-canvas'
import { run, trace } from '@/components/stream/process-stream'
import type { SheetContent } from '@/lib/sheets/sheet'
import { voiceShape } from '@/lib/sheets/voice'
import { ease, even } from '@/lib/stream'

export interface Fall {
  /** The second it was said. */
  at: number
  /** The stage it belongs to, counting from 0. */
  to: number
}

/** The sides of the voice, in pixels: what sits on top of it uses the same. */
export const VOICE_PAD = 20
const VOICE = 132
/** Threads that go all the way: the rest of what was said. */
const REST = 9
const STEP = 4
const INTRO = 2.4
/** From this width the stages of a sheet stand side by side (`@4xl`). */
const SIDE_BY_SIDE = 896
const TURN = 15
const smooth = (x: number) => {
  const k = Math.min(1, Math.max(0, x))
  return k * k * (3 - 2 * k)
}
/** When, during the entrance, a point of the call gets drawn: `ease` backwards. */
export const drawnAt = (share: number) => INTRO * (1 - Math.cbrt(1 - Math.min(1, share)))

interface Picture {
  key: string
  n: number
  open: Float32Array
  /** How many threads are still in the voice at each point. */
  inside: Float32Array
  /** Where the speaker changes, as a fraction of the call, and who takes over. */
  turns: [number, boolean][]
}

/**
 * The call as a current of threads. The voice opens it: lit while they
 * talk, grey while we do. Each thing they said that belongs to their
 * process is a thread that leaves at its second and falls on its stage.
 */
export function VoiceCurrent({
  call,
  falls,
  stages,
  second,
  heard = null,
  lit = null,
  land,
  className,
}: {
  call: SheetContent['call']
  /** In the order they were said. */
  falls: Fall[]
  stages: number
  /** The second being heard, or null when nothing is: read on every frame… */
  second: () => number | null
  /** …and now and then, to redraw where nothing moves by itself. */
  heard?: number | null
  /** The stage to bring forward. */
  lit?: number | null
  /** Where a thread falls, when it isn't the middle of its stage. */
  land?: (to: number, w: number, still: boolean) => number
  className?: string
}) {
  const picture = useRef<Picture | null>(null)

  const draw = useCallback(
    (frame: Frame) => {
      const { ctx, w, h, t, still, ink } = frame
      const light = lightOf(frame, w)
      const wide = w - VOICE_PAD * 2
      const n = Math.max(2, Math.round(wide / STEP) + 1)
      const xOf = (at: number) => VOICE_PAD + (at / call.seconds) * wide
      const key = `${n}|${falls.map((f) => f.at).join()}`
      let pic = picture.current
      if (pic?.key !== key) {
        const { open, theirs } = voiceShape(call, n)
        const inside = new Float32Array(n)
        for (let i = 0; i < n; i++) {
          const x = VOICE_PAD + (wide * i) / (n - 1)
          inside[i] = REST + falls.reduce((sum, f) => sum + 1 - smooth((x - xOf(f.at) + 26) / 52), 0)
        }
        const turns: Picture['turns'] = []
        for (let i = 0; i < n; i++) if (!i || theirs[i] !== theirs[i - 1]) turns.push([i / (n - 1), theirs[i] === 1])
        pic = picture.current = { key, n, open, inside, turns }
      }
      const { open, inside, turns } = pic

      const now = heard === null ? null : second()
      const shown = still ? 1 : ease(t / INTRO)
      const front = xOf(call.seconds * shown)
      const head = now === null ? null : xOf(now)
      const tall = Math.min(VOICE, h - 26)
      const mid = 8 + tall / 2
      const shut = 1.5
      const wideOpen = (tall - 10) / (REST + falls.length - 1)

      const spread = (i: number, x: number) => {
        // Around what is being heard, the voice opens a little more.
        const near = head === null ? 0 : 0.45 * Math.exp(-(((x - head) / 46) ** 2))
        return shut + Math.min(1, open[i] * (1 + near)) * (wideOpen - shut)
      }
      const yOf = (rank: number, i: number, x: number) => {
        const gap = spread(i, x)
        const sway = Math.sin(x * 0.014 + rank * 0.42 - t * 1.25) * (0.5 + gap * 0.34)
        return mid + (rank - (inside[i] - 1) / 2) * gap + sway
      }
      const at = (x: number) => Math.min(n - 1, Math.max(0, Math.round(((x - VOICE_PAD) / wide) * (n - 1))))

      // Whoever is talking says how the voice is drawn: a pass for them, another for us.
      const threads = (alpha: number, from: number, to: number) => [true, false].forEach((theirs) => {
        ctx.save()
        ctx.beginPath()
        turns.forEach(([share, whose], i) => {
          const a = Math.max(from, i ? VOICE_PAD + share * wide : 0)
          const b = Math.min(to, i + 1 < turns.length ? VOICE_PAD + turns[i + 1][0] * wide : w)
          if (whose === theirs && b > a) ctx.rect(a, 0, b - a, h)
        })
        ctx.clip()
        ctx.strokeStyle = theirs ? light : ink.muted
        ctx.globalAlpha = alpha
        ctx.lineWidth = 1.15
        ctx.lineJoin = 'round'
        for (let rank = 0; rank < REST + falls.length; rank++) {
          // The first to leave runs lowest, so no thread crosses another.
          const leaves = rank < REST ? null : falls[falls.length - 1 - (rank - REST)]
          const end = leaves ? xOf(leaves.at) - TURN : w - VOICE_PAD
          ctx.beginPath()
          for (let i = 0; i < n; i++) {
            const x = VOICE_PAD + (wide * i) / (n - 1)
            if (x > end) {
              ctx.lineTo(end, yOf(rank, at(end), end))
              break
            }
            if (i) ctx.lineTo(x, yOf(rank, i, x))
            else ctx.moveTo(x, yOf(rank, i, x))
          }
          ctx.stroke()
        }
        ctx.restore()
      })
      if (head === null) threads(0.72, 0, front)
      else {
        threads(0.24, head, w)
        threads(0.95, 0, head)
      }

      // What they said, falling where it belongs.
      const column = w / stages
      // Where the stages stand one under the other there is no column to fall on.
      const narrow = !land && w < SIDE_BY_SIDE
      falls.forEach((f, k) => {
        const x = xOf(f.at)
        const rank = REST + falls.length - 1 - k
        const i = at(x - TURN)
        const y = yOf(rank, i, x - TURN)
        const down = narrow ? x : land ? land(f.to, w, still) : column * (f.to + 0.5)
        const drop = Math.max(10, h - 5 - y - TURN)
        const points: [number, number][] = []
        for (let a = 0; a <= 8; a++) {
          const angle = (Math.PI / 2) * (a / 8)
          points.push([x - TURN + TURN * Math.sin(angle), y + TURN - TURN * Math.cos(angle)])
        }
        for (let s = 1; s <= 26; s++) {
          const u = s / 26
          points.push([x + (down - x) * smooth(u), y + TURN + drop * u])
        }
        const whole = even(points, 60)
        const grown = now === null ? (still ? 1 : ease((t - drawnAt(f.at / call.seconds)) / 0.9)) : now >= f.at ? ease((now - f.at) / 0.8) : 0
        const on = lit === null || lit === f.to
        ctx.strokeStyle = light
        ctx.lineCap = 'round'
        if (now !== null && grown < 1) {
          // Still to be said.
          ctx.globalAlpha = 0.16
          ctx.lineWidth = 1.15
          trace(ctx, whole.path)
          ctx.stroke()
        }
        if (grown <= 0) return
        const part = grown >= 1 ? whole : { path: whole.path.slice(0, Math.max(6, Math.round(60 * grown) * 2)), length: whole.length * grown }
        ctx.globalAlpha = on ? (lit === null ? 0.6 : 1) : 0.2
        ctx.lineWidth = lit === f.to ? 2.25 : 1.4
        trace(ctx, part.path)
        ctx.stroke()
        if (!still && grown >= 1) run(ctx, part, t, 0.7, (k * 0.37) % 1, on ? 1 : 0.2)
        if (grown >= 1 && !narrow) {
          ctx.globalAlpha = on ? 1 : 0.3
          ctx.fillStyle = light
          ctx.beginPath()
          ctx.arc(down, h - 5, lit === f.to ? 5 : 3.5, 0, Math.PI * 2)
          ctx.fill()
        }
      })

      // Where the listening is.
      const mark = head ?? (still || shown >= 1 ? null : front)
      if (mark !== null) {
        const y = mid
        ctx.globalAlpha = 0.9
        ctx.fillStyle = ink.text
        ctx.fillRect(mark - 0.75, y - tall / 2 - 4, 1.5, tall + 8)
      }
      ctx.globalAlpha = 1
    },
    [call, falls, stages, second, heard, lit, land],
  )

  return <MotionCanvas draw={draw} className={className} />
}
