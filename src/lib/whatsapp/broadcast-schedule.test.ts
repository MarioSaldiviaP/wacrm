import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createMemoryDb, type MemoryTables } from '@/lib/automations/memory-db.test-helper';
import { BroadcastError, type BroadcastPlan } from './broadcast-core';
import {
  cancelScheduledBroadcast,
  EXCLUDED_AT_SEND_REASON,
  SCHEDULED_PER_TICK,
  startDueScheduledBroadcasts,
} from './broadcast-schedule';
import {
  defaultScheduleTime,
  isValidScheduleTime,
  toLocalInputValue,
} from '@/lib/broadcast-schedule-time';

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v }));

const NOW = new Date('2026-12-15T13:00:00.000Z'); // 10:00 Santiago

function tables(extra: Partial<MemoryTables> = {}): MemoryTables {
  return {
    broadcasts: [
      {
        id: 'bc-due',
        account_id: 'acct-1',
        status: 'scheduled',
        scheduled_at: '2026-12-15T13:00:00.000Z',
        audience_filter: { type: 'tags', excludeTagIds: ['tag-nocontact'] },
      },
      {
        id: 'bc-later',
        account_id: 'acct-1',
        status: 'scheduled',
        scheduled_at: '2026-12-15T15:00:00.000Z',
        audience_filter: {},
      },
      {
        id: 'bc-sent',
        account_id: 'acct-1',
        status: 'sent',
        scheduled_at: '2026-12-14T13:00:00.000Z',
        audience_filter: {},
      },
    ],
    broadcast_recipients: [
      { id: 'r1', broadcast_id: 'bc-due', contact_id: 'c1', status: 'pending' },
      { id: 'r2', broadcast_id: 'bc-due', contact_id: 'c2', status: 'pending' },
      { id: 'r3', broadcast_id: 'bc-due', contact_id: 'c3', status: 'pending' },
      { id: 'r9', broadcast_id: 'bc-later', contact_id: 'c1', status: 'pending' },
    ],
    tags: [
      { id: 'tag-demo', account_id: 'acct-1', name: 'Demo de prueba' },
      { id: 'tag-nocontact', account_id: 'acct-1', name: 'No contactar' },
      { id: 'tag-other-acct-demo', account_id: 'acct-2', name: 'Demo de prueba' },
    ],
    contact_tags: [],
    ...extra,
  };
}

function plan(broadcastId: string): BroadcastPlan {
  return {
    broadcastId,
    accountId: 'acct-1',
    templateName: 'reactivacion_demo_video',
    templateLanguage: 'es',
    phoneNumberId: 'pn',
    accessToken: 'tok',
    templateRow: null,
    planned: [],
    rejected: 0,
  };
}

function deps(overrides: Partial<Record<'claim' | 'release' | 'plan' | 'finalize', unknown>> = {}) {
  return {
    claim: vi.fn(async () => true),
    release: vi.fn(async () => {}),
    plan: vi.fn(async (_db: unknown, _a: string, id: string) => ({
      plan: plan(id),
      remaining: 0,
      unsendable: 0,
    })),
    finalize: vi.fn(async () => {}),
    ...overrides,
  } as never;
}

const asDb = (t: MemoryTables) => createMemoryDb(t) as unknown as SupabaseClient;

