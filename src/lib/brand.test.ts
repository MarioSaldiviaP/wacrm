import { describe, expect, it } from 'vitest';
import { BRAND, applyBrandToMessages } from './brand';
import en from '../../messages/en.json';
import es from '../../messages/es.json';

describe('applyBrandToMessages', () => {
  it('swaps the product name in running text', () => {
    const out = applyBrandToMessages(
      {
        a: 'Join {accountName} on wacrm with this link',
        b: { c: 'Deleted from Meta and wacrm.' },
        d: ['wacrm calls the provider'],
      },
      'en'
    );
    expect(out.a).toBe('Join {accountName} on Bossmaker WSP with this link');
    expect(out.b.c).toBe('Deleted from Meta and Bossmaker WSP.');
    expect(out.d[0]).toBe('Bossmaker WSP calls the provider');
  });

  it('leaves identifiers, headers, URLs and key prefixes alone', () => {
    const keep = {
      key: 'Starts with wacrm_live_ and is shown once',
      header: 'Signed with X-Wacrm-Signature',
      url: 'See github.com/ArnasDon/wacrm for details',
      storage: 'Stored under wacrm.theme',
      pkg: 'npx @wacrm/mcp-server',
    };
    expect(applyBrandToMessages(keep, 'en')).toEqual(keep);
  });

  it('does not mutate the catalogue it was given', () => {
    const source = { Sidebar: { title: 'WhatsApp CRM template' }, x: 'wacrm' };
    applyBrandToMessages(source, 'en');
    expect(source).toEqual({ Sidebar: { title: 'WhatsApp CRM template' }, x: 'wacrm' });
  });

  it('brands the sidebar title and the page description', () => {
    const out = applyBrandToMessages(es, 'es', 'wsp-commerce');
    expect(out.Sidebar.title).toBe('WSP Commerce');
    expect(out.Metadata.description).toContain('WSP Commerce');
    expect(out.Metadata.description).toContain('Bandeja');
    // Everything else in the namespace is untouched.
    expect(out.Sidebar.inbox).toBe(es.Sidebar.inbox);
  });

  it('falls back to the English description for an unknown locale', () => {
    const out = applyBrandToMessages(en, 'xx');
    expect(out.Metadata.description).toContain('around the clock');
  });

  it('leaves no user-facing "wacrm" in the real catalogues', () => {
    for (const [locale, catalogue] of Object.entries({ en, es })) {
      const text = JSON.stringify(applyBrandToMessages(catalogue, locale));
      expect(text).not.toMatch(/(?<![\w./@-])wacrm(?![\w/@-]|\.\w)/);
    }
  });

  it('keeps ICU placeholders intact', () => {
    const out = applyBrandToMessages(en, 'en');
    expect(out.Settings.invite.whatsappMessage).toContain('{accountName}');
    expect(out.Settings.invite.whatsappMessage).toContain('{url}');
    expect(out.Settings.invite.whatsappMessage).toContain(BRAND.name);
  });
});

// ------------------------------------------------------------
// Two brands, one app
// ------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pt from '../../messages/pt.json';
import ko from '../../messages/ko.json';
import {
  BRAND_BY_ACCOUNT_KEY,
  BRAND_COOKIE,
  BRAND_IDS,
  BRANDS,
  DEFAULT_BRAND_ID,
  brandOf,
  isBrandId,
} from './brand';
import {
  brandCookieString,
  readAccountBrand,
  rememberAccountBrand,
} from './brand-choice';

const ROOT = join(__dirname, '..', '..');

