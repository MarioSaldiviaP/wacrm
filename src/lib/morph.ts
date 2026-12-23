import { flushSync } from 'react-dom'

/**
 * Changes the screen letting what stays travel to its new place: a card
 * grows into its file, and a list reorders itself. Elements are matched by
 * `viewTransitionName`. Where the browser can't, or motion is off, it just changes.
 */
export function morph(change: () => void) {
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    change()
    return
  }
  const travel = document.startViewTransition(() => flushSync(change))
  travel.ready.catch(() => {})
  // While things travel the page can't be pressed: a click lands on the root.
  // Nobody should wait for a motion, so end it and pass the click on.
  const pass = (e: MouseEvent) => {
    if (e.target !== document.documentElement) return
    travel.skipTransition()
    requestAnimationFrame(() =>
      document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('button, a')?.click(),
    )
  }
  window.addEventListener('click', pass, true)
  void travel.finished.finally(() => window.removeEventListener('click', pass, true))
}
