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
    expect(out.a).toBe('Join {accountName} on WSP Commerce with this link');
    expect(out.b.c).toBe('Deleted from Meta and WSP Commerce.');
    expect(out.d[0]).toBe('WSP Commerce calls the provider');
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
    const out = applyBrandToMessages(es, 'es');
    expect(out.Sidebar.title).toBe(BRAND.name);
    expect(out.Metadata.description).toContain('WSP Commerce');
    expect(out.Metadata.description).toContain('Bandeja');
    // Everything else in the namespace is untouched.
    expect(out.Sidebar.inbox).toBe(es.Sidebar.inbox);
  });

  it('falls back to the English description for an unknown locale', () => {
    const out = applyBrandToMessages(en, 'xx');
    expect(out.Metadata.description).toContain('shared inbox');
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
