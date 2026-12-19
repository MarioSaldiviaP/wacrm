import { describe, expect, it } from 'vitest'
import { askedInARow, describeClient, type BriefCall } from './client-brief'
import { buildAgentSystem } from './run'

const NOW = Date.parse('2026-12-19T12:00:00Z')
const call = (over: Partial<BriefCall> = {}): BriefCall => ({
  started_at: '2026-12-19T09:00:00Z',
  summary: null, pain: null, questions: null, agreement: null, next_step: null, interest: null,
  ...over,
})

describe('describeClient', () => {
  it('brings what the person said on the phone into the chat', () => {
    const brief = describeClient(
      { name: 'Camila', company: 'Los Aromos', calls: [call({ pain: 'Los viernes\nse juntan', agreement: 'Mandar 5 productos', interest: 'low' })] },
      NOW,
    )
    expect(brief).toContain('Camila, de Los Aromos')
    expect(brief).toContain('Última llamada (hace 3 h)')
    expect(brief).toContain('Lo que le duele: Los viernes se juntan')
    expect(brief).toContain('Acordaron: Mandar 5 productos')
    expect(brief).toContain('no insistas')
    expect(buildAgentSystem({ userPrompt: 'Guion', knowledge: [], state: 'x', timezone: 'UTC', client: brief })[1].text).toContain(brief)
  })

  it('does not sell again to a client, and notices who comes back', () => {
    expect(describeClient({ calls: [], deal: { status: 'won', stage: 'Demo' } }, NOW)).toContain('Ya es cliente')
    expect(describeClient({ calls: [], quietSince: '2026-12-16T11:00:00Z' }, NOW)).toContain('hace 3 días')
    expect(describeClient({ name: 'Ana', calls: [], quietSince: '2026-12-19T11:00:00Z' }, NOW)).not.toContain('pausa')
  })

  it('counts a call as having talked', () => {
    const facts = { name: 'Ana', quietSince: '2026-12-16T11:00:00Z' }
    expect(describeClient({ ...facts, calls: [call({ summary: 'Hablaron' })] }, NOW)).not.toContain('pausa')
  })

  it('stops asking after two requests in a row', () => {
    expect(askedInARow(['¿Me mandas 3 productos?', '¿Qué ERP usan?', 'Hola'])).toBe(2)
    expect(askedInARow(['Te dejo un ejemplo.', '¿Qué ERP usan?'])).toBe(0)
    expect(describeClient({ name: 'Ana', calls: [], askedInARow: 2 }, NOW)).toContain('no le pidas nada más')
    expect(describeClient({ name: 'Ana', calls: [], askedInARow: 1 }, NOW)).not.toContain('no le pidas nada más')
  })

  it('says nothing when there is nothing to say', () => {
    expect(describeClient({ calls: [call()] }, NOW)).toBe('')
  })
})
