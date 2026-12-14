import { cookies } from 'next/headers';
import { BRAND_COOKIE, DEFAULT_BRAND_ID, isBrandId, type BrandId } from './brand';

/**
 * The brand this request is for: the visitor's choice (cookie), or the
 * deployment's default.
 *
 * Server-only. Reading the cookie makes the page render per request,
 * which is the point: the name, the title, the tab icon and every
 * sentence that mentions the product come out right in the HTML,
 * instead of flashing the other brand until the browser catches up.
 * No try/catch here on purpose — during the build Next uses the error
 * `cookies()` throws to learn that the route is dynamic.
 */
export async function getRequestBrandId(): Promise<BrandId> {
  const value = (await cookies()).get(BRAND_COOKIE)?.value;
  return isBrandId(value) ? value : DEFAULT_BRAND_ID;
}
