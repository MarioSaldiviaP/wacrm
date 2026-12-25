import { describe, expect, it } from 'vitest'
import { FRESH, momentAt, nextStep, visitPlan, VISIT_STAGE, wallClock, type Visit } from './plan'

const zone = 'America/Santiago'
const at = (day: string, clock: string) => momentAt(day, clock, zone)!.getTime()
const iso = (day: string, clock: string) => momentAt(day, clock, zone)!.toISOString()
const shown = (ms: number) => new Date(ms).toLocaleString('sv-SE', { timeZone: zone }).slice(0, 16)

// Thursday 7 January 2027, 11:00.
const visit = (patch: Partial<Visit> = {}): Visit => ({
  ...FRESH, status: 'doing', starts_at: iso('2027-01-07', '11:00'), seller: 'Tomás', seller_phone: '+56900000199',
  confirmed_at: iso('2027-01-04', '15:00'), ...patch,
})
const next = (v: Visit, now: number, calls = true) => {
  const stop = nextStep(v, { zone, now, calls })
  return stop && [stop.step, shown(stop.at)]
}

describe('what comes next with a visit', () => {
  it('goes from the confirmation to the two calls, one at a time', () => {
    const now = at('2027-01-04', '15:00')
    expect(visitPlan(visit(), { zone, now, calls: true }).map((s) => [s.step, shown(s.at), s.done])).toEqual([
      ['confirm', '2027-01-04 15:00', true],
      ['remind', '2027-01-06 11:00', false],
      ['ask', '2027-01-08 11:00', false],
      // Three days later is a Sunday: nobody is phoned on a weekend.
      ['seller', '2027-01-11 11:00', false],
      ['customer', '2027-01-12 11:00', false],
    ])
    expect(next(visit({ confirmed_at: null }), now)?.[0]).toBe('confirm')
    expect(next(visit(), now)).toEqual(['remind', '2027-01-06 11:00'])
    const asked = visit({ reminded_at: iso('2027-01-06', '11:00'), asked_at: iso('2027-01-08', '11:00') })
    expect(next(asked, now)).toEqual(['seller', '2027-01-11 11:00'])
    // The customer is only phoned the day after the salesperson.
    expect(next({ ...asked, seller_called_at: iso('2027-01-12', '11:02') }, now)).toEqual(['customer', '2027-01-13 11:02'])
    // Without calls a person asks the salesperson, and that is where it ends.
    expect(next({ ...asked, seller_called_at: iso('2027-01-12', '11:02') }, now, false)).toBeNull()
  })

  it('reminds that same morning when it was agreed the day before, and never at night', () => {
    expect(next(visit({ confirmed_at: iso('2027-01-06', '18:00') }), at('2027-01-06', '18:00'))).toEqual(['remind', '2027-01-07 09:00'])
    // Agreed an hour before: the confirmation was reminder enough.
    expect(next(visit({ confirmed_at: iso('2027-01-07', '10:00') }), at('2027-01-07', '10:00'))?.[0]).toBe('ask')
    // At eight in the morning, 24 hours before is too early to write.
    expect(next(visit({ starts_at: iso('2027-01-07', '08:00') }), at('2027-01-04', '15:00'))).toEqual(['remind', '2027-01-06 09:00'])
  })

  it('catches up after a stop without piling the steps up, and still at a decent hour', () => {
    // Nothing ran for a week and it comes back on a Saturday night.
    const night = at('2027-01-16', '23:10')
    expect(next(visit(), night)).toEqual(['ask', '2027-01-17 09:00'])
    expect(next(visit({ asked_at: iso('2027-01-17', '09:00') }), at('2027-01-17', '09:01'))).toEqual(['seller', '2027-01-18 10:00'])
    // Once the visit is about to begin the reminder is dropped.
    expect(next(visit(), at('2027-01-07', '10:31'))?.[0]).toBe('ask')
  })

  it('lets nobody be phoned on a holiday', () => {
    // Visited on Tuesday 29 December: three days later is New Year's Day, and then a weekend.
    const before = visit({ starts_at: iso('2026-12-29', '11:00'), confirmed_at: iso('2026-12-28', '10:00'), reminded_at: iso('2026-12-29', '09:00'), asked_at: iso('2026-12-30', '11:00') })
    expect(next(before, at('2026-12-30', '12:00'))).toEqual(['seller', '2027-01-04 11:00'])
  })

  it('does nothing before the team confirms, without an hour, or once the outcome is known', () => {
    const now = at('2027-01-20', '12:00')
    expect(next(visit({ status: 'todo' }), now)).toBeNull()
    expect(next(visit({ starts_at: null }), now)).toBeNull()
    expect(next(visit({ outcome: 'declined' }), now)).toBeNull()
    expect(visitPlan(visit({ status: 'done', outcome: 'declined' }), { zone, now, calls: true }).map((s) => s.step)).toEqual(['confirm'])
  })

  it('says which step could not be done', () => {
    const stuck = visit({ reminded_at: iso('2027-01-06', '11:00'), problem: 'remind:no_template' })
    expect(visitPlan(stuck, { zone, now: at('2027-01-06', '12:00'), calls: true }).filter((s) => s.failed).map((s) => s.step)).toEqual(['remind'])
  })
})

it('reads a day and an hour on the clock of the business', () => {
  expect(momentAt('2027-01-07', '11:00', zone)!.toISOString()).toBe('2027-01-07T14:00:00.000Z')
  expect(momentAt('2027-07-07', '11:00', zone)!.toISOString()).toBe('2027-07-07T15:00:00.000Z')
  expect(wallClock('2027-07-07T15:00:00.000Z', zone)).toEqual({ day: '2027-07-07', clock: '11:00' })
  for (const [day, clock] of [['2027-02-30', '11:00'], ['mañana', '11:00'], ['2027-01-07', 'en la tarde'], ['2027-01-07', '25:00']]) {
    expect(momentAt(day, clock, zone)).toBeNull()
  }
})

it('tells the stages of a visit by their name', () => {
  for (const name of ['Visita agendada', 'Visita confirmada']) expect([VISIT_STAGE.booked.test(name), VISIT_STAGE.made.test(name)]).toEqual([true, false])
  for (const name of ['Visitó', 'Visita realizada', 'Visited']) expect([VISIT_STAGE.booked.test(name), VISIT_STAGE.made.test(name)]).toEqual([false, true])
  for (const name of ['Visita pedida', 'Interesado', 'Visitas']) expect([VISIT_STAGE.booked.test(name), VISIT_STAGE.made.test(name)]).toEqual([false, false])
})
