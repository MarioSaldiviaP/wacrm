'use client'

import { useCallback, useState } from 'react'

/** What was left half written there, if anything. */
export const readDraft = (key: string) => {
  try {
    return sessionStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/**
 * Text half written: it waits in this tab until it is sent, through a change
 * of screen or a reload. `key` says whose it is; whoever uses it is keyed by
 * the same person, so what was written to one never shows up in another's.
 */
export function useDraft(key: string): [string, (next: string | ((before: string) => string)) => void] {
  const [text, setText] = useState(() => (typeof window === 'undefined' ? '' : readDraft(key)))
  const write = useCallback(
    (next: string | ((before: string) => string)) =>
      setText((before) => {
        const after = typeof next === 'function' ? next(before) : next
        try {
          if (after) sessionStorage.setItem(key, after)
          else sessionStorage.removeItem(key)
        } catch {
          // Without storage it lives as long as the screen.
        }
        return after
      }),
    [key],
  )
  return [text, write]
}
