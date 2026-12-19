import { describe, expect, it } from 'vitest'
import { confirmationFor, missingFields, parseBrief } from './brief'

const TEXT =
  'Llama a Ricardo, su número es 9 0000 0001, la empresa es Empresa Ejemplo. ' +
  'Dejó sus datos en la campaña de Instagram. Es un hotel, quiero agendar una reunión.'
const ANSWER = {
  nombre: 'Ricardo',
  phone: '+56900000001',
  empresa: 'empresa ejemplo',
  origen: 'la campaña de Instagram',
  escenario: 'Hotel',
  objetivo: 'Agendar una reunión',
}
const parse = (over = {}, text = TEXT) =>
  parseBrief('```json\n' + JSON.stringify({ ...ANSWER, ...over }) + '\n```', text)

describe('parseBrief', () => {
  it('reads a complete request', () => {
    expect(parse()).toEqual(ANSWER)
    expect(missingFields(parse())).toEqual([])
    expect(confirmationFor(parse().phone)).toBe('0001')
  })

  it('drops an origin, a company or a number that is not in the text', () => {
    const brief = parse({ origen: 'nuestra web', empresa: 'Otra', phone: '+56911112222' })
    expect(brief).toMatchObject({ origen: '', empresa: '', phone: '' })
    expect(missingFields(brief)).toEqual(['phone', 'empresa', 'origen'])
  })

  it('asks for everything when the answer is not a card', () => {
    expect(missingFields(parseBrief('No puedo ayudar.', TEXT))).toHaveLength(6)
    expect(missingFields(parseBrief('{"nombre": 3}', TEXT))).toHaveLength(6)
  })
})
