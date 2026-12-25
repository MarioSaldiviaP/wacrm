/** "Ana Rojas" → "Ana R.": who it is, where the whole name doesn't fit. */
export const shortName = (name: string) => name.trim().replace(/^(\S+)\s+(\p{L}).*$/u, '$1 $2.')

export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? '')
    .replace(/[^\p{L}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return '#'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
