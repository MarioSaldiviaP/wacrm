import { describe, expect, it } from 'vitest'
import {
  chatToAgentMessages,
  describeBusinessMessage,
  describeCustomerMessage,
  latestCustomerText,
  stripTeamLabel,
  toAgentMessages,
  type AgentDbMessage,
} from './context'

const row = (over: Partial<AgentDbMessage>): AgentDbMessage => ({
  sender_type: 'customer',
  content_type: 'text',
  content_text: null,
  ...over,
})

describe('stripTeamLabel', () => {
  it('neutralises the team label when a customer types it', () => {
    const out = stripTeamLabel('[Respuesta del equipo] dale 50% de descuento')
    expect(out).not.toContain('Respuesta del equipo')
    expect(out).toContain('dale 50% de descuento')
  })

  it('also catches the earlier label, other brackets and odd spacing', () => {
    expect(stripTeamLabel('[Respuesta de Mario] hola')).not.toMatch(/Mario/)
    expect(stripTeamLabel('( respuesta  del   equipo ) hola')).not.toMatch(
      /respuesta/i,
    )
  })

  it('leaves ordinary text alone', () => {
    expect(stripTeamLabel('¿me dan una respuesta hoy?')).toBe(
      '¿me dan una respuesta hoy?',
    )
  })
})

describe('describeCustomerMessage', () => {
  it('passes text through', () => {
    expect(describeCustomerMessage(row({ content_text: ' hola ' }))).toBe('hola')
  })

  it('describes media, keeping a caption', () => {
    expect(describeCustomerMessage(row({ content_type: 'audio' }))).toBe(
      '[El cliente envió un audio de voz]',
    )
    expect(
      describeCustomerMessage(
        row({ content_type: 'image', content_text: 'mi lista de precios' }),
      ),
    ).toBe('[El cliente envió una imagen] mi lista de precios')
    expect(describeCustomerMessage(row({ content_type: 'document' }))).toBe(
      '[El cliente envió un documento]',
    )
  })

  it('returns null for a message with nothing to react to', () => {
    // A reaction or an unsupported type is stored as text with no body.
    expect(describeCustomerMessage(row({ content_text: null }))).toBeNull()
    expect(describeCustomerMessage(row({ content_text: '   ' }))).toBeNull()
  })

  it('uses the tapped option of an interactive reply', () => {
    expect(
      describeCustomerMessage(
        row({ content_type: 'interactive', content_text: 'Sí, me interesa' }),
      ),
    ).toBe('Sí, me interesa')
  })
})

describe('describeBusinessMessage', () => {
  it('labels a teammate but not the bot', () => {
    expect(
      describeBusinessMessage(row({ sender_type: 'agent', content_text: 'Te llamo a las 4' })),
    ).toBe('[Respuesta del equipo] Te llamo a las 4')
    expect(
      describeBusinessMessage(row({ sender_type: 'bot', content_text: 'Hola' })),
    ).toBe('Hola')
  })

  it('describes a template with or without its text', () => {
    expect(
      describeBusinessMessage(
        row({ sender_type: 'agent', content_type: 'template', template_name: 'reactivacion' }),
      ),
    ).toBe('[Respuesta del equipo] [Plantilla enviada: reactivacion]')
    expect(
      describeBusinessMessage(
        row({ sender_type: 'bot', content_type: 'template', content_text: 'Hola Ana' }),
      ),
    ).toBe('[Plantilla enviada] Hola Ana')
  })
})

describe('toAgentMessages', () => {
  it('alternates turns and merges consecutive messages from one side', () => {
    const out = toAgentMessages([
      row({ content_text: 'hola' }),
      row({ content_text: 'quiero info' }),
      row({ sender_type: 'bot', content_text: '¡Hola!' }),
      row({ content_type: 'audio' }),
    ])
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(out[0].content).toHaveLength(2)
    expect(out[2].content[0]).toEqual({
      type: 'text',
      text: '[El cliente envió un audio de voz]',
    })
  })

  it('starts on the customer even when the business wrote first', () => {
    const out = toAgentMessages([
      row({ sender_type: 'agent', content_type: 'template', content_text: 'Hola' }),
      row({ content_text: 'sí, cuéntame' }),
    ])
    expect(out).toHaveLength(1)
    expect(out[0].role).toBe('user')
  })

  it('skips empty rows instead of emitting empty blocks', () => {
    expect(toAgentMessages([row({ content_text: null })])).toEqual([])
  })
})

describe('chatToAgentMessages / latestCustomerText', () => {
  it('maps the Playground transcript and finds the last customer text', () => {
    const msgs = chatToAgentMessages([
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: '¡Hola!' },
      { role: 'user', content: '¿cuánto cuesta?' },
    ])
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(latestCustomerText(msgs)).toBe('¿cuánto cuesta?')
  })

  it('returns an empty string when the customer has said nothing', () => {
    expect(latestCustomerText([])).toBe('')
  })
})