describe('startDueScheduledBroadcasts', () => {
  it('starts only what is due, flips it to sending and plans its pending rows', async () => {
    const t = tables();
    const d = deps() as { plan: ReturnType<typeof vi.fn>; claim: ReturnType<typeof vi.fn> };
    const res = await startDueScheduledBroadcasts(asDb(t), NOW, d as never);

    expect(res.started.map((s) => s.broadcastId)).toEqual(['bc-due']);
    expect(res.failed).toEqual([]);
    expect(t.broadcasts.find((b) => b.id === 'bc-due')!.status).toBe('sending');
    expect(t.broadcasts.find((b) => b.id === 'bc-later')!.status).toBe('scheduled');
    expect(d.claim).toHaveBeenCalledWith(expect.anything(), 'acct-1', 'bc-due', NOW);
    expect(d.plan).toHaveBeenCalledWith(expect.anything(), 'acct-1', 'bc-due', 'pending');
  });

  it('never starts the same broadcast twice (second tick finds nothing)', async () => {
    const t = tables();
    const first = await startDueScheduledBroadcasts(asDb(t), NOW, deps());
    const second = await startDueScheduledBroadcasts(asDb(t), NOW, deps());
    expect(first.started).toHaveLength(1);
    expect(second.started).toHaveLength(0);
  });

  it('skips recipients tagged after scheduling: own exclusions and demo chats', async () => {
    const t = tables({
      contact_tags: [
        { contact_id: 'c1', tag_id: 'tag-nocontact' },
        { contact_id: 'c2', tag_id: 'tag-demo' },
        // A demo tag of ANOTHER account must not count here.
        { contact_id: 'c3', tag_id: 'tag-other-acct-demo' },
      ],
    });
    const res = await startDueScheduledBroadcasts(asDb(t), NOW, deps());
    expect(res.excluded).toBe(2);
    const byId = Object.fromEntries(t.broadcast_recipients.map((r) => [r.id, r]));
    expect(byId.r1.status).toBe('failed');
    expect(byId.r1.error_message).toBe(EXCLUDED_AT_SEND_REASON);
    expect(byId.r2.status).toBe('failed');
    expect(byId.r3.status).toBe('pending');
    // Another broadcast's row for the same contact is untouched.
    expect(byId.r9.status).toBe('pending');
  });

  it('leaves it alone when another pass holds the delivery lock', async () => {
    const t = tables();
    const d = deps({ claim: vi.fn(async () => false) }) as { plan: ReturnType<typeof vi.fn> };
    const res = await startDueScheduledBroadcasts(asDb(t), NOW, d as never);
    expect(res.started).toHaveLength(0);
    expect(d.plan).not.toHaveBeenCalled();
  });

  it('marks it failed and releases the lock when planning fails', async () => {
    const t = tables();
    const d = deps({
      plan: vi.fn(async () => {
        throw new BroadcastError('whatsapp_not_configured', 'WhatsApp not configured', 400);
      }),
    }) as { release: ReturnType<typeof vi.fn> };
    const res = await startDueScheduledBroadcasts(asDb(t), NOW, d as never);
    expect(res.started).toHaveLength(0);
    expect(res.failed).toEqual([{ broadcastId: 'bc-due', reason: 'WhatsApp not configured' }]);
    expect(t.broadcasts.find((b) => b.id === 'bc-due')!.status).toBe('failed');
    expect(d.release).toHaveBeenCalledWith(expect.anything(), 'bc-due');
  });

  it('settles from the rows (not "failed") when everyone was excluded', async () => {
    const t = tables();
    const d = deps({
      plan: vi.fn(async () => {
        throw new BroadcastError('nothing_to_resume', 'nothing left', 400);
      }),
    }) as { finalize: ReturnType<typeof vi.fn> };
    await startDueScheduledBroadcasts(asDb(t), NOW, d as never);
    expect(d.finalize).toHaveBeenCalledWith(expect.anything(), 'bc-due');
    expect(t.broadcasts.find((b) => b.id === 'bc-due')!.status).toBe('sending');
  });

  it('caps the campaigns started per tick', async () => {
    const many: MemoryTables['broadcasts'] = Array.from({ length: SCHEDULED_PER_TICK + 2 }, (_, i) => ({
      id: `bc-${i}`,
      account_id: 'acct-1',
      status: 'scheduled',
      scheduled_at: `2026-12-15T12:0${i}:00.000Z`,
      audience_filter: {},
    }));
    const res = await startDueScheduledBroadcasts(
      asDb(tables({ broadcasts: many, broadcast_recipients: [] })),
      NOW,
      deps(),
    );
    expect(res.started).toHaveLength(SCHEDULED_PER_TICK);
  });

  it('never throws when the lookup fails', async () => {
    const db = createMemoryDb(tables(), { failing: new Set(['broadcasts']) }) as unknown as SupabaseClient;
    await expect(startDueScheduledBroadcasts(db, NOW, deps())).resolves.toEqual({
      started: [],
      failed: [],
      excluded: 0,
    });
  });
});

describe('cancelScheduledBroadcast', () => {
  it('turns it back into a draft and removes its recipient rows', async () => {
    const t = tables();
    expect(await cancelScheduledBroadcast(asDb(t), 'acct-1', 'bc-due')).toBe(true);
    const bc = t.broadcasts.find((b) => b.id === 'bc-due')!;
    expect(bc.status).toBe('draft');
    expect(bc.scheduled_at).toBeNull();
    expect(t.broadcast_recipients.filter((r) => r.broadcast_id === 'bc-due')).toHaveLength(0);
    expect(t.broadcast_recipients.filter((r) => r.broadcast_id === 'bc-later')).toHaveLength(1);
  });

  it('refuses once it is no longer scheduled, or on another account', async () => {
    const t = tables();
    expect(await cancelScheduledBroadcast(asDb(t), 'acct-1', 'bc-sent')).toBe(false);
    expect(await cancelScheduledBroadcast(asDb(t), 'acct-2', 'bc-due')).toBe(false);
    expect(t.broadcast_recipients.filter((r) => r.broadcast_id === 'bc-due')).toHaveLength(3);
  });

  it('loses the race cleanly against a tick that started it', async () => {
    const t = tables();
    await startDueScheduledBroadcasts(asDb(t), NOW, deps());
    expect(await cancelScheduledBroadcast(asDb(t), 'acct-1', 'bc-due')).toBe(false);
  });
});

describe('schedule time rules', () => {
  const now = new Date('2026-12-15T05:40:00.000Z');
  it('accepts 2+ minutes ahead, refuses sooner, past or junk', () => {
    expect(isValidScheduleTime('2026-12-15T13:00:00.000Z', now)).toBe(true);
    expect(isValidScheduleTime(new Date(now.getTime() + 2 * 60 * 1000), now)).toBe(true);
    expect(isValidScheduleTime(new Date(now.getTime() + 60 * 1000), now)).toBe(false);
    expect(isValidScheduleTime('2026-12-14T13:00:00.000Z', now)).toBe(false);
    expect(isValidScheduleTime('not a date', now)).toBe(false);
    expect(isValidScheduleTime('', now)).toBe(false);
  });

  it('suggests a whole hour at least one hour away', () => {
    const d = defaultScheduleTime(new Date(2026, 11, 15, 2, 40));
    expect(d.getMinutes()).toBe(0);
    expect(d.getTime() - new Date(2026, 11, 15, 2, 40).getTime()).toBeGreaterThanOrEqual(60 * 60 * 1000);
  });

  it('formats for datetime-local in local time', () => {
    expect(toLocalInputValue(new Date(2026, 11, 15, 10, 5))).toBe('2026-12-15T10:05');
  });
});
