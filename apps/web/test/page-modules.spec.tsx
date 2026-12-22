// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { HomeSections } from '../src/home/home-sections.tsx';
import { homeFrom, shelfPaths } from '../src/storefront/home-source.ts';
import { slotBody } from '../src/storefront/page-sections.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import type { HomeSection } from '../src/storefront/types.ts';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/l/eid',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
afterEach(cleanup);

// Page editor design v5, phase 0 (PR 0.1): the modules the home page and a landing page allow are
// drawn, in the order of the layout.
const MEAT = '0b5e1c3a-0000-4000-8000-000000000001';
const LAMB = '0b5e1c3a-0000-4000-8000-000000000004';
const TREE: ApiRead<unknown> = {
  kind: 'ok',
  body: {
    categories: [
      { id: MEAT, parentId: null, slug: 'meat', name: 'Meat', depth: 0, position: 0 },
      { id: LAMB, parentId: MEAT, slug: 'lamb', name: 'Lamb', depth: 1, position: 0 },
    ],
  },
};

const page = (
  modules: readonly { id: string; module: string; config: Record<string, unknown> }[],
  linked: unknown = null,
): ApiRead<unknown> => ({
  kind: 'ok',
  body: { kind: 'page', page: { linked, slots: [{ key: 'main', kind: 'modules', modules }] } },
});

const sectionsOf = (read: ApiRead<unknown>, shelves = new Map<string, ApiRead<unknown>>()) =>
  homeFrom({ page: read, tree: TREE, shelves }).sections;

const TEXT = {
  id: 't1',
  module: 'text-block',
  config: { blocks: [{ type: 'paragraph', spans: [{ text: 'Eid hours' }] }] },
};

describe('modules drawn in the order of the layout', () => {
  it('draws strip, text, image and text, questions and brand header where the layout puts them', () => {
    const sections = sectionsOf(
      page([
        {
          id: 'h1',
          module: 'brand-header',
          config: { name: 'Sunrise Bakery', description: 'Since 1990' },
        },
        { id: 's1', module: 'info-strip', config: { items: [{ icon: 'tax' }, { icon: 'bogus' }] } },
        TEXT,
        {
          id: 'i1',
          module: 'image-text',
          config: { heading: 'Our oven', body: [{ text: 'Stone baked.' }] },
        },
        {
          id: 'f1',
          module: 'faq',
          config: { items: [{ question: 'Q?', answer: [{ text: 'A.' }] }] },
        },
        {
          id: 'f2',
          module: 'faq',
          config: { items: [{ question: 'Second', answer: [{ text: 'x' }] }] },
        },
      ]),
    );
    expect(sections.map((s) => s.kind)).toEqual(['brand', 'strip', 'text', 'text', 'faq']);
    expect(sections[1]).toEqual({ kind: 'strip', items: [{ icon: 'tax' }] });
  });

  it('leaves out a module with nothing to show', () => {
    const sections = sectionsOf(
      page([
        { id: 's1', module: 'info-strip', config: { items: [] } },
        { id: 't1', module: 'text-block', config: { blocks: [] } },
        { id: 'h1', module: 'brand-header', config: {} },
      ]),
    );
    expect(sections).toEqual([]);
  });

  it('never draws an unsafe link of the strip or an outside brand picture', () => {
    const [strip, brand] = sectionsOf(
      page([
        {
          id: 's1',
          module: 'info-strip',
          config: { items: [{ icon: 'local', text: 'Local', href: 'javascript:alert(1)' }] },
        },
        {
          id: 'h1',
          module: 'brand-header',
          config: { name: 'X', logo: { ref: 'https://evil.test/a.png', alt: 'a' } },
        },
      ]),
    ) as [HomeSection, HomeSection];
    expect(strip).toEqual({ kind: 'strip', items: [{ icon: 'local', text: 'Local' }] });
    expect(brand).toEqual({ kind: 'brand', header: { name: 'X' } });
  });

  it("reads the linked shelf from the page's linked category", () => {
    const shelf = {
      id: 'p1',
      module: 'product-shelf',
      config: { source: { kind: 'linked' }, limit: 6 },
    };
    const linked = page([shelf], { type: 'category', id: LAMB });
    expect(shelfPaths(linked, TREE)).toEqual([`search/products?category=${LAMB}&pageSize=6`]);
    // No linked entity, or one of another type: no read, so no half-drawn shelf.
    expect(shelfPaths(page([shelf]), TREE)).toEqual([]);
    expect(shelfPaths(page([shelf], { type: 'seller', id: LAMB }), TREE)).toEqual([]);
  });

  it('keeps the layout order on the page', () => {
    const sections = sectionsOf(
      page([TEXT, { id: 's1', module: 'info-strip', config: { items: [{ icon: 'delivery' }] } }]),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <HomeSections sections={sections} categories={[]} sellers={[]} heading="Eid" />
      </NextIntlClientProvider>,
    );
    const strip = screen.getByRole('region', { name: 'Why shop here' });
    const text = screen.getByText('Eid hours');
    // Text first, then the strip.
    expect(text.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(strip).getByText('Delivery from local sellers')).toBeTruthy();
  });

  it('draws a brand header with its name and a linked strip item as a site link', () => {
    const sections = sectionsOf(
      page([
        {
          id: 'h1',
          module: 'brand-header',
          config: { name: 'Sunrise Bakery', description: 'Since 1990' },
        },
        {
          id: 's1',
          module: 'info-strip',
          config: { items: [{ icon: 'returns', text: 'Easy returns', href: '/help/returns' }] },
        },
      ]),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <HomeSections sections={sections} categories={[]} sellers={[]} heading="Sunrise" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Sunrise Bakery' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Easy returns' }).getAttribute('href')).toBe(
      '/help/returns',
    );
  });
});

