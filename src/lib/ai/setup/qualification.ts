// ============================================================
// From a business profile to the way its agent qualifies.
//
// The setup model proposes the signals as part of the profile; this
// turns them into the `AgentSalesProfile` the agent runs on. It goes
// to work together with the script and never on its own: the script's
// questions and the signals they feed are one piece.
// ============================================================

import { normalizeSalesProfile, type AgentSalesProfile } from '../agent/profile'
import type { BusinessProfile } from './types'

/** null = this proposal has no usable signals. */
export function salesProfileOf(profile: BusinessProfile | null): AgentSalesProfile | null {
  if (!profile) return null
  return normalizeSalesProfile({
    signals: profile.signals ?? [],
    stepLabel: profile.stepLabel,
    nextStep: profile.nextStep,
    sellsTo: profile.sellsTo,
  })
}
