/**
 * Brands of this deployment.
 *
 * The codebase is wacrm; this fork ships under two names that share
 * one app and one database:
 *
 *   • WSP Commerce  — the campaign brand (white, mint, green).
 *   • Bossmaker WSP — the same CRM as a module of Bossmaker One, in
 *     that app's own look ("Cabina": graphite night, one lime accent,
 *     Outfit + JetBrains Mono).
 *
 * Which one a visitor sees is a per-browser choice, kept in a cookie so
 * the server renders the right name, title, icon and catalogue from the
 * first byte (see ./brand-request.ts and src/hooks/use-brand.tsx). The
 * switch lives in the account switcher and in Settings → Appearance.
 *
 * Everything brand-specific a screen needs — the name, the mark, the
 * catalogue overrides — comes from here, so staying in sync with
 * upstream is a matter of keeping this file and the brand CSS blocks.
 *
 * `applyBrandToMessages` runs once per catalogue load (see
 * src/i18n/request.ts and src/lib/i18n/translate.ts). The JSON
 * catalogues keep saying "wacrm", which keeps upstream merges clean.
 */

export const BRAND_IDS = ['wsp-commerce', 'bossmaker-wsp'] as const;
export type BrandId = (typeof BRAND_IDS)[number];

export function isBrandId(value: unknown): value is BrandId {
  return (
    typeof value === 'string' &&
    (BRAND_IDS as ReadonlyArray<string>).includes(value)
  );
}

export interface BrandDef {
  id: BrandId;
  /** Short name: sidebar, page titles, running text. */
  name: string;
  /** The name in two tones — `lead` at full ink, `tail` receding. */
  wordmark: { lead: string; tail: string };
  /** Second line under the name on sign-in screens. */
  byline: string;
  /** Default document title. */
  title: string;
  /** Isotype for the browser tab and sign-in screens (served from /public). */
  iconSrc: string;
  /** Isotype next to the name inside the app. */
  markSrc: string;
  /** Width ÷ height of both marks. */
  markRatio: number;
  appleIconSrc: string;
  /** Browser chrome colour (mobile address bar). */
  themeColor: string;
  /**
   * How mark and name sit together on sign-in screens. Bossmaker's
   * brand rules allow the horizontal lockup only — never stacked.
   */
  lockup: 'stacked' | 'inline';
  /**
   * A brand that is one look, not a palette: it pins the mode and
   * ignores the accent picker. `null` leaves both to the user.
   */
  forcedMode: 'dark' | 'light' | null;
  /** Sidebar rows carry a second line saying what each page is for. */
  navLines: boolean;
  /** The dashboard opens with the "N things are waiting" headline. */
  hero: boolean;
  descriptions: Record<string, string>;
}

export const BRANDS: Record<BrandId, BrandDef> = {
  'wsp-commerce': {
    id: 'wsp-commerce',
    name: 'WSP Commerce',
    wordmark: { lead: 'WSP Commerce', tail: '' },
    byline: 'by Bossmaker One',
    title: 'WSP Commerce by Bossmaker One',
    iconSrc: '/brand/wsp-icon.svg',
    markSrc: '/brand/wsp-icon.svg',
    markRatio: 1,
    appleIconSrc: '/brand/apple-touch-icon.png',
    themeColor: '#ffffff',
    lockup: 'stacked',
    forcedMode: null,
    navLines: false,
    hero: false,
    descriptions: {
      en: 'WSP Commerce — your team’s WhatsApp CRM: shared inbox, contacts, pipelines and broadcasts.',
      es: 'WSP Commerce: el CRM de WhatsApp de tu equipo. Bandeja compartida, contactos, pipelines y difusiones.',
      pt: 'WSP Commerce: o CRM de WhatsApp da sua equipe. Caixa de entrada compartilhada, contatos, pipelines e transmissões.',
      ko: 'WSP Commerce — 팀을 위한 WhatsApp CRM: 공유 받은편지함, 연락처, 파이프라인, 브로드캐스트.',
    },
  },
  'bossmaker-wsp': {
    id: 'bossmaker-wsp',
    name: 'Bossmaker WSP',
    wordmark: { lead: 'Bossmaker', tail: 'WSP' },
    byline: 'Bossmaker One',
    title: 'Bossmaker WSP · Bossmaker One',
    // The isotype is two strokes, always in line, never on a solid
    // plate: aurora for the tab and sign-in, plain ink inside the app.
    iconSrc: '/brand/bossmaker-isotipo.svg',
    markSrc: '/brand/bossmaker-isotipo-linea.svg',
    markRatio: 200 / 230,
    appleIconSrc: '/brand/bossmaker-apple-touch-icon.png',
    themeColor: '#0b0c0e',
    lockup: 'inline',
    forcedMode: 'dark',
    navLines: true,
    hero: true,
    descriptions: {
      en: 'Bossmaker WSP — your WhatsApp CRM with a sales agent that answers around the clock. Part of Bossmaker One.',
      es: 'Bossmaker WSP: tu CRM de WhatsApp con un agente vendedor que atiende las 24 horas. Parte de Bossmaker One.',
      pt: 'Bossmaker WSP: seu CRM de WhatsApp com um agente de vendas que atende 24 horas. Parte do Bossmaker One.',
      ko: 'Bossmaker WSP — 24시간 응대하는 영업 에이전트를 갖춘 WhatsApp CRM. Bossmaker One의 일부입니다.',
    },
  },
};

