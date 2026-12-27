'use client'

import { Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'

import { Button } from '@/components/ui/button'

const KEY = 'wacrm.still'
const listeners = new Set<() => void>()
const read = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Whether whoever is here asked the lines to stand still. One answer for every page, and it is remembered. */
export const useStill = () => useSyncExternalStore(subscribe, read, () => false)

export function MotionToggle({ className }: { className?: string }) {
  const t = useTranslations('Engine')
  const still = useStill()
  const label = t(still ? 'play' : 'pause')
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={className}
      aria-label={label}
      title={label}
      onClick={() => {
        try {
          localStorage.setItem(KEY, still ? '0' : '1')
        } catch {
          return
        }
        for (const listener of listeners) listener()
      }}
    >
      {still ? <Play className="size-4" /> : <Pause className="size-4" />}
    </Button>
  )
}
