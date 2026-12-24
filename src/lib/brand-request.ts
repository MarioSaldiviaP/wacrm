import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { supabaseAdmin } from './automations/admin-client';
import { BRAND_COOKIE, DEFAULT_BRAND_ID, isBrandId, SHEET_HEADER, type BrandId } from './brand';

/**
 * The brand this request is for: the one of the sheet being opened, the
 * visitor's choice (cookie), or the deployment's default.
 *
 * Server-only. Reading the cookie makes the page render per request,
 * which is the point: the name, the title, the tab icon and every
 * sentence that mentions the product come out right in the HTML,
 * instead of flashing the other brand until the browser catches up.
 * No try/catch here on purpose — during the build Next uses the error
 * `cookies()` throws to learn that the route is dynamic.
 */
export const getRequestBrandId = cache(async (): Promise<BrandId> => {
  const value = (await cookies()).get(BRAND_COOKIE)?.value;
  const sheet = (await headers()).get(SHEET_HEADER);
  if (sheet) {
    const { data } = await supabaseAdmin().from('call_sheets').select('brand:content->>brand').eq('slug', sheet).eq('live', true).maybeSingle();
    if (isBrandId(data?.brand)) return data.brand;
  }
  return isBrandId(value) ? value : DEFAULT_BRAND_ID;
});
