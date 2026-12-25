import { describe, expect, it } from 'vitest'
import { cleanReason, countReasons, dayOf, isLapsed, isOverdue, kindOf, readAmount, readDay, readPortfolio, rhythm, type Care } from './care'

const NOW = new Date(2026, 11, 23, 22, 30).getTime()
const care = (last: string | null, every: number | null = 7): Care => ({ seller: null, zone: null, last_order_at: last, order_every_days: every, monthly_value: null, no_buy_reason: null })

it('tells who is leaving by their own rhythm, not by a fixed number of days', () => {
  expect(rhythm(care('2026-12-16'), NOW)).toBe(1)
  expect(isLapsed(care('2026-12-10'), NOW)).toBe(true)
  expect(isLapsed(care('2026-12-10', 14), NOW)).toBe(false)
  expect(isLapsed(care('2026-11-20', null), NOW)).toBe(false)
  expect(isLapsed(care(null), NOW)).toBe(false)
  expect(isLapsed(null, NOW)).toBe(false)
})

it('is overdue from the day after, by the local calendar', () => {
  expect(dayOf(NOW)).toBe('2026-12-23')
  // 23:30 there, already tomorrow for a server in UTC.
  expect(dayOf(Date.parse('2026-12-24T02:30:00Z'))).toBe('2026-12-23')
  expect(isOverdue({ status: 'todo', due_at: '2026-12-23' }, NOW)).toBe(false)
  expect(isOverdue({ status: 'doing', due_at: '2026-12-22' }, NOW)).toBe(true)
  expect(isOverdue({ status: 'done', due_at: '2026-12-22' }, NOW)).toBe(false)
})

it('files what the assistant reports', () => {
  expect(['Reclamo por producto vencido', 'Quiere que pase el vendedor', 'Pedido fuera de lista', 'Pregunta por crédito'].map(kindOf)).toEqual(['claim', 'visit', 'order', 'task'])
})

it('counts the reasons not to buy as the same one however they are written', () => {
  const said = ['precio.', '  Precio ', 'ya tiene   proveedor', '', '...', 'x'.repeat(90)].map(cleanReason)
  expect(said).toEqual(['Precio', 'Precio', 'Ya tiene proveedor', null, null, `X${'x'.repeat(59)}`])
  expect(countReasons(said).slice(0, 2)).toEqual([['Precio', 2], ['Ya tiene proveedor', 1]])
})

describe('the portfolio sheet', () => {
  it('reads amounts and days as written in Chile', () => {
    expect(['$340.000', '340000', '1.250,50', '1200.5', '', 'n/a'].map(readAmount)).toEqual([340000, 340000, 1250.5, 1200.5, null, null])
    expect(['22-12-2026', '2/1/26', '2026-12-22', '31-02-2026', 'ayer'].map(readDay)).toEqual(['2026-12-22', '2026-01-02', '2026-12-22', null, null])
  })
  it('takes the columns it knows and leaves out numbers without a country code', () => {
    const { rows, skipped } = readPortfolio('\uFEFFTeléfono;Almacén;Contacto;Vendedor;Última compra;Compra mensual\n+56 9 1111 2222;Los Ríos;Rosa;Ana;01-12-2026;$340.000\n911112222;Sin código;;;;\n')
    expect(skipped).toBe(1)
    expect(rows).toEqual([{ phone: '56911112222', name: 'Rosa', company: 'Los Ríos', care: { seller: 'Ana', last_order_at: '2026-12-01', monthly_value: 340000 } }])
  })
  it('says nothing was read when there is no phone column', () => {
    expect(readPortfolio('Vendedor\nAna').rows).toEqual([])
  })
})
