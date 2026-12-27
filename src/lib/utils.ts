import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** How long ago, in the least room: «19 min», «2 h», «3 d». */
export function shortAge(at: string | Date, now: number): string {
  const minutes = Math.max(1, Math.round((now - new Date(at).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  return hours < 24 ? `${hours} h` : `${Math.round(hours / 24)} d`
}

/** How long a change offers to be undone. */
export const UNDO_MS = 12_000
