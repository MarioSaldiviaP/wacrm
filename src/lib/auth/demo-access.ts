// ============================================================
// Demo access — a ready-made user for someone who should only look
// around a demo account. They open /demo/<slug> and type a PIN; the
// first correct PIN starts the clock, and the access ends on its own.
//
// The clock lives in the auth user's `app_metadata`, which only the
// service role can write, so the visitor cannot extend it.
//
// ponytail: expiry is enforced by the middleware and the PIN route, not
// by RLS. A demo user's raw Supabase token still reads the demo account
// until the token dies. Acceptable because access is refused to accounts
// with a WhatsApp number; add an RLS check if demos ever hold real data.
// ============================================================

import { randomBytes, randomInt } from 'node:crypto';

export { demoSlugFromEmail, demoStatus, type DemoMeta } from './demo-status';

export const DEMO_DAY_OPTIONS = [1, 7, 30] as const;

const SLUG_PATTERN = /^[a-f0-9]{32}$/;
const PIN_PATTERN = /^\d{6}$/;

export const isDemoSlug = (v: unknown): v is string =>
  typeof v === 'string' && SLUG_PATTERN.test(v);
export const isDemoPin = (v: unknown): v is string =>
  typeof v === 'string' && PIN_PATTERN.test(v);

export const newDemoSlug = () => randomBytes(16).toString('hex');
export const newDemoPin = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

// `.invalid` is reserved: no mail can ever reach it.
export const demoEmail = (slug: string) => `demo-${slug}@demo.invalid`;
