import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'acct-1', userId: 'u-1' }),
  toErrorResponse: (err: unknown) => {
    throw err
  },
}))
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      upsert: async (v: Record<string, unknown>) => {
        h.row = { ...h.row, ...v }
        return { error: null }
      },
    }),
  }),
}))
vi.mock('@/lib/erp/store', () => ({ loadErpConnection: async () => h.row, syncErp: async () => ({ products: 1, customers: 1 }) }))

import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { POST } from './route'

const save = async (body: unknown) => (await POST(new Request('http://localhost/api/erp/connection', { method: 'POST', body: JSON.stringify(body) }))).status
const SAP = { provider: 'sap_b1', base_url: 'https://sap.test:50000', settings: { companyDb: 'SBO_PRUEBA', user: 'crm', priceList: '2' } }

beforeEach(() => {
  h.row = {
    provider: 'random', base_url: 'https://erp.test', token: encrypt('uno'), enabled: true, write_orders: true, price_list: '01P', synced_at: 'ayer',
    settings: { empresa: '01', rut: '76000000', tido: 'NVV', modalidad: 'WEB', bodega: '' },
  }
})

it('another ERP starts from nothing: no password, no switches, no catalogue', async () => {
  const before = h.row
  expect(await save(SAP)).toBe(400)
  expect(h.row).toBe(before)
  expect(await save({ ...SAP, token: 'dos' })).toBe(200)
  expect(h.row).toMatchObject({ ...SAP, settings: { companyDb: 'SBO_PRUEBA', user: 'crm', warehouse: '', priceList: 2 }, enabled: false, write_orders: false, price_list: null, synced_at: null })
  expect(h.row?.token).not.toContain('dos')
  expect(decrypt(h.row?.token as string)).toBe('dos')
})

it('the stored password stays for its own address only', async () => {
  expect(await save({ base_url: 'https://other.test' })).toBe(400)
  expect(await save({ write_orders: false })).toBe(200)
  expect(h.row).toMatchObject({ provider: 'random', enabled: true, write_orders: false, synced_at: 'ayer' })
  expect(decrypt(h.row?.token as string)).toBe('uno')
})

it.each([
  ['no https', { base_url: 'http://sap.test' }],
  ['an ERP nobody knows', { provider: 'otro' }],
  ['no company database', { settings: { user: 'crm' } }],
  ['a price list that is no number', { settings: { ...SAP.settings, priceList: 'mayorista' } }],
])('refuses %s', async (_, over) => {
  const before = h.row
  expect(await save({ ...SAP, token: 'dos', ...over })).toBe(400)
  expect(h.row).toBe(before)
})