describe('the brand registry', () => {
  it('puts Bossmaker WSP first; a client brings its own brand', () => {
    expect(BRAND_IDS).toEqual(['bossmaker-wsp', 'wsp-commerce']);
    expect(DEFAULT_BRAND_ID).toBe('bossmaker-wsp');
    expect(BRAND.name).toBe('Bossmaker WSP');
    expect(BRANDS['wsp-commerce'].name).toBe('WSP Commerce');
  });

  it('gives WSP Commerce its name, its mark and its colours, and no more', () => {
    expect(BRANDS['wsp-commerce']).toMatchObject({
      name: 'WSP Commerce',
      byline: 'by Bossmaker',
      title: 'WSP Commerce by Bossmaker',
      iconSrc: '/brand/wsp-icon.svg',
      appleIconSrc: '/brand/apple-touch-icon.png',
      themeColor: '#ffffff',
      lockup: 'stacked',
      forcedMode: null,
    });
  });

  it('gives Bossmaker WSP its one dark look and the horizontal lockup', () => {
    const b = BRANDS['bossmaker-wsp'];
    expect(b.forcedMode).toBe('dark');
    // Brand rule: isotype and name in one line, never stacked.
    expect(b.lockup).toBe('inline');
    expect(b.wordmark).toEqual({ lead: 'Bossmaker', tail: 'WSP' });
    expect(`${b.wordmark.lead} ${b.wordmark.tail}`).toBe(b.name);
    expect(b.themeColor).toBe('#0b0c0e');
  });

  it('points every brand at files that exist', () => {
    for (const id of BRAND_IDS) {
      const b = BRANDS[id];
      for (const src of [b.iconSrc, b.markSrc, b.appleIconSrc]) {
        expect(() => readFileSync(join(ROOT, 'public', src))).not.toThrow();
      }
      expect(b.markRatio).toBeGreaterThan(0.5);
      expect(b.markRatio).toBeLessThanOrEqual(1);
    }
  });

  it('uses the real Bossmaker isotype: two strokes, in line, no plate', () => {
    for (const file of ['bossmaker-isotipo.svg', 'bossmaker-isotipo-linea.svg']) {
      const svg = readFileSync(join(ROOT, 'public', 'brand', file), 'utf8');
      expect(svg.match(/<path /g)).toHaveLength(2);
      expect(svg).toContain('viewBox="0 0 200 230"');
      // Stroked, never filled; nothing behind it.
      expect(svg.match(/fill="none"/g)!.length).toBeGreaterThanOrEqual(3);
      expect(svg).not.toMatch(/<rect|<circle/);
    }
    const aurora = readFileSync(join(ROOT, 'public', 'brand', 'bossmaker-isotipo.svg'), 'utf8');
    expect(aurora).toContain('#C4F82A');
    expect(aurora).toContain('#5BD1FF');
  });

  it('recognises brand ids and falls back to the default', () => {
    expect(isBrandId('bossmaker-wsp')).toBe(true);
    expect(isBrandId('wsp-commerce')).toBe(true);
    for (const bad of ['', 'bossmaker', 'BOSSMAKER-WSP', null, undefined, 7, {}]) {
      expect(isBrandId(bad)).toBe(false);
      expect(brandOf(bad).id).toBe(DEFAULT_BRAND_ID);
    }
    expect(brandOf('bossmaker-wsp').name).toBe('Bossmaker WSP');
  });

  it('describes each brand in the four languages', () => {
    for (const id of BRAND_IDS) {
      for (const locale of ['en', 'es', 'pt', 'ko']) {
        expect(BRANDS[id].descriptions[locale]).toContain(BRANDS[id].name);
      }
    }
  });
});

describe('applyBrandToMessages for Bossmaker WSP', () => {
  it('puts the other name everywhere the product is named', () => {
    const out = applyBrandToMessages(es, 'es', 'bossmaker-wsp');
    expect(out.Sidebar.title).toBe('Bossmaker WSP');
    expect(out.Metadata.description).toContain('Bossmaker WSP');
    expect(out.Settings.invite.whatsappMessage).toContain('en Bossmaker WSP con este enlace');
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/(?<![\w./@-])wacrm(?![\w/@-]|\.\w)/);
    // The other brand's name survives only where it is spoken of on
    // purpose: the theme picker and the note about the brand itself.
    const leftovers = text.match(/WSP Commerce/g) ?? [];
    const allowed =
      (JSON.stringify(out.Settings.appearance).match(/WSP Commerce/g) ?? []).length +
      (JSON.stringify(out.Brand).match(/WSP Commerce/g) ?? []).length;
    expect(leftovers).toHaveLength(allowed);
  });

  it('is the default brand when none is given', () => {
    expect(applyBrandToMessages(es, 'es')).toEqual(applyBrandToMessages(es, 'es', 'bossmaker-wsp'));
  });

  it('keeps identifiers, URLs and ICU placeholders intact in both brands', () => {
    const keep = {
      key: 'Starts with wacrm_live_ and is shown once',
      url: 'See github.com/ArnasDon/wacrm for details',
      storage: 'Stored under wacrm.brand',
    };
    for (const id of BRAND_IDS) {
      expect(applyBrandToMessages(keep, 'en', id)).toEqual(keep);
      const out = applyBrandToMessages(en, 'en', id);
      expect(out.Settings.invite.whatsappMessage).toContain('{accountName}');
      expect(out.Settings.invite.whatsappMessage).toContain(BRANDS[id].name);
    }
  });
});

