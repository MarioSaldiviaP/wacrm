import { describe, expect, it } from 'vitest'
import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'
import {
  TEAM_ALERT_BODIES,
  TEAM_ALERT_TEMPLATE,
  teamAlertBodyFor,
  teamAlertSubmitPayload,
} from './team-alert-template'

describe('the team alert template', () => {
  it('has a name Meta accepts: lowercase letters, digits and underscores', () => {
    expect(TEAM_ALERT_TEMPLATE).toMatch(/^[a-z0-9_]+$/)
  })

  it.each(Object.entries(TEAM_ALERT_BODIES))('%s: two variables, in order, never at an edge', (_locale, tpl) => {
    expect(tpl.body.match(/\{\{\d+\}\}/g)).toEqual(['{{1}}', '{{2}}'])
    // Meta rejects a body that starts or ends with a variable, or that
    // puts two of them side by side.
    expect(tpl.body.startsWith('{{')).toBe(false)
    expect(tpl.body.endsWith('}}')).toBe(false)
    expect(tpl.body).not.toMatch(/\}\}\s*\{\{/)
    expect(tpl.body.length).toBeLessThanOrEqual(1024)
    expect(tpl.samples).toHaveLength(2)
    expect(tpl.samples.every((s) => s.trim().length > 0)).toBe(true)
    expect(tpl.language).toMatch(/^[a-z]{2}(_[A-Z]{2})?$/)
    expect(tpl.body).not.toMatch(/\n|\t/)
  })

  // The same checks the submit route runs before anything reaches Meta.
  it.each(['es', 'en', 'pt', 'ko', 'fr'])('%s: passes the app’s own template checks', (locale) => {
    expect(validateTemplatePayload(teamAlertSubmitPayload(locale))).toMatchObject({
      bodyVarCount: 2,
      headerVarCount: 0,
    })
  })

  it('picks the text by interface language and falls back to English', () => {
    expect(teamAlertBodyFor('es').language).toBe('es')
    expect(teamAlertBodyFor('es-CL').language).toBe('es')
    expect(teamAlertBodyFor('pt').language).toBe('pt_BR')
    expect(teamAlertBodyFor('fr')).toBe(TEAM_ALERT_BODIES.en)
    expect(teamAlertBodyFor(null)).toBe(TEAM_ALERT_BODIES.en)
  })

  it('builds what the submit route expects: a utility template with its examples', () => {
    expect(teamAlertSubmitPayload('es')).toEqual({
      name: 'aviso_equipo',
      category: 'Utility',
      language: 'es',
      body_text: TEAM_ALERT_BODIES.es.body,
      sample_values: { body: TEAM_ALERT_BODIES.es.samples },
    })
  })
})
