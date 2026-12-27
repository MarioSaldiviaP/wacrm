'use client'

import { useCallback, useState } from 'react'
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
