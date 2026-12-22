import { describe, expect, it } from 'vitest';
import { landingFrom, landingPath } from '../src/storefront/landing-source.ts';
import { landingTextOf } from '../src/storefront/info-page-source.ts';

describe('landingPath', () => {
  it('reads only a clean slug', () => {
    expect(landingPath('ramadan-specials')).toBe('storefront/landing/ramadan-specials');
    expect(landingPath('../admin')).toBeNull();
    expect(landingPath('Ramadan')).toBeNull();
    expect(landingPath('a'.repeat(81))).toBeNull();
  });
});

describe('landingFrom', () => {
  it('sends an old slug to a path of this site only', () => {
    expect(landingFrom({ kind: 'redirect', to: '/l/new-name' })).toEqual({
      kind: 'redirect',
      to: '/l/new-name',
    });
    expect(landingFrom({ kind: 'redirect', to: 'https://evil.example' })).toEqual({ kind: 'none' });
    expect(landingFrom({ kind: 'redirect', to: '//evil.example' })).toEqual({ kind: 'none' });
  });

  it('takes the title and search text from the page, own SEO first', () => {
    const body = {
      kind: 'page',
      page: { title: 'Eid', seo: { title: 'Eid sale', description: 'Gifts', noindex: true } },
    };
    expect(landingFrom(body)).toEqual({ title: 'Eid sale', description: 'Gifts', noindex: true });
    expect(landingFrom({ kind: 'page', page: { title: 'Eid' } })).toEqual({
      title: 'Eid',
      noindex: false,
    });
    expect(landingFrom({ nothing: true })).toEqual({ kind: 'none' });
  });
});

describe('landingTextOf', () => {
  it('collects text, image-text and the first questions block from any slot', () => {
    const body = {
      kind: 'page',
      page: {
        slots: [
          {
            key: 'main',
            modules: [
              {
                id: 'a1',
                module: 'text-block',
                config: { blocks: [{ type: 'paragraph', spans: [{ text: 'Hello' }] }] },
              },
            ],
          },
          {
            key: 'bottom',
            modules: [
              {
                id: 'f1',
                module: 'faq',
                config: { items: [{ question: 'Q?', answer: [{ text: 'A.' }] }] },
              },
            ],
          },
        ],
      },
    };
    const text = landingTextOf(body);
    expect(text.sections).toHaveLength(1);
    expect(text.faq?.items).toHaveLength(1);
    expect(landingTextOf({ kind: 'redirect' })).toEqual({ sections: [], faq: null });
  });
});
