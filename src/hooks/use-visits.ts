'use client'

import { useCallback, useEffect, useState } from 'react'
import type { VisitSettings } from '@/app/api/visits/settings/route'

/** Whether visits are looked after here, and how. Null until known: then nothing about them shows. */
export function useVisits() {
  const [visits, setVisits] = useState<VisitSettings | null>(null)
  const reload = useCallback(async () => {
    const res = await fetch('/api/visits/settings').catch(() => null)
    if (res?.ok) setVisits(await res.json())
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])
  return { visits, reload }
}
