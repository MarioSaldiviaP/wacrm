/**
 * The nine national digits of a Chilean number, or null. ERPs hold phones
 * as people typed them ("9 1234 5678", "+56 9…", "063-2421234"); WhatsApp
 * always sends the country code.
 */
export function phoneKey(raw: string | null | undefined): string | null {
  let d = (raw ?? '').replace(/\D/g, '')
  if (d.length === 11 && d.startsWith('56')) d = d.slice(2)
  if (d.length === 10 && d.startsWith('0')) d = d.slice(1)
  return d.length === 9 ? d : null
}
