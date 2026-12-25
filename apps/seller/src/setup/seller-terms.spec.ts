import { describe, expect, it } from 'vitest';
import { sellerTermsOf, termsHref } from './seller-terms.ts';

const SITE = 'https://shop.example';
const page = (modules: unknown[], faq: unknown[] = [], versionNo: unknown = 3) => ({
  kind: 'page',
  page: {
    versionNo,
    slots: [
      { key: 'body', modules },
      { key: 'faq', modules: faq },
    ],
  },
});
const text = (blocks: unknown[], more: object = {}) => ({
  id: 'a',
  module: 'text-block',
  config: { blocks, ...more },
});
const plain = (words: string) => ({ text: words, href: null });

describe('the published Seller terms', () => {
  it('keeps every part in order: text, image-and-text, buttons and questions', () => {
    const terms = sellerTermsOf(
      page(
        [
          text(
            [
              { type: 'heading', level: 2, text: 'One' },
              { type: 'paragraph', spans: [{ text: 'See' }, { text: 'help', href: '/help' }] },
              { type: 'list', items: [[{ text: 'a' }], [{ text: 'b' }]] },
            ],
            { ctaLabel: 'Fees', href: '/sell/plans' },
          ),
          {
            id: 'b',
            module: 'image-text',
            config: { heading: 'Two', body: [{ text: 'Body' }] },
          },
        ],
        [
          {
            id: 'c',
            module: 'faq',
            config: { title: 'Questions', items: [{ question: 'Q?', answer: [{ text: 'A.' }] }] },
          },
        ],
      ),
      SITE,
    );
    expect(terms).toEqual({
      versionNo: 3,
      blocks: [
        { type: 'heading', level: 2, text: 'One' },
        { type: 'paragraph', spans: [plain('See'), { text: 'help', href: `${SITE}/help` }] },
        { type: 'list', items: [[plain('a')], [plain('b')]] },
        { type: 'paragraph', spans: [{ text: 'Fees', href: `${SITE}/sell/plans` }] },
        { type: 'heading', level: 2, text: 'Two' },
        { type: 'paragraph', spans: [plain('Body')] },
        { type: 'heading', level: 2, text: 'Questions' },
        { type: 'heading', level: 3, text: 'Q?' },
        { type: 'paragraph', spans: [plain('A.')] },
      ],
    });
  });

  it('cuts nothing off a long text', () => {
    const long = 'x'.repeat(20_000);
    const blocks = Array.from({ length: 200 }, () => ({
      type: 'paragraph',
      spans: [{ text: long }],
    }));
    const terms = sellerTermsOf(page([text(blocks)]), SITE);
    expect(terms!.blocks).toHaveLength(200);
    expect(terms!.blocks[199]).toEqual({ type: 'paragraph', spans: [plain(long)] });
  });

  it.each([
    ['an unpublished page', page([text([])], [], null)],
    ['an empty page', page([])],
    ['a module it cannot draw', page([{ id: 'a', module: 'video', config: {} }])],
    ['a block it cannot draw', page([text([{ type: 'table' }])])],
    ['a span without text', page([text([{ type: 'paragraph', spans: [{ href: '/x' }] }])])],
    ['a list that is not one', page([text([{ type: 'list', items: 'a' }])])],
    ['a redirect', { kind: 'redirect' }],
    ['nothing', null],
  ])('answers null for %s', (_name, body) => {
    expect(sellerTermsOf(body, SITE)).toBeNull();
  });

  it('links only to the shop and to https', () => {
    expect(termsHref('/sell', SITE)).toBe(`${SITE}/sell`);
    expect(termsHref('/sell', null)).toBeNull();
    expect(termsHref('https://a.example/', SITE)).toBe('https://a.example/');
    for (const bad of [
      '//evil.example',
      '/\\evil',
      '/\t/evil',
      'http://a.example',
      'javascript:alert(1)',
      5,
    ]) {
      expect(termsHref(bad, SITE)).toBeNull();
    }
  });
});
