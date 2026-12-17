// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { OffersPage } from '../src/offers/offers-page.tsx';
import { offersChunkOf, offersPath } from '../src/storefront/offers.ts';
import { FALLBACK_LISTING_SETTINGS } from '../src/catalog/listing-settings.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import { loadOffers } from '../src/storefront/source.ts';

// The Offers page: the checks on the specials answer, the read of source.ts with the API on (which
// route, failure is never an empty page) and the page's states.

const reads = vi.hoisted(() => ({
  answers: new Map<string, ApiRead<unknown>>(),
  paths: [] as string[],
}));

vi.mock('../src/storefront/api.ts', () => ({
  apiGet: (path: string) => {
    reads.paths.push(path);
    return Promise.resolve(reads.answers.get(path.split('?')[0]!) ?? { kind: 'failed' });
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () =>
    Promise.resolve(Object.assign((code: string) => code, { has: () => true })),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('../src/storefront/photo-source.ts', () => ({ photoUrls: () => Promise.resolve(null) }));
vi.mock('../src/catalog/browse-crumb.tsx', () => ({
  BrowseCrumb: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock('../src/home/add-control.tsx', () => ({ AddControl: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/offers',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

afterEach(() => {
  cleanup();
  reads.answers.clear();
  reads.paths.length = 0;
});

const special = (n: number, over: Record<string, unknown> = {}) => ({
  offerId: `0199aaaa-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`,
  productId: `0199aaaa-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`,
  sellerId: '0199aaaa-0000-7000-8000-000000000003',
  name: `Special ${n}`,
  shortText: null,
  categoryIds: [],
  primaryImage: null,
  price: { amount: '2290', currency: 'AUD' },
  regularPrice: { amount: '2490', currency: 'AUD' },
  specialEndsAt: '2026-12-30T00:00:00Z',
  ...over,
});

describe('offersChunkOf', () => {
  it('makes a card of each special, with the was price and the special pill', () => {
    const chunk = offersChunkOf(
      { items: [special(1), special(2, { regularPrice: null })], hasMore: false },
      new Map(),
      null,
    );
    expect(chunk?.cards.map((c) => c.name)).toEqual(['Special 1', 'Special 2']);
    expect(chunk?.cards[0]!.wasPrice).toEqual({ amount: 2490, currency: 'AUD' });
    // The was-price rule withheld the regular price: still on special, no saving shown.
    expect(chunk?.cards[1]!.wasPrice).toBeUndefined();
    expect(chunk?.cards[1]!.onSpecial).toBe(true);
  });

  it('fails on an answer that is no shelf, and drops a malformed item', () => {
    expect(offersChunkOf(null, new Map(), null)).toBeUndefined();
    expect(offersChunkOf({ items: 'x', hasMore: false }, new Map(), null)).toBeUndefined();
    // No boolean hasMore: an answer of an API that does not page is not read as a whole shelf.
    expect(offersChunkOf({ items: [special(1)] }, new Map(), null)).toBeUndefined();
    expect(
      offersChunkOf({ items: [special(1), { name: 5 }], hasMore: true }, new Map(), null),
    ).toMatchObject({ cards: [{ name: 'Special 1' }], hasMore: true });
  });
});

const shelf = (items: unknown[], hasMore = false) =>
  ({ kind: 'ok', body: { items, hasMore } }) as const;

describe('loadOffers', () => {
  it('reads the specials route in chunks of 24, page by page', async () => {
    reads.answers.set('search/specials', shelf([special(1)]));
    const page = await loadOffers();
    expect(reads.paths).toContain(offersPath(1));
    expect(offersPath(2)).toBe('search/specials?limit=24&page=2');
    expect(page).toMatchObject({
      kind: 'ok',
      items: [{ name: 'Special 1' }],
      page: 1,
      pageSize: 24,
      hasMore: false,
    });
  });

  it('cuts page 2 from the chunks and says when more follow', async () => {
    const all = Array.from({ length: 30 }, (_, i) => special(i + 1));
    reads.answers.set('search/specials', shelf(all, true));
    const page = await loadOffers(1, { pageSize: 12, span: 1 });
    expect(page).toMatchObject({ kind: 'ok', hasMore: true });
    expect(page.kind === 'ok' && page.items).toHaveLength(12);
    const second = await loadOffers(2, { pageSize: 12, span: 2 });
    // Two pages as one list: items 13 to 36 of the shelf.
    expect(second.kind === 'ok' && second.items[0]!.name).toBe('Special 13');
  });

  it('gives a card the department of its category, so its illustration is the right one', async () => {
    const dept = '0199aaaa-0000-7000-8000-0000000000d1';
    const child = '0199aaaa-0000-7000-8000-0000000000c1';
    reads.answers.set('catalog/categories', {
      kind: 'ok',
      body: {
        categories: [
          { id: dept, parentId: null, slug: 'meat', name: 'Meat' },
          { id: child, parentId: dept, slug: 'beef', name: 'Beef' },
        ],
      },
    });
    reads.answers.set('search/specials', shelf([special(1, { categoryIds: [child] })]));
    const page = await loadOffers();
    // The card's category is the department ("meat"), not the deeper category ("beef"), which has
    // no illustration of its own and would show the general shopping bag.
    expect(page).toMatchObject({ kind: 'ok', items: [{ category: 'meat' }] });
  });

  it('is failed, not empty, when the read fails', async () => {
    expect(await loadOffers()).toEqual({ kind: 'failed' });
  });

  it('is an empty page when nothing is on special', async () => {
    reads.answers.set('search/specials', shelf([]));
    expect(await loadOffers()).toEqual({
      kind: 'ok',
      items: [],
      page: 1,
      pageSize: 24,
      hasMore: false,
    });
  });
});

function show(
  page: Parameters<typeof OffersPage>[0]['page'],
  settings = FALLBACK_LISTING_SETTINGS,
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <OffersPage page={page} settings={settings} through={page.kind === 'ok' ? page.page : 1} />
    </NextIntlClientProvider>,
  );
}

describe('OffersPage', () => {
  it('lists the specials under the heading with a count and a link to each product', () => {
    const chunk = offersChunkOf(
      { items: [special(1), special(2)], hasMore: false },
      new Map(),
      null,
    );
    show({ kind: 'ok', items: chunk!.cards, page: 1, pageSize: 24, hasMore: false });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Offers');
    expect(screen.getByText('2 products on special')).toBeTruthy();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(within(screen.getAllByRole('article')[0]!).getByRole('link').textContent).toBe(
      'Special 1',
    );
  });

  it('says plainly when nothing is on special', () => {
    show({ kind: 'ok', items: [], page: 1, pageSize: 24, hasMore: false });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'No special prices right now',
    );
  });

  it('says it could not load, with Try again, never "no offers"', () => {
    show({ kind: 'failed' });
    expect(screen.getByRole('alert').textContent).toContain('We could not load the offers');
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe('/offers');
    expect(screen.queryByText('No special prices right now')).toBeNull();
  });

  it('offers the next page of a long shelf as numbered pages by default', () => {
    const chunk = offersChunkOf({ items: [special(1)], hasMore: true }, new Map(), null);
    show({ kind: 'ok', items: chunk!.cards, page: 1, pageSize: 24, hasMore: true });
    expect(screen.getByRole('link', { name: /Next/ }).getAttribute('href')).toBe('/offers?page=2');
    // The count of a whole shelf is not said for a part of it.
    expect(screen.queryByText(/products on special/)).toBeNull();
  });
});
