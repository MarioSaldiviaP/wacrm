import { describe, expect, it } from 'vitest';
import { demoEmail, demoSlugFromEmail, demoStatus, isDemoPin, isDemoSlug, newDemoPin, newDemoSlug } from './demo-access';
import { demoDoor, sheetGuest } from './demo-status';

const user = (demo?: object) => ({ app_metadata: demo ? { demo } : {} });
const now = Date.parse('2026-12-22T00:00:00Z');

describe('demo access', () => {
  it('leaves normal users alone', () => {
    expect(demoStatus(null)).toBeNull();
    expect(demoStatus(user())).toBeNull();
  });
  it('is pending until activated, then active, then expired', () => {
    expect(demoStatus(user({ days: 7 }), now)).toBe('pending');
    expect(demoStatus(user({ days: 7, expires_at: '2026-12-23T00:00:00Z' }), now)).toBe('active');
    expect(demoStatus(user({ days: 7, expires_at: '2026-12-22T00:00:00Z' }), now)).toBe('expired');
    expect(demoStatus(user({ days: 7, expires_at: 'garbage' }), now)).toBe('expired');
  });
  it('sends each one back where they came in', () => {
    const slug = newDemoSlug();
    expect(demoDoor(user())).toBeNull();
    expect(demoDoor({ email: demoEmail(slug), ...user({ days: 7 }) })).toBe(`/demo/${slug}`);
    expect(demoDoor({ email: demoEmail(slug), ...user({ sheet: 'los-aromos-abc' }) })).toBe('/r/los-aromos-abc');
  });
  it('knows whoever came from a call sheet, and whose system it is', () => {
    expect(sheetGuest(null)).toBeNull();
    expect(sheetGuest(user({ days: 7 }))).toBeNull();
    expect(sheetGuest(user({ sheet: 'los-aromos-abc', company: 'Los Aromos' }))).toEqual({ door: '/r/los-aromos-abc', company: 'Los Aromos' });
    expect(sheetGuest(user({ sheet: 'los-aromos-abc' }))).toEqual({ door: '/r/los-aromos-abc', company: '' });
  });
  it('round-trips the slug and accepts its own PINs', () => {
    const slug = newDemoSlug();
    expect(isDemoSlug(slug)).toBe(true);
    expect(demoSlugFromEmail(demoEmail(slug))).toBe(slug);
    expect(isDemoPin(newDemoPin())).toBe(true);
    expect(isDemoPin('12a456')).toBe(false);
  });
});
