const PHONE_LIKE_SEARCH = /^[\d\s+\-().]+$/;
const MIN_PHONE_SEARCH_DIGITS = 3;

export function sanitizeContactSearch(raw: string): string {
  return raw.replace(/[^\p{L}\p{M}\p{N} +@.\-_']/gu, '').trim();
}

export function phoneSearchDigits(raw: string): string | null {
  const term = raw.trim();
  if (!PHONE_LIKE_SEARCH.test(term)) return null;
  const digits = term.replace(/\D/g, '');
  return digits.length >= MIN_PHONE_SEARCH_DIGITS ? digits : null;
}

const VOWELS: Record<string, string> = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', n: 'nñ', c: 'cç' };

/** The text as a Postgres pattern (`imatch`) that finds it with or without its accents. */
export function looseText(text: string): string {
  return [...text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase()]
    .map((ch) => (VOWELS[ch] ? `[${VOWELS[ch]}]` : /[\p{L}\p{M}\p{N} ]/u.test(ch) ? ch : /[\\^\]"]/.test(ch) ? '.' : `[${ch}]`))
    .join('');
}

function escapeLikeUnderscore(term: string): string {
  return term.replace(/_/g, '\\_');
}

export function contactSearchPattern(rawSearch: string): string | null {
  const digits = phoneSearchDigits(rawSearch);
  if (digits) return digits;
  const search = sanitizeContactSearch(rawSearch);
  return search ? escapeLikeUnderscore(search) : null;
}

export interface ContactSearchOptions {
  includeEmail?: boolean;
}

export function contactSearchFilter(
  rawSearch: string,
  { includeEmail = false }: ContactSearchOptions = {}
): string | null {
  const search = sanitizeContactSearch(rawSearch);
  if (!search) return null;
  const textPattern = escapeLikeUnderscore(search);
  const conditions = [`name.imatch."${looseText(search)}"`];
  const digits = phoneSearchDigits(rawSearch);
  if (digits) conditions.push(`phone.ilike.*${digits}*`);
  else if (/\d/.test(search)) conditions.push(`phone.ilike.*${textPattern}*`);
  if (includeEmail) conditions.push(`email.ilike.*${textPattern}*`);
  return conditions.join(',');
}
