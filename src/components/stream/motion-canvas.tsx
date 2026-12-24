'use client'

import { useEffect, useRef } from 'react'

import { cn } from '@/lib/utils'

export interface Frame {
  ctx: CanvasRenderingContext2D
  w: number
  h: number
  /** Seconds it has been running. It stands still without motion. */
  t: number
  /** Nothing travels: show the finished picture. */
  still: boolean
  /** The palette of the page: the brand's light and the inks. */
  ink: Ink
}
export interface Ink {
  /** The three stops of the light. */
  flow: string[]
  text: string
  muted: string
  card: string
}

const readInk = (): Ink => {
  const css = getComputedStyle(document.documentElement)
  const get = (name: string) => css.getPropertyValue(name).trim()
  return { flow: ['--flow-1', '--flow-2', '--flow-3'].map(get), text: get('--foreground'), muted: get('--muted-foreground'), card: get('--card') }
}

/** The brand's light along a drawing, running with what it carries: a turn every 14 seconds, as in the rest of the page. */
export function lightOf({ ctx, ink, t }: Pick<Frame, 'ctx' | 'ink' | 't'>, w: number) {
  const turn = w * 2
  const from = ((t / 14) % 1) * turn - turn
  const light = ctx.createLinearGradient(from, 0, from + turn * 2, 0)
  const [a, b, c] = ink.flow
  ;[a, b, c, b, a, b, c, b, a].forEach((colour, i) => light.addColorStop(i / 8, colour))
  return light
}

/**
 * A canvas that draws itself on every frame while somebody can see it.
 * Asked for less motion, or paused, it only redraws when `draw` changes.
 */
export function MotionCanvas({
  draw,
  paused = false,
  className,
}: {
  draw: (frame: Frame) => void
  paused?: boolean
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(draw)
  const again = useRef<() => void>(() => {})
  const clock = useRef(0)

  useEffect(() => {
    drawing.current = draw
    again.current()
  }, [draw])

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    let ink = readInk()
    let w = 0
    let h = 0
    let last = 0
    let raf = 0
    let seen = true

    const live = () => seen && !paused && !calm.matches
    const frame = (now: number) => {
      raf = 0
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      if (live()) clock.current += dt
      if (w && h) {
        const scale = Math.min(2, devicePixelRatio || 1)
        ctx.setTransform(scale, 0, 0, scale, 0, 0)
        ctx.clearRect(0, 0, w, h)
        drawing.current({ ctx, w, h, t: clock.current, still: paused || calm.matches, ink })
      }
      if (live()) raf = requestAnimationFrame(frame)
      else last = 0
    }
    const go = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }
    again.current = go

    const size = new ResizeObserver(([entry]) => {
      w = entry.contentRect.width
      h = entry.contentRect.height
      const scale = Math.min(2, devicePixelRatio || 1)
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      go()
    })
    size.observe(canvas)
    const sight = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting
      if (seen) go()
    })
    sight.observe(canvas)
    const skin = new MutationObserver(() => {
      ink = readInk()
      go()
    })
    skin.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme', 'data-brand'] })
    calm.addEventListener('change', go)
    go()
    return () => {
      cancelAnimationFrame(raf)
      size.disconnect()
      sight.disconnect()
      skin.disconnect()
      calm.removeEventListener('change', go)
      again.current = () => {}
    }
  }, [paused])

  return <canvas ref={ref} aria-hidden className={cn('block size-full', className)} />
}
