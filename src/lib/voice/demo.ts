// The part of a call the team fills in. Shared by the form and the API.

export const INTERESTS = ['high', 'medium', 'low', 'none'] as const
export const OUTCOMES = ['meeting', 'proposal', 'won', 'lost'] as const
export const DEMO_TEXTS = [
  'scenario',
  'objective',
  'pain',
  'questions',
  'agreement',
  'next_step',
] as const
export const MAX_DEMO_TEXT = 2000

export interface DemoRecord {
  scenario: string | null
  objective: string | null
  pain: string | null
  questions: string | null
  agreement: string | null
  next_step: string | null
  answered: boolean | null
  interest: (typeof INTERESTS)[number] | null
  outcome: (typeof OUTCOMES)[number] | null
  case_candidate: boolean
  case_authorization: string | null
}

/**
 * The columns a PATCH body changes, or null when a value is not valid.
 * Only fields present in the body are touched; blank text means empty.
 */
export function parseDemoPatch(body: Record<string, unknown>): Partial<DemoRecord> | null {
  const patch: Record<string, unknown> = {}
  for (const key of [...DEMO_TEXTS, 'case_authorization'] as const) {
    if (!(key in body)) continue
    const value = body[key] ?? ''
    if (typeof value !== 'string' || value.length > MAX_DEMO_TEXT) return null
    patch[key] = value.trim() || null
  }
  for (const [key, allowed] of [['interest', INTERESTS], ['outcome', OUTCOMES]] as const) {
    if (!(key in body)) continue
    const value = body[key] || null
    if (value !== null && !(allowed as readonly unknown[]).includes(value)) return null
    patch[key] = value
  }
  if ('answered' in body) {
    if (body.answered !== null && typeof body.answered !== 'boolean') return null
    patch.answered = body.answered
  }
  if ('case_candidate' in body) {
    if (typeof body.case_candidate !== 'boolean') return null
    patch.case_candidate = body.case_candidate
  }
  return patch as Partial<DemoRecord>
}
