import { expect, it, vi } from 'vitest'

vi.mock('next-intl/server', () => ({ getRequestConfig: (config: unknown) => config }))
vi.mock('@/lib/brand-request', () => ({ getRequestBrandId: async () => 'wsp-commerce' }))

it('tells every screen the hour of the business, not the one of the server', async () => {
  const config = (await import('./request')).default as unknown as () => Promise<{ timeZone?: string }>
  expect((await config()).timeZone).toBe('America/Santiago')
})
