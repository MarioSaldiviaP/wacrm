import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentImageBlock } from './anthropic'
import {
  buildAgentMessages,
  chatToAgentMessages,
  describeBusinessMessage,
  describeCustomerMessage,
  hasImages,
  latestCustomerText,
  pendingImageRows,
  stripTeamLabel,
  toAgentMessages,
  withoutImages,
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

  it('calls a WebP image what it is on WhatsApp: a sticker', () => {
    expect(
      describeCustomerMessage(
        row({ content_type: 'image', media_type: 'image/webp' }),
      ),
    ).toBe('[El cliente envió un sticker]')
    expect(
      describeCustomerMessage(
        row({ content_type: 'image', media_type: 'image/jpeg' }),
      ),
    ).toBe('[El cliente envió una imagen]')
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

// ------------------------------------------------------------
// Photos
// ------------------------------------------------------------

const photo = (over: Partial<AgentDbMessage> = {}): AgentDbMessage =>
  row({
    content_type: 'image',
    media_url: '/api/media/chat-media/account-x/inbound/1.jpg',
    media_type: 'image/jpeg',
    ...over,
  })

const block = (data: string): AgentImageBlock => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/jpeg', data },
})

describe('pendingImageRows', () => {
  it('takes only the photos of the newest customer burst', () => {
    const old = photo()
    const fresh = photo({ content_text: 'mi sistema' })
    const rows = [
      old,
      row({ sender_type: 'bot', content_text: '¿Qué sistema usas?' }),
      row({ content_text: 'este' }),
      fresh,
    ]
    expect(pendingImageRows(rows)).toEqual([fresh])
  })

  it('returns nothing once the business has answered', () => {
    expect(
      pendingImageRows([photo(), row({ sender_type: 'agent', content_text: 'ok' })]),
    ).toEqual([])
  })

  it('keeps the newest ones, oldest first, when there are too many', () => {
    const a = photo({ content_text: 'a' })
    const b = photo({ content_text: 'b' })
    const c = photo({ content_text: 'c' })
    expect(pendingImageRows([a, b, c], 2)).toEqual([b, c])
  })

  it('leaves out stickers, other formats and rows without a file', () => {
    expect(
      pendingImageRows([
        photo({ media_type: 'image/webp' }),
        photo({ media_type: 'image/gif' }),
        photo({ media_url: null }),
        photo({ media_type: null }),
        row({ content_type: 'document', media_url: '/x', media_type: 'image/jpeg' }),
      ]),
    ).toEqual([])
  })
})

describe('toAgentMessages with photos', () => {
  it('puts the photo ahead of its description', () => {
    const p = photo({ content_text: 'mi lista' })
    const out = toAgentMessages(
      [row({ content_text: 'hola' }), p],
      new Map([[p, block('AAAA')]]),
    )
    expect(out).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'hola' },
          block('AAAA'),
          { type: 'text', text: '[El cliente envió una imagen] mi lista' },
        ],
      },
    ])
  })

  it('never attaches a photo to something the business sent', () => {
    const sent = row({
      sender_type: 'agent',
      content_type: 'image',
      content_text: 'catálogo',
    })
    const out = toAgentMessages(
      [row({ content_text: 'hola' }), sent, row({ content_text: 'gracias' })],
      new Map([[sent, block('AAAA')]]),
    )
    expect(hasImages(out)).toBe(false)
  })

  it('withoutImages takes them back out and leaves the text', () => {
    const p = photo()
    const out = toAgentMessages([p], new Map([[p, block('AAAA')]]))
    expect(hasImages(out)).toBe(true)
    const plain = withoutImages(out)
    expect(hasImages(plain)).toBe(false)
    expect(plain[0].content).toEqual([
      { type: 'text', text: '[El cliente envió una imagen]' },
    ])
    // The original is untouched.
    expect(hasImages(out)).toBe(true)
  })

  it('latestCustomerText ignores the photo block', () => {
    const p = photo({ content_text: 'precio?' })
    const out = toAgentMessages([p], new Map([[p, block('AAAA')]]))
    expect(latestCustomerText(out)).toBe('[El cliente envió una imagen] precio?')
  })
})

describe('buildAgentMessages', () => {
  // Newest first, the way the query returns them.
  const dbWith = (rows: AgentDbMessage[]) => {
    const select = vi.fn()
    const chain: Record<string, unknown> = {
      select: (cols: string) => {
        select(cols)
        return chain
      },
      eq: () => chain,
      order: () => chain,
      limit: () => Promise.resolve({ data: rows, error: null }),
    }
    return {
      db: { from: () => chain } as unknown as SupabaseClient,
      select,
    }
  }

  it('reads the message being answered last, even if a reply crossed with it', async () => {
    const { db } = dbWith([
      row({ sender_type: 'bot', content_text: 'Hola, ¿qué vendes?', message_id: 'r1' }),
      row({ content_text: 'Vendo repuestos', message_id: 'm2' }),
      row({ content_text: 'Hola', message_id: 'm1' }),
    ])
    const out = await buildAgentMessages(db, 'conv-1', { answering: 'm2' })
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(out.at(-1)!.content).toEqual([{ type: 'text', text: 'Vendo repuestos' }])
  })

  it('reads the media columns and attaches what the loader returns', async () => {
    const fresh = photo({ content_text: 'mira' })
    const { db, select } = dbWith([
      fresh,
      row({ sender_type: 'bot', content_text: '¿Qué sistema usas?' }),
      photo(),
    ])
    const loadImage = vi.fn(async () => block('BBBB'))
    const out = await buildAgentMessages(db, 'conv-1', { loadImage })

    expect(select.mock.calls[0][0]).toContain('media_url')
    expect(select.mock.calls[0][0]).toContain('media_type')
    // Only the photo after the bot's message is fetched.
    expect(loadImage).toHaveBeenCalledTimes(1)
    expect(loadImage).toHaveBeenCalledWith(fresh)
    expect(out[out.length - 1].content).toEqual([
      block('BBBB'),
      { type: 'text', text: '[El cliente envió una imagen] mira' },
    ])
  })

  it('keeps the description when the photo cannot be loaded', async () => {
    const { db } = dbWith([photo()])
    const out = await buildAgentMessages(db, 'conv-1', {
      loadImage: async () => null,
    })
    expect(out).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: '[El cliente envió una imagen]' }],
      },
    ])
  })

  it('attaches nothing without a loader', async () => {
    const { db } = dbWith([photo()])
    expect(hasImages(await buildAgentMessages(db, 'conv-1'))).toBe(false)
  })
})
