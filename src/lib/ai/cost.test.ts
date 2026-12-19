import { describe, expect, it } from 'vitest'
import { estimateAiCost } from './cost'

const row = (model: string) => ({ model, prompt_tokens: 1_000_000, completion_tokens: 100_000 })

describe('estimateAiCost', () => {
  it('prices each model by its own rate', () => {
    expect(estimateAiCost([row('claude-sonnet-5-5')]).usd).toBeCloseTo(3)
    expect(estimateAiCost([row('claude-haiku-4-5-20251001')]).usd).toBeCloseTo(1.5)
    expect(estimateAiCost([row('claude-opus-5-5')]).usd).toBeCloseTo(6)
    expect(estimateAiCost([row('claude-opus-5')]).usd).toBeCloseTo(7.5)
  })

  it('reports models it cannot price instead of calling them free', () => {
    expect(estimateAiCost([row('gpt-x')])).toEqual({ usd: 0, unpriced: 1 })
  })
})