describe('the texts the second brand needs', () => {
  const catalogues = { en, es, pt, ko } as Record<string, typeof en>;
  const NAV = [
    'dashboard',
    'inbox',
    'calls',
    'notifications',
    'contacts',
    'pipelines',
    'customers',
    'service',
    'broadcasts',
    'automations',
    'flows',
    'aiAgents',
    'settings',
  ];

  it('has a line for every page in the sidebar, in every language', () => {
    for (const [locale, c] of Object.entries(catalogues)) {
      const lines = (c.Sidebar as unknown as { lines: Record<string, string> }).lines;
      expect(Object.keys(lines).sort(), locale).toEqual([...NAV].sort());
      for (const key of NAV) {
        expect(lines[key].length, `${locale}.${key}`).toBeGreaterThan(3);
        // One line next to a 36px plate in a 240px sidebar.
        expect(lines[key].length, `${locale}.${key}`).toBeLessThanOrEqual(24);
        // The page must exist under the same key.
        expect((c.Sidebar as unknown as Record<string, string>)[key], `${locale}.${key}`).toBeTruthy();
      }
    }
  });

  it('has the home headline with its count words, in every language', () => {
    for (const [locale, c] of Object.entries(catalogues)) {
      const hero = (c.Dashboard.overview.header as unknown as { hero: Record<string, string> }).hero;
      expect(hero.waiting, locale).toContain('{word}');
      expect(hero.waiting, locale).toContain('{count, plural,');
      // The light is for what happens: a text is all ink.
      expect(hero.waiting + hero.setup, locale).not.toContain('<');
      // Two to twelve.
      expect(hero.words.split('|'), locale).toHaveLength(11);
    }
  });

  it('labels the switch in every language', () => {
    for (const [locale, c] of Object.entries(catalogues)) {
      const brand = (c as unknown as { Brand: Record<string, string> }).Brand;
      expect(Object.keys(brand).sort(), locale).toEqual(['forAccount', 'hint', 'label', 'locked']);
      expect(brand.locked, locale).toContain('Bossmaker WSP');
    }
  });
});

describe('remembering the choice', () => {
  // A stand-in for the browser's storage; these helpers must also
  // survive a browser that refuses it.
  function withStorage(initial: Record<string, string> | 'broken', run: () => void) {
    const store = new Map(Object.entries(initial === 'broken' ? {} : initial));
    const fake = {
      getItem: (k: string) => {
        if (initial === 'broken') throw new Error('denied');
        return store.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (initial === 'broken') throw new Error('denied');
        store.set(k, v);
      },
    };
    const g = globalThis as unknown as { localStorage?: unknown };
    const before = g.localStorage;
    g.localStorage = fake;
    try {
      run();
    } finally {
      g.localStorage = before;
    }
    return store;
  }

  it('writes a year-long, site-wide cookie the server can read', () => {
    expect(brandCookieString('bossmaker-wsp', true)).toBe(
      `${BRAND_COOKIE}=bossmaker-wsp; path=/; max-age=31536000; samesite=lax; secure`,
    );
    expect(brandCookieString('wsp-commerce', false)).toBe(
      `${BRAND_COOKIE}=wsp-commerce; path=/; max-age=31536000; samesite=lax`,
    );
  });

  it('remembers a brand per business', () => {
    withStorage({}, () => {
      expect(readAccountBrand('acct-a')).toBeNull();
      rememberAccountBrand('acct-a', 'wsp-commerce');
      rememberAccountBrand('acct-b', 'bossmaker-wsp');
      expect(readAccountBrand('acct-a')).toBe('wsp-commerce');
      expect(readAccountBrand('acct-b')).toBe('bossmaker-wsp');
      rememberAccountBrand('acct-a', 'bossmaker-wsp');
      expect(readAccountBrand('acct-a')).toBe('bossmaker-wsp');
      expect(readAccountBrand('acct-c')).toBeNull();
    });
  });

  it('does nothing without a business', () => {
    const store = withStorage({}, () => {
      rememberAccountBrand(null, 'bossmaker-wsp');
      rememberAccountBrand(undefined, 'bossmaker-wsp');
      expect(readAccountBrand(null)).toBeNull();
      expect(readAccountBrand('')).toBeNull();
    });
    expect(store.size).toBe(0);
  });

  it('ignores stored values it does not recognise', () => {
    withStorage(
      { [BRAND_BY_ACCOUNT_KEY]: JSON.stringify({ a: 'bossmaker-wsp', b: 'otra-marca', c: 7 }) },
      () => {
        expect(readAccountBrand('a')).toBe('bossmaker-wsp');
        expect(readAccountBrand('b')).toBeNull();
        expect(readAccountBrand('c')).toBeNull();
      },
    );
    for (const junk of ['no es json', '[1,2]', '"texto"', 'null']) {
      withStorage({ [BRAND_BY_ACCOUNT_KEY]: junk }, () => {
        expect(readAccountBrand('a')).toBeNull();
        rememberAccountBrand('a', 'wsp-commerce');
        expect(readAccountBrand('a')).toBe('wsp-commerce');
      });
    }
  });

  it('survives a browser that blocks storage', () => {
    withStorage('broken', () => {
      expect(readAccountBrand('a')).toBeNull();
      expect(() => rememberAccountBrand('a', 'bossmaker-wsp')).not.toThrow();
    });
  });

  it('keeps the list short', () => {
    withStorage({}, () => {
      for (let i = 0; i < 80; i++) rememberAccountBrand(`acct-${i}`, 'bossmaker-wsp');
      expect(readAccountBrand('acct-79')).toBe('bossmaker-wsp');
      expect(readAccountBrand('acct-0')).toBeNull();
      const stored = JSON.parse(localStorage.getItem(BRAND_BY_ACCOUNT_KEY)!);
      expect(Object.keys(stored)).toHaveLength(50);
    });
  });
});

