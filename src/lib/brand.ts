/**
 * Brand of this deployment.
 *
 * The codebase is wacrm; this fork ships as "WSP Commerce by Bossmaker
 * One". Everything brand-specific a screen needs — the name, the mark,
 * the catalogue overrides — comes from here, so staying in sync with
 * upstream is a matter of keeping this file and the `wsp` theme.
 *
 * `applyBrandToMessages` runs once per catalogue load (see
 * src/i18n/request.ts and src/lib/i18n/translate.ts). The JSON
 * catalogues keep saying "wacrm", which keeps upstream merges clean.
 */

export const BRAND = {
  /** Short name: sidebar, page titles, running text. */
  name: 'WSP Commerce',
  /** Second line under the name on sign-in screens. */
  byline: 'by Bossmaker One',
  /** Official isotype (served from /public). */
  iconSrc: '/brand/wsp-icon.svg',
  /** Product name used in the upstream catalogues. */
  upstreamName: 'wacrm',
} as const;

const DESCRIPTIONS: Record<string, string> = {
  en: 'WSP Commerce — your team’s WhatsApp CRM: shared inbox, contacts, pipelines and broadcasts.',
  es: 'WSP Commerce: el CRM de WhatsApp de tu equipo. Bandeja compartida, contactos, pipelines y difusiones.',
  pt: 'WSP Commerce: o CRM de WhatsApp da sua equipe. Caixa de entrada compartilhada, contatos, pipelines e transmissões.',
  ko: 'WSP Commerce — 팀을 위한 WhatsApp CRM: 공유 받은편지함, 연락처, 파이프라인, 브로드캐스트.',
};

// "wacrm" as a product name in running text — not inside an identifier,
// header, URL or key prefix (wacrm_live_…, X-Wacrm-…, /wacrm, wacrm.theme).
const UPSTREAM_NAME = /(?<![\w./@-])wacrm(?![\w/@-]|\.\w)/g;

type Catalogue = Record<string, unknown>;

function rebrand(node: unknown): unknown {
  if (typeof node === 'string') return node.replace(UPSTREAM_NAME, BRAND.name);
  if (Array.isArray(node)) return node.map(rebrand);
  if (node && typeof node === 'object') {
    const out: Catalogue = {};
    for (const [key, value] of Object.entries(node)) out[key] = rebrand(value);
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
  locale: string
): T {
  const branded = rebrand(messages) as Catalogue;

  const sidebar = branded.Sidebar;
  if (sidebar && typeof sidebar === 'object') {
    branded.Sidebar = { ...(sidebar as Catalogue), title: BRAND.name };
  }
  const metadata = branded.Metadata;
  if (metadata && typeof metadata === 'object') {
    branded.Metadata = {
      ...(metadata as Catalogue),
      description: DESCRIPTIONS[locale] ?? DESCRIPTIONS.en,
    };
  }
  return branded as T;
}
