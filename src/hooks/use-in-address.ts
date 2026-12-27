'use client'

import { useCallback, useEffect, useState } from 'react'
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

/** What is being typed to search. The address says it once they stop. */
export function useSearchText(param = 'q'): [string, (next: string) => void] {
  const [text, setText] = useState(useSearchParams().get(param) ?? '')
  useEffect(() => {
    const settle = setTimeout(() => address({ [param]: text.trim() || null }), 300)
    return () => clearTimeout(settle)
  }, [param, text])
  return [text, setText]
}

/** Several chosen at once, said in the address too. */
export function useChosen(param: string) {
  const asked = useSearchParams().get(param)
  const [ids, setIds] = useState<string[]>(() => asked?.split(',') ?? [])
  useEffect(() => address({ [param]: ids.join(',') || null }), [param, ids])
  return [ids, setIds] as const
}
