// ============================================================
// Shapes shared by the setup sweep: what the model is asked for, what
// is stored on the run, and what the settings screen renders.
// ============================================================

import type { AgentSalesProfile } from '../agent/profile'
import type { AiUsage } from '../types'
import type { ScanPage } from './crawl'

/** Broad lines of business — enough to pick wording, not a taxonomy. */
export const INDUSTRIES = [
  'comercio',
  'servicios_profesionales',
  'salud_estetica',
  'educacion',
  'gastronomia',
  'inmobiliaria',
  'automotriz',
  'turismo',
  'tecnologia',
  'industria_b2b',
  'hogar_construccion',
  'otro',
] as const
export type Industry = (typeof INDUSTRIES)[number]

export const SELLS_TO = ['empresas', 'personas', 'ambos'] as const
export type SellsTo = (typeof SELLS_TO)[number]

export interface Offering {
  name: string
  detail: string
  /** As written on the site ("desde $35.000", "USD 200 + IVA"); '' if none. */
  price: string
}

export interface QualifySignal {
  label: string
  points: number
}

export interface BusinessProfile {
  name: string
  /** What it sells and to whom, in one or two sentences. */
  summary: string
  industry: Industry
  sellsTo: SellsTo
  /** Language the site is written in: es, pt, en… */
  language: string
  /** How the site talks: "cercano, de tú". */
  tone: string
  /** The typical customer. */
  customer: string
  offerings: Offering[]
  differentiators: string[]
  /** The natural next commercial step: "agendar una evaluación". */
  nextStep: string
  /** The same step as a short noun: "hora de evaluación". Absent on
   *  proposals made before setup proposed a qualification. */
  stepLabel?: string
  /** Yes/no signs of a good customer for this business; the points
   *  add up to 100. Absent or empty = no qualification proposed. */
  signals?: QualifySignal[]
  /** What the owner needs to know from each person. */
  questions?: string[]
  /** The steps of a sale here, in order (see ./stages). */
  stages?: string[]
  /** What the owner asked the agent never to say or do. */
  rules?: string[]
  hours: string
  locations: string[]
  /** Where it serves or delivers. */
  coverage: string
  contact: {
    phones: string[]
    whatsapp: string[]
    emails: string[]
    socials: string[]
  }
  payments: string
  shipping: string
  /** Returns, exchanges, warranties. */
  policies: string
  faqs: { question: string; answer: string }[]
  /** Likely objections with an answer grounded in the profile. */
  objections: { objection: string; answer: string }[]
  /** What a salesperson needs and the material didn't have. */
  missing: string[]
}

export interface KnowledgeDraft {
  title: string
  content: string
}

export type SetupRunStatus = 'scanned' | 'profiled' | 'ready' | 'applied'

/** Token usage per model step, kept on the run for cost visibility. */
export interface SetupUsage {
  profile?: AiUsage | null
  script?: AiUsage | null
}

/** A run as the settings screen sees it — never the raw corpus. */
export interface SetupRunView {
  id: string
  status: SetupRunStatus
  sourceUrl: string | null
  hasExtraText: boolean
  siteTitle: string
  pages: ScanPage[]
  corpusChars: number
  profile: BusinessProfile | null
  script: string | null
  docs: KnowledgeDraft[]
  /** How the agent would qualify with this proposal; null when it
   *  brought no usable signals (the built-in qualification stays). */
  qualification: AgentSalesProfile | null
  /** The pipeline this proposal would create; empty = none. */
  stages: string[]
  appliedScript: boolean
  appliedPipeline: boolean
  appliedDocs: number
  appliedAt: string | null
  createdAt: string
}

/** Titles of the documents a run adds start with this. */
export const SETUP_DOC_PREFIX = 'Preconfiguración · '

export const SETUP_LIMITS = {
  /** Pasted notes from the owner. */
  extraTextChars: 20_000,
  /** Below this there is nothing to build a profile from. */
  minMaterialChars: 300,
  /** Sweeps an account may start in a rolling 24 hours. */
  runsPerDay: 12,
  scriptMinChars: 600,
  scriptMaxChars: 12_000,
} as const
