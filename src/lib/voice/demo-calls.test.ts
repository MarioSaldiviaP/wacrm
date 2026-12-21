import { describe, expect, it } from 'vitest';
import { demoCalls } from './demo-calls';
import { callStats } from './stats';

describe('demoCalls', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const calls = demoCalls(now);

  it('covers every kind of call the page shows', () => {
    expect(new Set(calls.map((c) => c.id)).size).toBe(calls.length);
    expect(calls.some((c) => c.status === 'started')).toBe(true);
    expect(calls.some((c) => c.failure_reason === 'busy')).toBe(true);
    expect(calls.some((c) => c.direction === 'inbound')).toBe(true);
    for (const outcome of ['meeting', 'proposal', 'won', 'lost']) {
      expect(calls.some((c) => c.outcome === outcome)).toBe(true);
    }
    const s = callStats(calls);
    expect(s.followUps).toBeGreaterThan(0);
    expect(s.answered).toBeLessThan(s.ended);
  });

  it('opens with the ideal call, complete', () => {
    const ideal = calls.find((c) => c.id === 'demo-1')!;
    expect(ideal.interest).toBe('high');
    expect(ideal.outcome).toBe('meeting');
    expect(ideal.accepts_whatsapp).toBe(true);
    expect(
      ideal.pain && ideal.questions && ideal.agreement && ideal.next_step
    ).toBeTruthy();
    expect(ideal.transcript.length).toBeGreaterThan(8);
  });

  it('lists the newest first', () => {
    const at = calls.map((c) => c.started_at);
    expect(at).toEqual([...at].sort().reverse());
  });

  it('keeps each call consistent', () => {
    for (const c of calls) {
      if (c.status === 'failed') {
        expect(c.answered).toBe(false);
        expect(c.transcript).toEqual([]);
      }
      const ats = c.transcript.map((t) => t.at);
      expect(ats).toEqual([...ats].sort((a, b) => a - b));
      expect(ats.every((at) => at <= (c.duration_secs ?? 0))).toBe(true);
      expect(Date.parse(c.started_at)).toBeLessThanOrEqual(now);
      expect(c.phone).toContain('••••');
    }
  });
});
