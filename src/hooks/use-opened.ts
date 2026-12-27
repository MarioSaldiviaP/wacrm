'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'

import { address } from '@/lib/address'

/**
 * Whose file is open, as the address says: a reload finds it and going back
 * closes it. From one person to the next there is no step to go back through.
 */
export function useOpened(param: string) {
  const openId = useSearchParams().get(param)
  const here = useRef(false)
  const setOpenId = useCallback(
    (id: string) => {
      const from = new URLSearchParams(window.location.search).get(param)
      if (!from) here.current = true
      address({ [param]: id }, !from)
    },
    [param],
  )
  const close = useCallback(() => {
    if (here.current) window.history.back()
    else address({ [param]: null })
    here.current = false
  }, [param])
  // Closed, the hand is where it was: on whoever was open.
  const left = useRef<string | null>(null)
  useEffect(() => {
    if (openId) left.current = openId
    else if (left.current) {
      const to = document.querySelector<HTMLElement>(`[data-who="${left.current}"]`)
      left.current = null
      to?.focus()
    }
  }, [openId])
  return { openId, setOpenId, close }
}
