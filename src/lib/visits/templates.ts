// What a customer reads about their visit. The same words go as a plain
// message while WhatsApp's 24 hours are open and as a template after them,
// so each account registers these three with Meta once (Automations →
// Visits). Free of server code: the screen that registers them reads it too.

export const VISIT_MESSAGES = ['confirm', 'remind', 'ask'] as const
export type VisitMessage = (typeof VISIT_MESSAGES)[number]

export const VISIT_TEMPLATE: Record<VisitMessage, string> = {
  confirm: 'visita_confirmada',
  remind: 'visita_recordatorio',
  ask: 'visita_seguimiento',
}

interface Wording {
  /** Meta's code for the language. */
  language: string
  /** Between the day and the hour. */
  at: string
  /** For somebody whose name we don't know, and when nobody was named to receive them. */
  nobody: string
  us: string
  /** {{1}} name · {{2}} the day, and the hour before the visit · {{3}} who receives them. */
  body: Record<VisitMessage, string>
}

const WORDINGS: Record<string, Wording> = {
  es: {
    language: 'es',
    at: ' a las ',
    nobody: 'qué tal',
    us: 'nuestro equipo',
    body: {
      confirm: 'Hola {{1}}, tu visita quedó confirmada para el {{2}}. Te recibe {{3}}. Si no puedes ir, escríbeme por aquí y la cambiamos.',
      remind: 'Hola {{1}}, te recuerdo tu visita del {{2}}. Te recibe {{3}}. ¿Sigues pudiendo ir?',
      ask: 'Hola {{1}}, ¿qué te pareció la visita del {{2}}? Cuéntame qué te gustó y qué te hizo dudar.',
    },
  },
  en: {
    language: 'en',
    at: ' at ',
    nobody: 'there',
    us: 'Our team',
    body: {
      confirm: "Hi {{1}}, your visit is confirmed for {{2}}. {{3}} will be waiting for you. If you can't make it, write to me here and we'll change it.",
      remind: 'Hi {{1}}, a reminder of your visit on {{2}}. {{3}} will be waiting for you. Can you still make it?',
      ask: 'Hi {{1}}, what did you think of the visit on {{2}}? Tell me what you liked and what made you hesitate.',
    },
  },
  pt: {
    language: 'pt_BR',
    at: ' às ',
    nobody: 'tudo bem',
    us: 'nossa equipe',
    body: {
      confirm: 'Olá {{1}}, sua visita está confirmada para {{2}}. Quem recebe você é {{3}}. Se não puder ir, me escreva por aqui e mudamos.',
      remind: 'Olá {{1}}, lembrando da sua visita de {{2}}. Quem recebe você é {{3}}. Você ainda consegue ir?',
      ask: 'Olá {{1}}, o que achou da visita de {{2}}? Me conte do que gostou e o que deixou você em dúvida.',
    },
  },
  ko: {
    language: 'ko',
    at: ' ',
    nobody: '고객',
    us: '저희',
    body: {
      confirm: '안녕하세요 {{1}}님, {{2}} 방문이 확정되었습니다. {{3}} 담당자가 맞이합니다. 오시기 어려우면 여기로 알려 주세요. 일정을 바꿔 드릴게요.',
      remind: '안녕하세요 {{1}}님, {{2}} 방문 일정을 알려 드립니다. {{3}} 담당자가 맞이합니다. 예정대로 오실 수 있나요?',
      ask: '안녕하세요 {{1}}님, {{2}} 방문은 어떠셨나요? 마음에 든 점과 망설여지는 점을 알려 주세요.',
    },
  },
}

type Locale = string | null | undefined
const baseOf = (locale: Locale) => String(locale ?? '').toLowerCase().split(/[-_]/)[0]
const wordingFor = (locale: Locale): Wording => WORDINGS[baseOf(locale)] ?? WORDINGS.en

/** "jueves 7 de enero a las 11:00", on the clock of the business. */
export function visitWhen(startsAt: string, zone: string, locale: Locale, withHour = true): string {
  const base = baseOf(locale) in WORDINGS ? baseOf(locale) : 'en'
  const at = new Date(startsAt)
  const said = at.toLocaleDateString(base, { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' })
  const day = base === 'es' ? said.replace(',', '') : said
  return withHour ? `${day}${WORDINGS[base].at}${at.toLocaleTimeString('sv-SE', { timeZone: zone, hour: '2-digit', minute: '2-digit' })}` : day
}

/** How to call somebody by their name. Nobody is called by a number or an emoji. */
export function firstName(name: string | null | undefined, locale: Locale): string {
  const first = name?.trim().split(/\s+/)[0]
  return first && /\p{L}/u.test(first) ? first : wordingFor(locale).nobody
}
/** Meta's code for the language the app speaks. */
export const metaLanguage = (locale: Locale) => wordingFor(locale).language

export interface VisitFacts {
  name: string | null
  startsAt: string
  seller: string | null
}

/** What goes in {{1}}, {{2}} and {{3}}. Afterwards nobody needs the hour, nor who received them. */
export function visitParams(message: VisitMessage, facts: VisitFacts, zone: string, locale: Locale): string[] {
  const params = [
    firstName(facts.name, locale),
    visitWhen(facts.startsAt, zone, locale, message !== 'ask'),
    facts.seller?.trim() || wordingFor(locale).us,
  ]
  return message === 'ask' ? params.slice(0, 2) : params
}

/** The same message as plain text. */
export const visitText = (message: VisitMessage, params: string[], locale: Locale) =>
  wordingFor(locale).body[message].replace(/\{\{(\d)\}\}/g, (_, n) => params[Number(n) - 1] ?? '')

/** What the screen sends to POST /api/whatsapp/templates/submit. */
export function visitTemplatePayload(locale: Locale, message: VisitMessage) {
  const { language, body } = wordingFor(locale)
  const sample = { name: 'Felipe', startsAt: '2027-01-07T14:00:00Z', seller: 'Tomás Arancibia' }
  return {
    name: VISIT_TEMPLATE[message],
    category: 'Utility' as const,
    language,
    body_text: body[message],
    sample_values: { body: visitParams(message, sample, 'America/Santiago', locale) },
  }
}
