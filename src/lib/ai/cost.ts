// USD per million tokens [input, output], longest prefix first where they overlap.
// Source: platform.claude.com/docs/en/about-claude/pricing (2026-12-19).
const PRICES: [prefix: string, input: number, output: number][] = [
  ['claude-opus-5-5', 4, 20],
  ['claude-opus-5', 5, 25],
  ['claude-opus-4-8', 5, 25],
  ['claude-opus-4-7', 5, 25],
  ['claude-opus-4-6', 5, 25],
  ['claude-opus-4-5', 5, 25],
  ['claude-sonnet-5', 2, 10],
  ['claude-sonnet-4', 3, 15],
  ['claude-haiku-5-5', 0.1, 0.5],
  ['claude-haiku-4-5', 1, 5],
]

export interface UsageTokens {
  model: string
  prompt_tokens: number
  completion_tokens: number
}

/**
 * Estimated USD for logged AI calls. Models without a known price are
 * counted in `unpriced`, never silently treated as free.
 *
 * ponytail: ai_usage_log doesn't split out cached tokens, so every input
 * token is priced at the full rate and cached accounts read high. Store the
 * cache counts in the log if this has to match the invoice.
 */
export function estimateAiCost(rows: UsageTokens[]) {
  let usd = 0
  let unpriced = 0
  for (const r of rows) {
    const price = PRICES.find(([prefix]) => r.model.startsWith(prefix))
    if (!price) {
      unpriced += 1
      continue
    }
    usd += (r.prompt_tokens * price[1] + r.completion_tokens * price[2]) / 1_000_000
  }
  return { usd, unpriced }
}