/**
 * The brand a visitor gets before they have chosen one. A deployment
 * sold under the other name sets NEXT_PUBLIC_APP_BRAND.
 */
export const DEFAULT_BRAND_ID: BrandId = isBrandId(process.env.NEXT_PUBLIC_APP_BRAND)
  ? process.env.NEXT_PUBLIC_APP_BRAND
  : 'wsp-commerce';

/** Cookie the server reads; localStorage mirrors it under the same name. */
export const BRAND_COOKIE = 'wacrm.brand';
/** localStorage: `{ [accountId]: BrandId }` — the brand last picked in each business. */
export const BRAND_BY_ACCOUNT_KEY = 'wacrm.brand.accounts';

export function brandOf(id: unknown): BrandDef {
  return BRANDS[isBrandId(id) ? id : DEFAULT_BRAND_ID];
}

/**
 * The deployment's default brand. Code with no request in hand (API
 * messages, module-level constants) uses this one.
 */
export const BRAND = {
  ...BRANDS[DEFAULT_BRAND_ID],
  /** Product name used in the upstream catalogues. */
  upstreamName: 'wacrm',
} as const;

// "wacrm" as a product name in running text — not inside an identifier,
// header, URL or key prefix (wacrm_live_…, X-Wacrm-…, /wacrm, wacrm.theme).
const UPSTREAM_NAME = /(?<![\w./@-])wacrm(?![\w/@-]|\.\w)/g;

type Catalogue = Record<string, unknown>;

function rebrand(node: unknown, name: string): unknown {
  if (typeof node === 'string') return node.replace(UPSTREAM_NAME, name);
  if (Array.isArray(node)) return node.map((item) => rebrand(item, name));
  if (node && typeof node === 'object') {
    const out: Catalogue = {};
    for (const [key, value] of Object.entries(node)) out[key] = rebrand(value, name);
    return out;
  }
  return node;
}

/**
 * Returns a copy of a message catalogue with the product name swapped
 * for the brand and the few brand-specific strings overridden.
 */
export function applyBrandToMessages<T extends Catalogue>(
  messages: T,
  locale: string,
  brandId: BrandId = DEFAULT_BRAND_ID
): T {
  const brand = BRANDS[brandId];
  const branded = rebrand(messages, brand.name) as Catalogue;

  const sidebar = branded.Sidebar;
  if (sidebar && typeof sidebar === 'object') {
    branded.Sidebar = { ...(sidebar as Catalogue), title: brand.name };
  }
  const metadata = branded.Metadata;
  if (metadata && typeof metadata === 'object') {
    branded.Metadata = {
      ...(metadata as Catalogue),
      description: brand.descriptions[locale] ?? brand.descriptions.en,
    };
  }
  return branded as T;
}
