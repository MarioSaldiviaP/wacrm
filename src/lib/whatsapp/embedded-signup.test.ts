import { describe, expect, it } from 'vitest'
import {
  embeddedSignupAppSecret,
  embeddedSignupPublicConfig,
  generateTwoStepPin,
  isFacebookOrigin,
  parseEmbeddedSignupMessage,
} from './embedded-signup'

describe('embeddedSignupPublicConfig', () => {
  const full = {
    META_APP_ID: '1241442420200422',
    META_APP_SECRET: 'secret-one',
    META_EMBEDDED_SIGNUP_CONFIG_ID: '987654321012345',
  }

  it('is enabled when app id, config id and a secret are present', () => {
    const config = embeddedSignupPublicConfig(full)
    expect(config.enabled).toBe(true)
    expect(config.appId).toBe('1241442420200422')
    expect(config.configId).toBe('987654321012345')
    expect(config.graphVersion).toMatch(/^v\d+\.\d$/)
  })

  it.each(['META_APP_ID', 'META_APP_SECRET', 'META_EMBEDDED_SIGNUP_CONFIG_ID'])(
    'is disabled without %s',
    (key) => {
      const env = { ...full, [key]: undefined }
      expect(embeddedSignupPublicConfig(env).enabled).toBe(false)
    },
  )

  it('rejects non-numeric ids instead of handing them to the SDK', () => {
    expect(embeddedSignupPublicConfig({ ...full, META_APP_ID: 'my-app' }).enabled).toBe(false)
    expect(
      embeddedSignupPublicConfig({ ...full, META_EMBEDDED_SIGNUP_CONFIG_ID: 'abc' }).enabled,
    ).toBe(false)
  })

  it('honours META_API_VERSION', () => {
    expect(embeddedSignupPublicConfig({ ...full, META_API_VERSION: 'v25.0' }).graphVersion).toBe(
      'v25.0',
    )
  })
})

describe('embeddedSignupAppSecret', () => {
  it('uses the first listed secret', () => {
    expect(embeddedSignupAppSecret({ META_APP_SECRET: ' one , two ' })).toBe('one')
  })

  it('prefers the explicit secret', () => {
    expect(
      embeddedSignupAppSecret({
        META_APP_SECRET: 'one,two',
        META_EMBEDDED_SIGNUP_APP_SECRET: 'two',
      }),
    ).toBe('two')
  })

  it('is null when nothing usable is set', () => {
    expect(embeddedSignupAppSecret({})).toBeNull()
    expect(embeddedSignupAppSecret({ META_APP_SECRET: ' , ' })).toBeNull()
  })
})

describe('isFacebookOrigin', () => {
  it.each(['https://www.facebook.com', 'https://web.facebook.com', 'https://facebook.com'])(
    'accepts %s',
    (origin) => expect(isFacebookOrigin(origin)).toBe(true),
  )

  it.each([
    'http://www.facebook.com',
    'https://facebook.com.evil.example',
    'https://notfacebook.com',
    'https://evil.example/?facebook.com',
    'not a url',
    '',
  ])('rejects %s', (origin) => expect(isFacebookOrigin(origin)).toBe(false))
})

describe('parseEmbeddedSignupMessage', () => {
  const origin = 'https://www.facebook.com'
  const finish = (event: string, data: Record<string, unknown>) =>
    JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data })

  it('reads a finished Cloud API signup', () => {
    expect(
      parseEmbeddedSignupMessage(
        origin,
        finish('FINISH', { phone_number_id: '111222333', waba_id: '444555666', business_id: '777' }),
      ),
    ).toEqual({
      kind: 'finished',
      phoneNumberId: '111222333',
      wabaId: '444555666',
      businessId: '777',
      coexistence: false,
    })
  })

  it('flags the WhatsApp Business app (QR) flow as coexistence', () => {
    const session = parseEmbeddedSignupMessage(
      origin,
      finish('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', {
        phone_number_id: '111222333',
        waba_id: '444555666',
      }),
    )
    expect(session).toMatchObject({ kind: 'finished', coexistence: true, businessId: null })
  })

  it('accepts an already-parsed object and numeric ids', () => {
    const session = parseEmbeddedSignupMessage(origin, {
      type: 'WA_EMBEDDED_SIGNUP',
      event: 'FINISH',
      data: { phone_number_id: 111222333, waba_id: 444555666 },
    })
    expect(session).toMatchObject({ phoneNumberId: '111222333', wabaId: '444555666' })
  })

  it('reports a finish without a number', () => {
    expect(parseEmbeddedSignupMessage(origin, finish('FINISH_ONLY_WABA', { waba_id: '1' }))).toEqual({
      kind: 'finished_without_number',
      event: 'FINISH_ONLY_WABA',
    })
    expect(parseEmbeddedSignupMessage(origin, finish('FINISH', { waba_id: '1' }))).toEqual({
      kind: 'finished_without_number',
      event: 'FINISH',
    })
  })

  it('reports an abandoned flow with the step', () => {
    expect(
      parseEmbeddedSignupMessage(origin, finish('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' })),
    ).toEqual({ kind: 'cancelled', step: 'PHONE_NUMBER_SETUP' })
  })

  it('reports an error even when Meta labels it CANCEL', () => {
    expect(
      parseEmbeddedSignupMessage(
        origin,
        finish('CANCEL', { error_message: 'Something broke', error_code: '524126' }),
      ),
    ).toEqual({ kind: 'error', message: 'Something broke', code: '524126' })
  })

  it('ignores other origins, other message types and non-JSON noise', () => {
    expect(
      parseEmbeddedSignupMessage(
        'https://evil.example',
        finish('FINISH', { phone_number_id: '1', waba_id: '2' }),
      ),
    ).toBeNull()
    expect(parseEmbeddedSignupMessage(origin, JSON.stringify({ type: 'OTHER' }))).toBeNull()
    expect(parseEmbeddedSignupMessage(origin, 'cb=f1a2&domain=example.com')).toBeNull()
    expect(parseEmbeddedSignupMessage(origin, null)).toBeNull()
    expect(parseEmbeddedSignupMessage(origin, finish('SOMETHING_NEW', {}))).toBeNull()
  })
})

describe('generateTwoStepPin', () => {
  it('is always six digits, zero-padded', () => {
    expect(generateTwoStepPin(() => 42)).toBe('000042')
    expect(generateTwoStepPin(() => 999_999)).toBe('999999')
    for (let i = 0; i < 50; i++) expect(generateTwoStepPin()).toMatch(/^\d{6}$/)
  })
})
