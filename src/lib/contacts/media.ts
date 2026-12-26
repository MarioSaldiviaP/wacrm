// Where people come from: three systems, and the media each one has.

/** Who moved first: they came to us, we went to them, or it went out on its own. */
export const SYSTEMS = ['inbound', 'outbound', 'system'] as const
export type SystemKey = (typeof SYSTEMS)[number]

/** Every medium and the system it belongs to, in the order they are listed. */
export const MEDIA = {
  instagram: 'inbound',
  facebook: 'inbound',
  linkedin: 'inbound',
  youtube: 'inbound',
  google: 'inbound',
  // An ad or a post that doesn't say where it was seen.
  ad: 'inbound',
  social: 'inbound',
  web: 'inbound',
  // Somebody who knows us sent them, they met us at a fair, or saw us on paper, on the street, on the radio.
  referral: 'inbound',
  event: 'inbound',
  offline: 'inbound',
  direct: 'inbound',
  broadcast: 'outbound',
  email: 'outbound',
  call: 'outbound',
  team: 'outbound',
  automation: 'system',
} as const satisfies Record<string, SystemKey>
export type Medium = keyof typeof MEDIA
export const isMedium = (value: unknown): value is Medium => typeof value === 'string' && Object.hasOwn(MEDIA, value)

/** WhatsApp doesn't say it when somebody comes from one of these: their link does. */
export const LINKED = ['instagram', 'facebook', 'linkedin', 'youtube', 'google', 'web', 'referral', 'event', 'offline', 'email'] as const satisfies Medium[]

const SITES: [site: RegExp, Medium][] = [
  [/(^|\.)(instagram\.com|ig\.me)$/, 'instagram'],
  [/(^|\.)(facebook\.com|fb\.watch)$/, 'facebook'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
]

/** The medium of what is stored about where a contact came from. fb.me serves every Meta ad, so it names none. */
export function mediumOf(from: { medium?: string; source_type?: string; source_url?: string } | null | undefined): Medium | null {
  if (!from) return null
  if (isMedium(from.medium)) return from.medium
  const host = from.source_url && URL.canParse(from.source_url) ? new URL(from.source_url).hostname : ''
  return SITES.find(([site]) => site.test(host))?.[1] ?? (from.source_type === 'post' ? 'social' : 'ad')
}

const WORDS: [word: RegExp, Medium][] = [
  [/insta/, 'instagram'],
  [/facebook/, 'facebook'],
  [/linked/, 'linkedin'],
  [/tube/, 'youtube'],
  [/google/, 'google'],
  [/mail|correo|이메일/, 'email'],
  [/web|site|웹/, 'web'],
  [/referid|referr|recomend|indica[cç]|boca|word of mouth|추천|소개/, 'referral'],
  [/\bferias?\b|\bfeira|\bexpo(?!rt)|\bevent|trade ?show|\bfair|박람회|행사/, 'event'],
  [/tradicional|offline|impres|print|diario|peri[oó]dico|jornal|newspaper|revista|magazine|radio|r[aá]dio|\btv\b|televis|letrero|cartel|afiche|volante|folleto|flyer|billboard|outdoor|인쇄|신문|잡지|라디오|전단/, 'offline'],
  [/meta|anuncio|\bads?\b/, 'ad'],
]

/** The medium a cell or a field names, as anybody writes it: «LinkedIn», «Google Ads», «correo». */
export function mediumNamed(value: unknown): Medium | null {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return isMedium(name) ? name : (WORDS.find(([word]) => word.test(name))?.[1] ?? null)
}

const NAMES = 'instagram|insta|facebook|linked ?in|you ?tube|google|correo|e-?mail|(?:sitio|p[aá]gina) web|website|site'
const SAID = [
  // «los vi en YouTube», «I found you on Google», «recibí su correo»
  new RegExp(`(?:\\b(?:vi|vim|vimos|vieron|vengo|venimos|venho|vindo|saw|found|came|from|via|got)\\b|encontr|lleg[uó]|cheg|conoc|conhec|recib|receb|receiv)[^.!?\\n]{0,40}?\\b(${NAMES})\\b`, 'i'),
  // «YouTube에서 보고»
  /(instagram|facebook|linkedin|youtube|google|웹사이트|이메일)\s?(?:에서|을|를)/i,
]
/** Who says it without naming a medium: only what already happened («me recomendaron», never «¿qué me recomiendas?»). */
const TOLD: [way: RegExp, Medium][] = [
  [/(?:^|\P{L})(?:recomendaron|recomend[oó]|recomendou|recomendaram|indicaram|indicou|(?:recomendad|referid|indicad)[oa]s? por|(?:was|were|been) (?:recommended|referred)|recommended you)(?!\p{L})|추천받|소개받/iu, 'referral'],
  // «los conocí en la feria», «los vi en Expomin»
  [/(?:conoc|conhec|encontr|(?:^|\P{L})(?:vi|vim|vimos|met|saw|found)(?!\p{L}))[^.!?\n]{0,30}?(?:^|\P{L})(?:ferias?|feiras?|expo(?!rt|n[ie])\p{L}*|eventos?|trade show|fair)(?!\p{L})|(?:박람회|행사)에서/iu, 'event'],
  // «vi su aviso impreso», «los escuché en la radio»
  [/(?:^|\P{L})(?:impress?[oa]|printed ad|(?:vi|vimos|escuch\p{L}+|encontr\p{L}+|saw|heard|ouvi)(?!\p{L})[^.!?\n]{0,30}? (?:en|em|na|no|in|on) (?:la |el |un |una |the |a )?(?:diario|peri[oó]dico|jornal|newspaper|revista|magazine|radio|r[aá]dio|tele|tv|televisi[oó]n|televisão|letrero|afiche|cartel|billboard|outdoor))(?!\p{L})|인쇄 광고/iu, 'offline'],
]

/** The medium a first message names, as the link of each medium writes it or in their own words. */
export function mediumSaid(text: string | null | undefined): Medium | null {
  const said = SAID.map((way) => way.exec(text ?? '')?.[1]).find(Boolean)?.toLowerCase()
  return said ? WORDS.find(([word]) => word.test(said))![1] : (TOLD.find(([way]) => way.test(text ?? ''))?.[1] ?? null)
}

/** A link that opens the chat with that first message already written. */
export const chatLink = (phone: string, hello: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(hello)}`
