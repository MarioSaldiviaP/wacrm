import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  countAudience,
  fetchReachable,
  resolveAudienceContacts,
  type AudienceConfig,
} from './broadcast-audience';
import type { Contact } from '@/types';

const MAX_ROWS = 1000;
const MAX_IN_CLAUSE_CHARS = 8000;

type Row = Record<string, unknown>;

interface Request {
  table: string;
  inValues: number;
  head: boolean;
}

function cappedPostgrest(tables: Record<string, Row[]>) {
  const requests: Request[] = [];

  const db = {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let orderBy: string | null = null;
      let window: [number, number] | null = null;
      let head = false;
      let count = false;
      let inChars = 0;
      let inValues = 0;

      const builder = {
        select(_cols: string, opts?: { count?: string; head?: boolean }) {
          head = Boolean(opts?.head);
          count = opts?.count === 'exact';
          return builder;
        },
        eq(col: string, value: unknown) {
          filters.push((row) => row[col] === value);
          return builder;
        },
        neq(col: string, value: unknown) {
          filters.push((row) => row[col] !== value);
          return builder;
        },
        like(col: string, pattern: string) {
          const prefix = pattern.replace(/%$/, '');
          filters.push((row) => String(row[col] ?? '').startsWith(prefix));
          return builder;
        },
        ilike(col: string, pattern: string) {
          const needle = pattern.replace(/%/g, '').toLowerCase();
          filters.push((row) =>
            String(row[col] ?? '').toLowerCase().includes(needle),
          );
          return builder;
        },
        in(col: string, values: readonly unknown[]) {
          inValues += values.length;
          inChars += values.reduce<number>(
            (sum, v) => sum + encodeURIComponent(String(v)).length + 1,
            0,
          );
          const allowed = new Set(values);
          filters.push((row) => allowed.has(row[col]));
          return builder;
        },
        order(col: string) {
          orderBy = col;
          return builder;
        },
        range(from: number, to: number) {
          window = [from, to];
          return builder;
        },
        limit: () => builder,
        then<R>(resolve: (result: unknown) => R) {
          requests.push({ table, inValues, head });
          if (inChars > MAX_IN_CLAUSE_CHARS) {
            return Promise.resolve(
              resolve({ data: null, count: null, error: { message: 'URI Too Long' } }),
            );
          }
          let rows = (tables[table] ?? []).filter((row) =>
            filters.every((f) => f(row)),
          );
          const total = rows.length;
          if (head) {
            return Promise.resolve(
              resolve({ data: null, count: count ? total : null, error: null }),
            );
          }
          if (orderBy) {
            const key = orderBy;
            rows = [...rows].sort((a, b) =>
              String(a[key]).localeCompare(String(b[key])),
            );
          }
          const [from, to] = window ?? [0, Number.MAX_SAFE_INTEGER];
          const page = rows.slice(from, Math.min(to + 1, from + MAX_ROWS));
          return Promise.resolve(
            resolve({ data: page, count: count ? total : null, error: null }),
          );
        },
      };
      return builder;
    },
    // What a function returns is read like a table.
    rpc: (name: string) => db.from(name),
  } as unknown as SupabaseClient;

  return { db, requests };
}

