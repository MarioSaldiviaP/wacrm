'use client'

import { useMemo } from 'react'

import { sheetGuest, type SheetGuest } from '@/lib/auth/demo-status'
import { DEMO_SHEET } from '@/lib/demo/industries'
import { useAuth } from './use-auth'

/** The sheet somebody with an account of their own opened the example from, in this browser. */
export function visitedSheet(): SheetGuest | null {
  try {
    const kept = JSON.parse(localStorage.getItem(DEMO_SHEET) ?? 'null') as Partial<SheetGuest> | null
    return kept?.door?.startsWith('/r/') ? { door: kept.door, company: kept.company ?? '' } : null
  } catch {
    return null
  }
}

/**
 * Whoever came into the system from their call sheet. It is theirs, with
 * an example inside until their project starts. null = anybody else.
 * `visiting`: they have an account of their own to go back to.
 */
export function useSheetGuest(): (SheetGuest & { visiting: boolean }) | null {
  const { user, account } = useAuth()
  const inDemo = Boolean(account?.demo_world)
  return useMemo(() => {
    const own = sheetGuest(user)
    if (own) return { ...own, visiting: false }
    const from = inDemo ? visitedSheet() : null
    return from && { ...from, visiting: true }
  }, [user, inDemo])
}
