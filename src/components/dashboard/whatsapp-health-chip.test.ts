import { describe, expect, it } from 'vitest'
import { healthUrl } from './whatsapp-health-chip'

// The health answer is cached by the browser per address. One sign-in
// can hold several businesses, so the address has to tell them apart.
describe('healthUrl', () => {
  it('differs between two businesses', () => {
    const a = healthUrl('aaaaaaaa-0000-4000-8000-000000000001')
    const b = healthUrl('bbbbbbbb-0000-4000-8000-000000000002')
    expect(a).not.toBe(b)
    expect(a.startsWith('/api/whatsapp/health?account=')).toBe(true)
  })

  it('is stable for the same business, so the cache still works', () => {
    const id = 'aaaaaaaa-0000-4000-8000-000000000001'
    expect(healthUrl(id)).toBe(healthUrl(id))
  })

  it('carries only a short prefix of the id', () => {
    expect(healthUrl('aaaaaaaa-0000-4000-8000-000000000001')).toBe(
      '/api/whatsapp/health?account=aaaaaaaa',
    )
  })
})
