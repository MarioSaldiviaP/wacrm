import { expect, it } from 'vitest'
import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'
import { visitParams, visitTemplatePayload, visitText, VISIT_MESSAGES } from './templates'

const zone = 'America/Santiago'
const facts = { name: 'Felipe Cárdenas', startsAt: '2027-01-07T14:00:00Z', seller: 'Tomás Arancibia' }
const read = (message: (typeof VISIT_MESSAGES)[number], over = {}, locale = 'es') =>
  visitText(message, visitParams(message, { ...facts, ...over }, zone, locale), locale)

it('writes the three messages the way a person would', () => {
  expect(read('confirm')).toBe(
    'Hola Felipe, tu visita quedó confirmada para el jueves 7 de enero a las 11:00. Te recibe Tomás Arancibia. Si no puedes ir, escríbeme por aquí y la cambiamos.',
  )
  expect(read('ask')).toBe('Hola Felipe, ¿qué te pareció la visita del jueves 7 de enero? Cuéntame qué te gustó y qué te hizo dudar.')
  // A number for a name is not a name, and somebody always receives them.
  expect(read('remind', { name: '+56 9 0000 0001', seller: null })).toBe(
    'Hola qué tal, te recuerdo tu visita del jueves 7 de enero a las 11:00. Te recibe nuestro equipo. ¿Sigues pudiendo ir?',
  )
})

it.each(['es', 'en', 'pt', 'ko'])('registers a template Meta takes for each message, in %s', (locale) => {
  for (const message of VISIT_MESSAGES) {
    expect(() => validateTemplatePayload(visitTemplatePayload(locale, message))).not.toThrow()
    expect(read(message, {}, locale)).not.toContain('{{')
  }
})
