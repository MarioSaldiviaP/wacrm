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
  document.startViewTransition(() => flushSync(change)).ready.catch(() => {})
}
