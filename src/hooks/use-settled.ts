'use client'

import { useCallback, useEffect, useRef } from 'react'

/** What the hand stops on, not what it passes over: the last thing said, once it has stood a moment. */
export function useSettled<T>(set: (value: T) => void, ms = 140): (value: T) => void {
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return useCallback(
    (value: T) => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => set(value), ms)
    },
    [set, ms],
  )
}