describe('the Bossmaker WSP look', () => {
  const css = readFileSync(join(ROOT, 'src', 'app', 'globals.css'), 'utf8');
  const start = css.indexOf('BRAND: Bossmaker WSP');
  const block = css.slice(start);
  // The rules, without the banner comment they sit under.
  const rules = block.slice(block.indexOf('*/') + 2);
  it('uses the tokens of the Bossmaker One app, not loose colours', () => {
    for (const [token, value] of [
      ['--background', '#0b0c0e'],
      ['--card', '#16181d'],
      ['--sidebar', '#121418'],
      ['--foreground', '#d6d9df'],
      ['--primary', '#c4f82a'],
      ['--primary-foreground', '#12140a'],
      ['--destructive', '#ea6360'],
    ]) {
      expect(block, token).toContain(`${token}: ${value};`);
    }
    // The aurora: the three stops of the brand, and never one flat colour.
    for (const stop of ['--flow-1: #c4f82a;', '--flow-2: #6ee7c8;', '--flow-3: #5bd1ff;']) expect(block).toContain(stop);
    expect(css).toContain('--aurora: linear-gradient(135deg, var(--flow-1) 0%, var(--flow-2) 45%, var(--flow-3) 100%);');
  });

  it('sets its own faces and pins the dark surfaces over any mode', () => {
    expect(block).toContain('--font-sans: var(--font-outfit)');
    expect(block).toContain('--font-plex-mono: var(--font-jetbrains)');
    expect(block).toContain('html[data-brand="bossmaker-wsp"][data-mode] {');
  });

  it('is tokens and nothing else: the interface is one for every brand', () => {
    const sheet = rules.replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = sheet.split('}').map((rule) => rule.split('{')[0].trim()).filter(Boolean);
    expect(selectors).toEqual(['html[data-brand="bossmaker-wsp"]', 'html[data-brand="bossmaker-wsp"][data-mode]']);
    const declared = sheet.match(/^\s+[\w-]+(?=:)/gm)!.map((name) => name.trim());
    expect(declared.filter((name) => !name.startsWith('--') && name !== 'color-scheme')).toEqual([]);
    // And no rule of the interface asks which brand it is wearing.
    expect(css.slice(0, start)).not.toContain('data-brand=');
  });

  it('ships the two fonts it names', () => {
    for (const file of ['outfit-wght.woff2', 'jetbrains-mono-wght.woff2']) {
      const bytes = readFileSync(join(ROOT, 'src', 'app', 'fonts', file));
      expect(bytes.subarray(0, 4).toString('latin1')).toBe('wOF2');
    }
  });
});
