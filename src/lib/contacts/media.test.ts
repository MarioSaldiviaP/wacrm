import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'

import en from '../../../messages/en.json'
import es from '../../../messages/es.json'
import ko from '../../../messages/ko.json'
import pt from '../../../messages/pt.json'
import { chatLink, LINKED, MEDIA, mediumNamed, mediumOf, mediumSaid, SYSTEMS } from './media'

describe('the media people come from', () => {
  it.each(Object.entries({ en, es, ko, pt }))('has a name for each, and knows its own links back (%s)', (locale, messages) => {
    const t = createTranslator({ locale, messages, namespace: 'Origins' })
    for (const key of [...SYSTEMS, ...(Object.keys(MEDIA) as (keyof typeof MEDIA)[])]) expect(t(key)).not.toBe('')
    for (const medium of LINKED) expect(mediumSaid(t('hello', { medium, name: t(medium) })), medium).toBe(medium)
  })

  it('reads it in what people say on their own, and in nothing else', () => {
    expect(mediumSaid('Buenas! los encontré por Google Maps, tienen stock?')).toBe('google')
    expect(mediumSaid('Hola, llegué por un video de You Tube')).toBe('youtube')
    expect(mediumSaid('Vengo desde Linked In')).toBe('linkedin')
    expect(mediumSaid('Buenas, me los recomendó un colega')).toBe('referral')
    expect(mediumSaid('Hola, vengo recomendado por Juan')).toBe('referral')
    expect(mediumSaid('los conocimos en Expomin y quedamos en hablar')).toBe('event')
    expect(mediumSaid('Hola! los escuché en la radio')).toBe('offline')
    // The network comes before the ad, wherever it was seen.
    expect(mediumSaid('Hola, vi su aviso de la feria en Instagram')).toBe('instagram')
    expect(mediumSaid('¿Qué modelo me recomiendan? ¿me recomendarías el azul?')).toBeNull()
    expect(mediumSaid('Hola, vi una radio en su página web')).toBe('web')
    expect(mediumSaid('¿Exportan? vi que son exportadores')).toBeNull()
    expect(mediumSaid('¿Tienen el volante del Yaris? ¿ya les llegó el letrero?')).toBeNull()
    expect(mediumSaid('Hola, quiero publicar un aviso en Instagram')).toBeNull()
    expect(mediumSaid('¿Me mandan la cotización al correo?')).toBeNull()
    expect(mediumSaid('Hola! precio?')).toBeNull()
    expect(mediumSaid(null)).toBeNull()
  })

  it('knows one by the name a list gives it', () => {
    expect(['LinkedIn', ' Google Ads', 'Correo', 'Página web', 'call', 'Meta Ads', 'toString', '', 7].map(mediumNamed)).toEqual([
      'linkedin', 'google', 'email', 'web', 'call', 'ad', null, null, null,
    ])
    expect(['Referido', 'recomendación', 'Feria Expomin', 'Evento', 'Aviso en radio', 'Publicidad tradicional', 'Exportadora'].map(mediumNamed)).toEqual([
      'referral', 'referral', 'event', 'event', 'offline', 'offline', null,
    ])
  })

  it('takes what is written down, then where the ad was seen', () => {
    expect(mediumOf({ medium: 'linkedin', source_type: 'ad', source_url: 'https://www.instagram.com/p/x' })).toBe('linkedin')
    expect(mediumOf({ source_type: 'ad', source_url: 'https://www.instagram.com/p/x' })).toBe('instagram')
    expect(mediumOf({ source_type: 'post', source_url: 'https://m.facebook.com/x' })).toBe('facebook')
    // Every Meta ad comes through fb.me: it doesn't say which network.
    expect(mediumOf({ source_type: 'ad', source_url: 'https://fb.me/x' })).toBe('ad')
    expect(mediumOf({ source_type: 'post' })).toBe('social')
    expect(mediumOf({ medium: 'constructor', source_url: 'https://notinstagram.com' })).toBe('ad')
    expect(mediumOf(null)).toBeNull()
  })

  it('opens the chat with the message written', () => {
    expect(chatLink('+56 9 1234 5678', 'Hola, los vi en Google')).toBe('https://wa.me/56912345678?text=Hola%2C%20los%20vi%20en%20Google')
  })
})
