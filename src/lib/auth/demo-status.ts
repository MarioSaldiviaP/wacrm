// Edge-safe half of demo-access: the middleware imports this one, so it
// must not touch node:crypto.

export interface DemoMeta {
  /** How long the access lasts once activated. */
  days?: number;
  /** Set by the first correct PIN. */
  expires_at?: string;
  /** The call sheet they came in from, when it was one: the PIN is asked there. */
  sheet?: string;
}

type UserLike = { email?: string; app_metadata?: Record<string, unknown> };

/** null = a normal user. */
export function demoStatus(
  user: UserLike | null | undefined,
  now = Date.now(),
): 'pending' | 'active' | 'expired' | null {
  const demo = user?.app_metadata?.demo as DemoMeta | undefined;
  if (!demo) return null;
  if (!demo.expires_at) return 'pending';
  return Date.parse(demo.expires_at) > now ? 'active' : 'expired';
}

export const demoSlugFromEmail = (email: string | undefined) =>
  email?.match(/^demo-([a-f0-9]{32})@demo\.invalid$/)?.[1] ?? null;

/** Where a demo user came in, and where they go back to. null = a normal user. */
export function demoDoor(user: UserLike | null | undefined): string | null {
  const demo = user?.app_metadata?.demo as DemoMeta | undefined;
  if (!demo) return null;
  return demo.sheet ? `/r/${demo.sheet}` : `/demo/${demoSlugFromEmail(user?.email) ?? ''}`;
}
