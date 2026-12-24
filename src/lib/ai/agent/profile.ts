// ============================================================
// An account's sales profile: how ITS agent qualifies a prospect and
// what "the next step" is called there.
//
// Without one, the agent uses the built-in profile it has always had —
// six signals written for a company that sells to other companies and
// closes on a demo. With one, the same six tools carry this account's
// own signals and wording, so a dental clinic's agent scores on "has
// pain now" and books "an evaluation", not on "uses an ERP".
//
// Stored as JSON in `ai_configs.agent_profile`. It reaches the model as
// tool descriptions, so everything here is plain text with hard caps,
// and a stored value is re-normalised on every load.
// ============================================================

export const SELLS_TO_VALUES = ['empresas', 'personas', 'ambos'] as const
export type AgentSellsTo = (typeof SELLS_TO_VALUES)[number]

export interface AgentSignal {
  /** Field name the model fills in: senal_1 … senal_6. */
  key: string
  /** A yes/no statement about the prospect, in the script's language. */
  label: string
  /** Weight. An account's signals always add up to 100. */
  points: number
}

/** Which stage of the account's own pipeline plays each of the agent's
 *  three moments, when setup created it. */
export type AgentStageIds = Record<'nuevo' | 'tibio' | 'demo', string>

export interface AgentSalesProfile {
  /** The next commercial step as a short noun: "hora de evaluación". */
  stepLabel: string
  /** The same step as an action: "Agendar una evaluación inicial". */
  nextStep: string
  sellsTo: AgentSellsTo
  signals: AgentSignal[]
  /** Absent = stages are recognised by their name. */
  stageIds?: AgentStageIds
}

export const SALES_PROFILE_LIMITS = {
  minSignals: 3,
  maxSignals: 6,
  labelChars: 140,
  stepLabelChars: 40,
  nextStepChars: 100,
  /** No signal weighs less than this after rescaling. */
  minPoints: 5,
} as const

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function stageIdsOf(raw: unknown): AgentStageIds | null {
  const { nuevo, tibio, demo } = (raw ?? {}) as Partial<Record<keyof AgentStageIds, unknown>>
  const id = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
  return id(nuevo) && id(tibio) && id(demo) ? { nuevo, tibio, demo } : null
}

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/**
 * Whole numbers that add up to exactly 100 and keep the proportions of
 * `weights` as closely as whole numbers allow (largest remainder), with
 * a floor so no signal ends up worth nothing.
 *
 * A list that is already valid — whole numbers, each at least the
 * floor, adding up to 100 — comes back unchanged. That matters: a
 * profile is normalised when it is proposed, again when it is applied
 * and again on every load, and the points the owner reviewed must be
 * the points the agent scores with.
 */
export function pointsTo100(weights: number[]): number[] {
  const n = weights.length
  if (n === 0) return []
  const floor = SALES_PROFILE_LIMITS.minPoints
  const safe = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0))
  const total = safe.reduce((a, b) => a + b, 0)
  // No usable weights: share the 100 evenly.
  const exact = total > 0 ? safe.map((w) => (w / total) * 100) : safe.map(() => 100 / n)

  const out = exact.map((x) => Math.floor(x))
  let left = 100 - out.reduce((a, b) => a + b, 0)
  const byRemainder = exact
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
  for (let k = 0; left > 0; k = (k + 1) % n, left--) out[byRemainder[k].i] += 1

  // Lift whatever fell under the floor, a point at a time, out of the
  // heaviest signal. Too many signals for the floor to hold (never the
  // case within `maxSignals`) simply stops the lifting.
  for (let i = 0; i < n; i++) {
    while (out[i] < floor) {
      let donor = -1
      for (let j = 0; j < n; j++) {
        if (j !== i && out[j] > floor && (donor < 0 || out[j] >= out[donor])) donor = j
      }
      if (donor < 0) break
      out[donor] -= 1
      out[i] += 1
    }
  }
  return out
}

/**
 * Force anything — a model's proposal, a stored row, a hand-edited
 * value — into a usable profile, or null when there is not enough to
 * qualify with (then the built-in profile applies).
 *
 * Accepts both spellings: the stored one (`label`/`points`) and the one
 * the setup model writes (`senal`/`puntos`).
 */
export function normalizeSalesProfile(raw: unknown): AgentSalesProfile | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>

  const list = Array.isArray(o.signals) ? o.signals : Array.isArray(o.senales) ? o.senales : []
  const labels: string[] = []
  const weights: number[] = []
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const s = item as Record<string, unknown>
    const label = clean(s.label ?? s.senal, SALES_PROFILE_LIMITS.labelChars)
    if (!label || labels.includes(label)) continue
    labels.push(label)
    weights.push(Number(s.points ?? s.puntos))
    if (labels.length >= SALES_PROFILE_LIMITS.maxSignals) break
  }
  if (labels.length < SALES_PROFILE_LIMITS.minSignals) return null

  const points = pointsTo100(weights)
  const stepLabel =
    clean(o.stepLabel ?? o.paso_nombre, SALES_PROFILE_LIMITS.stepLabelChars) || 'siguiente paso'
  const nextStep =
    clean(o.nextStep ?? o.siguiente_paso, SALES_PROFILE_LIMITS.nextStepChars) || stepLabel
  const sellsTo = (SELLS_TO_VALUES as readonly string[]).includes(String(o.sellsTo ?? o.vende_a))
    ? ((o.sellsTo ?? o.vende_a) as AgentSellsTo)
    : 'ambos'
  const stageIds = stageIdsOf(o.stageIds)

  return {
    stepLabel,
    nextStep,
    sellsTo,
    // Keys are positional and regenerated here, so a stored profile can
    // never smuggle in a field name of its own.
    signals: labels.map((label, i) => ({ key: `senal_${i + 1}`, label, points: points[i] })),
    ...(stageIds ? { stageIds } : {}),
  }
}
