'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { address } from '@/lib/address'

/** What was chosen on a page, said in its address too: a reload finds it, and a link can ask for it. */
export function useInAddress(param: string): [string | null, (next: string | null) => void] {
  const asked = useSearchParams().get(param)
  const [seen, setSeen] = useState(asked)
  const [value, setValue] = useState(asked)
  if (asked !== seen) {
    setSeen(asked)
    setValue(asked)
  }
  const set = useCallback(
    (next: string | null) => {
      setValue(next)
      address({ [param]: next })
    },
    [param],
  )
  return [value, set]
}

/** What is being typed to search. The address says it once they stop, and whatever changes the address changes it. */
export function useSearchText(param = 'q'): [string, (next: string) => void] {
  const asked = useSearchParams().get(param) ?? ''
  const [seen, setSeen] = useState(asked)
  const [wrote, setWrote] = useState(asked)
  const [text, setText] = useState(asked)
  if (asked !== seen) {
    setSeen(asked)
    // Its own words coming back late don't undo what was typed since.
    if (asked !== wrote) {
      setWrote(asked)
      setText(asked)
    }
  }
  useEffect(() => {
    const settle = setTimeout(() => {
      setWrote(text.trim())
      address({ [param]: text.trim() || null })
    }, 300)
    return () => clearTimeout(settle)
  }, [param, text])
  return [text, setText]
}

/** Several chosen at once, said in the address too. */
export function useChosen(param: string) {
  const [joined, set] = useInAddress(param)
  const ids = useMemo(() => joined?.split(',') ?? [], [joined])
  const setIds = useCallback(
    (next: string[] | ((before: string[]) => string[])) => {
      const before = new URLSearchParams(window.location.search).get(param)?.split(',') ?? []
      set((typeof next === 'function' ? next(before) : next).join(',') || null)
    },
    [param, set],
  )
  return [ids, setIds] as const
}