describe('modules of a page other than home (PR 0.2)', () => {
  const banner = (id: string, title: string) => ({ id, module: 'banner', config: { title } });

  it('draws every banner of a slot as a promo, none as the hero', () => {
    const { sections } = homeFrom(
      {
        page: page([banner('b1', 'First'), banner('b2', 'Second')]),
        tree: TREE,
        shelves: new Map(),
      },
      null,
      null,
      undefined,
      { firstBannerIsHero: false },
    );
    expect(sections.map((s) => s.kind)).toEqual(['promos']);
    expect(sections[0]).toMatchObject({ banners: [{ title: 'First' }, { title: 'Second' }] });
  });

  it('leaves out a shelf the page shows by itself', () => {
    const specials = {
      id: 'p1',
      module: 'product-shelf',
      config: { source: { kind: 'specials' } },
    };
    const body = page([specials]);
    const shelves = new Map<string, ApiRead<unknown>>([
      ['search/specials?limit=12', { kind: 'ok', body: { items: [] } }],
    ]);
    const options = { firstBannerIsHero: false, skipShelfKinds: ['specials'] };
    const read = { page: body, tree: TREE, shelves };
    expect(homeFrom(read, null, null, undefined, options).sections).toEqual([]);
  });

  it('draws the views the page pipeline made, in module order, and drops one that is not live', () => {
    const view = (id: string) => ({ id, titleKey: 'x' }) as never;
    const body = slotBody(
      {
        kind: 'page',
        page: {
          slots: [
            {
              key: 'top',
              modules: [
                { id: 'm1', module: 'showcase', config: { showcaseId: 'AAA' } },
                banner('b1', 'Hi'),
                { id: 'm2', module: 'showcase', config: { showcaseId: 'gone' } },
              ],
            },
          ],
        },
      },
      'top',
      [view('aaa'), view('moved')],
    );
    const { sections } = homeFrom(
      { page: body, tree: TREE, shelves: new Map(), views: [view('aaa'), view('moved')] },
      null,
      null,
      undefined,
      { firstBannerIsHero: false },
    );
    // A row moved into the slot comes first; the module with no view leaves no gap.
    expect(sections.map((s) => (s.kind === 'showcase' ? s.view.id : s.kind))).toEqual([
      'moved',
      'aaa',
      'promos',
    ]);
  });

  it('builds a slot that has no module of its own but received a moved row', () => {
    const view = { id: 'moved', titleKey: 'x' } as never;
    const body = slotBody({ kind: 'page', page: { slots: [] } }, 'below', [view]);
    const { sections } = homeFrom(
      { page: body, tree: TREE, shelves: new Map(), views: [view] },
      null,
      null,
      undefined,
      { firstBannerIsHero: false },
    );
    expect(sections.map((s) => s.kind)).toEqual(['showcase']);
  });
});
