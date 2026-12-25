import { BRAND_BY_ACCOUNT_KEY, BRAND_COOKIE, isBrandId, type BrandId } from './brand';

// ============================================================
// Where the browser keeps the brand choice.
//
//   • a cookie — the one the server reads to render the right brand;
//   • a small map in localStorage, business → brand, so that going
//     back to a business brings back the brand it was last used with
//     (the campaign account as WSP Commerce, your own as Bossmaker WSP).
//
// Both are per browser. Nothing here is security: the brand changes
// names and colours, never what anyone may see or do.
// ============================================================

const ONE_YEAR = 60 * 60 * 24 * 365;

/** The `document.cookie` assignment that stores a brand choice. */
export function brandCookieString(id: BrandId, secure: boolean): string {
  return `${BRAND_COOKIE}=${id}; path=/; max-age=${ONE_YEAR}; samesite=lax${secure ? '; secure' : ''}`;
}

export function writeBrandCookie(id: BrandId): void {
  if (typeof document === 'undefined') return;
  document.cookie = brandCookieString(id, window.location.protocol === 'https:');
}

/** The brand this browser is on, when it was ever told one. */
export function readBrandCookie(): BrandId | null {
  const value = document.cookie.split('; ').find((c) => c.startsWith(`${BRAND_COOKIE}=`))?.slice(BRAND_COOKIE.length + 1);
  return isBrandId(value) ? value : null;
}

function readMap(): Record<string, BrandId> {
  try {
    const raw = JSON.parse(localStorage.getItem(BRAND_BY_ACCOUNT_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, BrandId> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (isBrandId(value)) out[key] = value;
    }
    return out;
  } catch {
    // Private browsing, blocked storage, or a value someone edited by
    // hand: no memory, which only means the brand stays as it is.
    return {};
  }
}

/** The brand last picked while working in this business, if any. */
export function readAccountBrand(accountId: string | null | undefined): BrandId | null {
  if (!accountId) return null;
  return readMap()[accountId] ?? null;
}

export function rememberAccountBrand(accountId: string | null | undefined, id: BrandId): void {
  if (!accountId) return;
  try {
    const map = readMap();
    map[accountId] = id;
    // A browser that has seen hundreds of businesses does not need to
    // remember them all.
    const entries = Object.entries(map).slice(-50);
    localStorage.setItem(BRAND_BY_ACCOUNT_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Same as above: the cookie still carries the current choice.
  }
}