function uuid(prefix: string, i: number) {
  return `${prefix}${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
}

function contacts(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: uuid('c', i),
    phone: `+1555${String(i).padStart(7, '0')}`,
  }));
}

function tagRows(contactRows: Row[], tagId: string, prefix: string): Row[] {
  return contactRows.map((c, i) => ({
    id: uuid(prefix, i),
    contact_id: c.id,
    tag_id: tagId,
  }));
}

const noCsv = async (): Promise<Contact[]> => [];

function contactsWithPhones(phones: string[], offset = 0): Row[] {
  return phones.map((phone, i) => ({
    id: uuid('p', offset + i),
    phone,
    phone_normalized: phone.replace(/\D/g, ''),
  }));
}

function mixedCountryContacts(perCountry: number): Row[] {
  const make = (prefix: string) =>
    Array.from({ length: perCountry }, (_, i) =>
      `+${prefix}${String(i).padStart(9, '0')}`,
    );
  return contactsWithPhones([
    ...make('91'),
    ...make('44'),
    ...make('1'),
    ...make('49'),
    '',
  ]);
}

describe('country audience filter', () => {
  const all = mixedCountryContacts(700);
  const inIndia = all.filter((c) => String(c.phone).startsWith('+91'));
  const inUk = all.filter((c) => String(c.phone).startsWith('+44'));

  it('agrees between estimate and send for "all"', async () => {
    const { db } = cappedPostgrest({ contacts: all });
    const audience: AudienceConfig = { type: 'all', countryCode: '91' };
    const resolved = await resolveAudienceContacts(db, audience, noCsv);
    expect(resolved).toHaveLength(700);
    expect(resolved.every((c) => c.phone.startsWith('+91'))).toBe(true);
    expect(await countAudience(db, audience)).toBe(resolved.length);
  });

  it('does not match +4x numbers for +44', async () => {
    const { db } = cappedPostgrest({ contacts: all });
    const audience: AudienceConfig = { type: 'all', countryCode: '44' };
    const resolved = await resolveAudienceContacts(db, audience, noCsv);
    expect(new Set(resolved.map((c) => c.id))).toEqual(
      new Set(inUk.map((c) => c.id)),
    );
    expect(await countAudience(db, audience)).toBe(700);
  });

  it('intersects a tag audience and its excludes with the country', async () => {
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: [
        ...tagRows(all, 'tag-all', 't'),
        ...tagRows(inIndia.slice(0, 250), 'tag-optout', 'x'),
      ],
    });
    const audience: AudienceConfig = {
      type: 'tags',
      tagIds: ['tag-all'],
      excludeTagIds: ['tag-optout'],
      countryCode: '91',
    };
    const resolved = await resolveAudienceContacts(db, audience, noCsv);
    expect(resolved).toHaveLength(450);
    expect(resolved.every((c) => c.phone.startsWith('+91'))).toBe(true);
    expect(await countAudience(db, audience)).toBe(450);
  });

  it('applies excludes to "all" within the country', async () => {
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: [
        ...tagRows(inIndia.slice(0, 100), 'tag-optout', 'x'),
        ...tagRows(inUk, 'tag-optout-uk', 'y'),
      ],
    });
    const audience: AudienceConfig = {
      type: 'all',
      countryCode: '91',
      excludeTagIds: ['tag-optout', 'tag-optout-uk'],
    };
    const resolved = await resolveAudienceContacts(db, audience, noCsv);
    expect(resolved).toHaveLength(600);
    expect(await countAudience(db, audience)).toBe(600);
  });

  it('filters CSV rows before resolving them', async () => {
    const { db } = cappedPostgrest({});
    const audience: AudienceConfig = {
      type: 'csv',
      csvContacts: [
        { phone: '919876543210' },
        { phone: '447946095800' },
        { phone: '14155551212' },
      ],
      countryCode: '1',
    };
    const seen: string[] = [];
    const resolved = await resolveAudienceContacts(db, audience, async (rows) => {
      seen.push(...rows.map((r) => r.phone));
      return contactsWithPhones(rows.map((r) => r.phone)) as unknown as Contact[];
    });
    expect(seen).toEqual(['14155551212']);
    expect(resolved).toHaveLength(1);
    expect(await countAudience(db, audience)).toBe(1);
  });

  it('resolves nobody for an unknown calling code instead of everyone', async () => {
    const { db, requests } = cappedPostgrest({ contacts: all });
    const audience: AudienceConfig = { type: 'all', countryCode: '4' };
    expect(await resolveAudienceContacts(db, audience, noCsv)).toEqual([]);
    expect(await countAudience(db, audience)).toBe(0);
    expect(requests).toHaveLength(0);
  });
});

describe('resolveAudienceContacts', () => {
  it('returns every contact for "all" beyond the 1000-row cap', async () => {
    const { db } = cappedPostgrest({ contacts: contacts(2812) });
    const result = await resolveAudienceContacts(db, { type: 'all' }, noCsv);
    expect(result).toHaveLength(2812);
    expect(new Set(result.map((c) => c.id)).size).toBe(2812);
  });

  it('resolves a tag audience with more than 1000 tag rows', async () => {
    const all = contacts(3000);
    const tagged = all.slice(0, 2812);
    const { db, requests } = cappedPostgrest({
      contacts: all,
      contact_tags: tagRows(tagged, 'tag-big', 't'),
    });

    const result = await resolveAudienceContacts(
      db,
      { type: 'tags', tagIds: ['tag-big'] },
      noCsv,
    );

    expect(result).toHaveLength(2812);
    expect(new Set(result.map((c) => c.id))).toEqual(
      new Set(tagged.map((c) => c.id)),
    );
    for (const r of requests) expect(r.inValues).toBeLessThanOrEqual(100);
  });

  it('resolves a few hundred tagged contacts without an oversized IN clause', async () => {
    const all = contacts(780);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: tagRows(all, 'tag-780', 't'),
    });

    const result = await resolveAudienceContacts(
      db,
      { type: 'tags', tagIds: ['tag-780'] },
      noCsv,
    );

    expect(result).toHaveLength(780);
  });

  it('de-duplicates contacts carrying several selected tags', async () => {
    const all = contacts(1500);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: [
        ...tagRows(all, 'tag-a', 'a'),
        ...tagRows(all.slice(0, 900), 'tag-b', 'b'),
      ],
    });

    const result = await resolveAudienceContacts(
      db,
      { type: 'tags', tagIds: ['tag-a', 'tag-b'] },
      noCsv,
    );

    expect(result).toHaveLength(1500);
  });

  it('applies an exclude list larger than 1000 contacts', async () => {
    const all = contacts(2600);
    const optedOut = all.slice(0, 1700);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: tagRows(optedOut, 'tag-optout', 'x'),
    });

    const result = await resolveAudienceContacts(
      db,
      { type: 'all', excludeTagIds: ['tag-optout'] },
      noCsv,
    );

    const optedOutIds = new Set(optedOut.map((c) => c.id));
    expect(result).toHaveLength(900);
    expect(result.some((c) => optedOutIds.has(c.id))).toBe(false);
  });

  it('subtracts a large exclude list from a large tag audience', async () => {
    const all = contacts(2500);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: [
        ...tagRows(all, 'tag-customers', 'k'),
        ...tagRows(all.slice(1000, 2200), 'tag-optout', 'x'),
      ],
    });

    const result = await resolveAudienceContacts(
      db,
      { type: 'tags', tagIds: ['tag-customers'], excludeTagIds: ['tag-optout'] },
      noCsv,
    );

    expect(result).toHaveLength(1300);
    const excluded = new Set(all.slice(1000, 2200).map((c) => c.id));
    expect(result.some((c) => excluded.has(c.id))).toBe(false);
  });

  it('resolves a custom-field audience beyond the cap', async () => {
    const all = contacts(1800);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_custom_values: all.map((c, i) => ({
        id: uuid('v', i),
        contact_id: c.id,
        custom_field_id: 'field-city',
        value: i % 3 === 0 ? 'Vilnius' : 'Kaunas',
      })),
    });

    const result = await resolveAudienceContacts(
      db,
      {
        type: 'custom_field',
        customField: { fieldId: 'field-city', operator: 'is', value: 'Kaunas' },
      },
      noCsv,
    );

    expect(result).toHaveLength(1200);
  });

  it('applies excludes to CSV-resolved contacts', async () => {
    const all = contacts(3);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: tagRows(all.slice(0, 1), 'tag-optout', 'x'),
    });

    const result = await resolveAudienceContacts(
      db,
      {
        type: 'csv',
        csvContacts: [{ phone: '+1' }],
        excludeTagIds: ['tag-optout'],
      },
      async () => all as unknown as Contact[],
    );

    expect(result.map((c) => c.id)).toEqual([all[1].id, all[2].id]);
  });

  it('returns nothing for an empty tag selection', async () => {
    const { db, requests } = cappedPostgrest({ contacts: contacts(5) });
    expect(
      await resolveAudienceContacts(db, { type: 'tags', tagIds: [] }, noCsv),
    ).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it('surfaces a query failure instead of resolving an empty audience', async () => {
    const db = {
      from: () => {
        const b: Record<string, unknown> = {};
        for (const m of ['select', 'in', 'order', 'range', 'eq']) b[m] = () => b;
        b.then = (resolve: (r: unknown) => unknown) =>
          Promise.resolve(resolve({ data: null, error: { message: 'denied' } }));
        return b;
      },
    } as unknown as SupabaseClient;

    await expect(
      resolveAudienceContacts(db, { type: 'tags', tagIds: ['t'] }, noCsv),
    ).rejects.toThrow(/^Failed to fetch (contact tags|off-limits tags): denied$/);
  });
});

describe('countAudience', () => {
  it('counts "all" with a head request', async () => {
    const { db, requests } = cappedPostgrest({ contacts: contacts(2812) });
    expect(await countAudience(db, { type: 'all' })).toBe(2812);
    // One head count, plus the lookup of the account's demo tag (demo
    // chats are never an audience) — and nothing paged.
    expect(requests).toEqual([
      { table: 'contacts', inValues: 0, head: true },
      { table: 'tags', inValues: 0, head: false },
    ]);
  });

  it('subtracts a large exclude list from "all"', async () => {
    const all = contacts(2600);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: tagRows(all.slice(0, 1700), 'tag-optout', 'x'),
    });
    expect(
      await countAudience(db, { type: 'all', excludeTagIds: ['tag-optout'] }),
    ).toBe(900);
  });

  it('counts a tag audience beyond the cap, minus excludes', async () => {
    const all = contacts(2812);
    const { db } = cappedPostgrest({
      contacts: all,
      contact_tags: [
        ...tagRows(all, 'tag-big', 't'),
        ...tagRows(all.slice(0, 1100), 'tag-optout', 'x'),
      ],
    });
    expect(await countAudience(db, { type: 'tags', tagIds: ['tag-big'] })).toBe(
      2812,
    );
    expect(
      await countAudience(db, {
        type: 'tags',
        tagIds: ['tag-big'],
        excludeTagIds: ['tag-optout'],
      }),
    ).toBe(1712);
  });

  it('counts a custom-field audience', async () => {
    const all = contacts(1500);
    const { db } = cappedPostgrest({
      contact_custom_values: all.map((c, i) => ({
        id: uuid('v', i),
        contact_id: c.id,
        custom_field_id: 'f',
        value: 'Gold tier',
      })),
    });
    expect(
      await countAudience(db, {
        type: 'custom_field',
        customField: { fieldId: 'f', operator: 'contains', value: 'gold' },
      }),
    ).toBe(1500);
  });

  it('counts CSV rows, asking only who is never written to', async () => {
    const { db, requests } = cappedPostgrest({});
    const audience: AudienceConfig = {
      type: 'csv',
      csvContacts: [{ phone: '+1' }, { phone: '+2' }],
    };
    expect(await countAudience(db, audience)).toBe(2);
    expect(requests).toEqual([{ table: 'tags', inValues: 0, head: false }]);
  });

  it('returns null for a partially configured audience', async () => {
    const { db } = cappedPostgrest({});
    expect(await countAudience(db, { type: 'tags', tagIds: [] })).toBeNull();
    expect(
      await countAudience(db, {
        type: 'custom_field',
        customField: { fieldId: 'f', operator: 'is', value: '' },
      }),
    ).toBeNull();
    expect(await countAudience(db, { type: 'csv' })).toBeNull();
  });
});

describe('an audience by where they are and what brought them', () => {
  const people = contacts(6).map((c, i): Row => (i === 1 ? { ...c, referral_source: { medium: 'instagram' } } : c));
  const at = (i: number, phase: string, stage_id: string | null = null) => ({ contact_id: people[i].id, phase, stage_id });
  const fixture = () =>
    cappedPostgrest({
      contacts: people,
      contact_phases: [
        at(0, 'quoted', 's-quote'),
        at(1, 'quoted', 's-quote'),
        at(2, 'paused', 's-21-days'),
        at(3, 'paused', 's-7-days'),
        at(4, 'listed'),
        at(5, 'quoted', 's-quote'),
      ],
      tags: [{ id: 'tag-baja', name: 'No contactar' }],
      contact_tags: [{ id: uuid('b', 5), contact_id: people[5].id, tag_id: 'tag-baja' }],
    });

  it.each<[string, Partial<AudienceConfig>, number[]]>([
    ['one step, without whoever asked not to be written to', { phases: ['quoted'] }, [0, 1]],
    ['several steps, those never written to among them', { phases: ['listed', 'paused'] }, [2, 3, 4]],
    ['one stage, and no other of the same step', { stages: [{ id: 's-7-days', name: 'Frío' }] }, [3]],
    ['only who came through one medium', { phases: ['quoted'], media: ['instagram'] }, [1]],
    ['nobody, when none of them came that way', { phases: ['paused'], media: ['instagram'] }, []],
  ])('%s', async (_name, steps, expected) => {
    const { db } = fixture();
    const audience: AudienceConfig = { type: 'stage', ...steps };
    const sent = await resolveAudienceContacts(db, audience, noCsv);
    expect(sent.map((c) => c.id).sort()).toEqual(expected.map((i) => people[i].id));
    expect(await countAudience(db, audience)).toBe(expected.length);
  });

  it('counts at each step only whoever it could go to', async () => {
    const who = async (audience: Parameters<typeof fetchReachable>[1]) =>
      (await fetchReachable(fixture().db, audience)).map((p) => people.findIndex((c) => c.id === p.contact_id));
    expect(await who({})).toEqual([0, 1, 2, 3, 4]);
    expect(await who({ countryCode: '56' })).toEqual([]);
  });

  it('is nobody until a step is chosen, not everybody', async () => {
    const { db } = fixture();
    expect(await resolveAudienceContacts(db, { type: 'stage', phases: [], media: ['instagram'] }, noCsv)).toEqual([]);
    expect(await countAudience(db, { type: 'stage' })).toBeNull();
  });
});

describe('demo chats and whoever opted out are never an audience', () => {
  const people = contacts(6);
  const fixture = () =>
    cappedPostgrest({
      contacts: people,
      tags: [
        { id: 'tag-demo', name: 'Demo de prueba' },
        { id: 'tag-campaign', name: 'Reactivación' },
        { id: 'tag-baja', name: 'No contactar' },
      ],
      contact_tags: [
        // 0 and 1 are demo chats, 1 also carries the campaign tag; 3 opted out.
        { id: uuid('d', 0), contact_id: people[0].id, tag_id: 'tag-demo' },
        { id: uuid('d', 1), contact_id: people[1].id, tag_id: 'tag-demo' },
        { id: uuid('k', 1), contact_id: people[1].id, tag_id: 'tag-campaign' },
        { id: uuid('k', 2), contact_id: people[2].id, tag_id: 'tag-campaign' },
        { id: uuid('k', 3), contact_id: people[3].id, tag_id: 'tag-campaign' },
        { id: uuid('b', 3), contact_id: people[3].id, tag_id: 'tag-baja' },
      ],
    });
  const idsOf = (rows: Contact[]) => rows.map((c) => c.id).sort();

  it('leaves them out of "everyone"', async () => {
    const { db } = fixture();
    const sent = await resolveAudienceContacts(db, { type: 'all' }, noCsv);
    expect(idsOf(sent)).toEqual([2, 4, 5].map((i) => people[i].id));
    expect(await countAudience(db, { type: 'all' })).toBe(3);
  });

  it('leaves them out of a tag audience, without anybody having to exclude them', async () => {
    const { db } = fixture();
    const audience = { type: 'tags' as const, tagIds: ['tag-campaign'] };
    expect(idsOf(await resolveAudienceContacts(db, audience, noCsv))).toEqual([people[2].id]);
    expect(await countAudience(db, audience)).toBe(1);
  });

  it('leaves them out even when the audience IS their tag', async () => {
    const { db } = fixture();
    const audience = { type: 'tags' as const, tagIds: ['tag-demo', 'tag-baja'] };
    expect(await resolveAudienceContacts(db, audience, noCsv)).toEqual([]);
    expect(await countAudience(db, audience)).toBe(0);
  });

  it('leaves them out of a CSV upload, however their number is written', async () => {
    const { db } = fixture();
    const audience: AudienceConfig = { type: 'csv', csvContacts: [{ phone: '1 (555) 000-0000' }, { phone: '+15550000004' }] };
    const sent = await resolveAudienceContacts(db, audience, async () => [people[0], people[4]] as unknown as Contact[]);
    expect(idsOf(sent)).toEqual([people[4].id]);
    expect(await countAudience(db, audience)).toBe(1);
  });

  it('leaves them out of an account with more tags than an answer brings', async () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ id: uuid('a', i), name: `Tag ${i}` }));
    const { db } = cappedPostgrest({
      contacts: people,
      tags: [...many, { id: 'tag-baja', name: 'No contactar' }],
      contact_tags: [{ id: uuid('b', 3), contact_id: people[3].id, tag_id: 'tag-baja' }],
    });
    expect(await countAudience(db, { type: 'all' })).toBe(5);
  });
});
