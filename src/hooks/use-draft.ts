'use client'

import { useCallback, useState } from 'react'

/** What was left half written there, if anything. */
export const readDraft = (key: string) => {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/** Whoever signs out leaves nothing half written for the next one to read. */
export const forgetDrafts = () => {
  try {
    for (const store of [localStorage, sessionStorage]) for (const key of Object.keys(store)) if (key.startsWith('draft:')) store.removeItem(key)
  } catch {
    // Without storage there was nothing kept.
  }
}

/**
 * Text half written: it waits in this browser until it is sent, through a change
 * of screen, a reload or a closed tab. `key` says whose it is; whoever uses it is keyed by
 * the same person, so what was written to one never shows up in another's.
 */
export function useDraft(key: string): [string, (next: string | ((before: string) => string)) => void] {
  const [text, setText] = useState(() => (typeof window === 'undefined' ? '' : readDraft(key)))
  const write = useCallback(
    (next: string | ((before: string) => string)) =>
      setText((before) => {
        const after = typeof next === 'function' ? next(before) : next
        try {
          if (after) localStorage.setItem(key, after)
          else localStorage.removeItem(key)
        } catch {
          // Without storage it lives as long as the screen.
        }
        return after
      }),
    [key],
  )
  return [text, write]
}
