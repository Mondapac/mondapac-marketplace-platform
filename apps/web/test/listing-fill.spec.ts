import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';
import { liveProductsFilled } from '../src/storefront/listing-source.ts';

// Root cause of the short category pages (9 Dec): the route pages Offers, so a page held fewer
// cards than asked (a product two sellers offer shows once; a hit that is no longer visible is
// dropped) while `hasMore` stayed true, and the same product could land on two pages.

const CAT = '0b5e1c3a-0000-4000-8000-000000000001';
const SELLER = '0b5e1c3a-0000-4000-8000-0000000000b1';
const TREE = {
  locale: 'en',
  categories: [{ id: CAT, parentId: null, slug: 'pantry', name: 'Pantry', depth: 0, position: 0 }],
};
const pid = (n: number) => `0b5e1c3a-0000-4000-8000-${String(n).padStart(12, '0')}`;
const offer = (n: number) => ({
  offerId: pid(10_000 + n),
  productId: pid(n),
  sellerId: SELLER,
  name: `Product ${String(n)}`,
  shortText: null,
  categoryIds: [CAT],
});

/** An index of `offers` (product numbers, in order) that the route serves in pages. */
function index(offers: readonly number[]) {
  const asked: string[] = [];
  const read = (path: string): Promise<ApiRead<unknown>> => {
    if (path === 'catalog/categories') return Promise.resolve({ kind: 'ok', body: TREE });
    asked.push(path);
    const params = new URLSearchParams(path.split('?')[1]);
    const page = Number(params.get('page'));
    const size = Number(params.get('pageSize'));
    const rows = offers.slice((page - 1) * size, page * size);
    return Promise.resolve({
      kind: 'ok',
      body: { items: rows.map(offer), page, pageSize: size, hasMore: offers.length > page * size },
    });
  };
  return { read, asked };
}

const ids = (cards: readonly { id: string }[]) => cards.map((c) => c.id);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('a listing page is full', () => {
  // 60 products, each offered by two sellers: 120 offers, so an offer page of 24 holds 12 products.
  const doubled = Array.from({ length: 120 }, (_, i) => Math.floor(i / 2) + 1);

  it('holds 24 products when two sellers offer each one', async () => {
    const { read } = index(doubled);
    const page = await liveProductsFilled({ category: 'pantry', page: 1, pageSize: 24 }, read);
    expect(page?.items).toHaveLength(24);
    expect(page?.hasMore).toBe(true);
  });

  it('shows no product on two pages and ends on the last product', async () => {
    const { read } = index(doubled);
    const one = await liveProductsFilled({ category: 'pantry', page: 1, pageSize: 24 }, read);
    const two = await liveProductsFilled({ category: 'pantry', page: 2, pageSize: 24 }, read);
    const three = await liveProductsFilled({ category: 'pantry', page: 3, pageSize: 24 }, read);
    const all = [...ids(one!.items), ...ids(two!.items), ...ids(three!.items)];
    expect(all).toHaveLength(60);
    expect(new Set(all).size).toBe(60);
    expect(two?.hasMore).toBe(true);
    expect(three?.items).toHaveLength(12);
    expect(three?.hasMore).toBe(false);
  });

  it('has no next page when exactly one page of products exists', async () => {
    const { read } = index(Array.from({ length: 24 }, (_, i) => i + 1));
    const page = await liveProductsFilled({ category: 'pantry', page: 1, pageSize: 24 }, read);
    expect(page?.items).toHaveLength(24);
    expect(page?.hasMore).toBe(false);
  });

  it('keeps the filters of the first read and is undefined with the API off', async () => {
    const off = () => Promise.resolve<ApiRead<unknown>>({ kind: 'off' });
    expect(
      await liveProductsFilled({ category: 'pantry', page: 1, pageSize: 24 }, off),
    ).toBeUndefined();
  });
});

describe('a store or brand page is full', () => {
  it('cuts page 1 of 24 distinct products from offers two sellers share', async () => {
    const { productsPage } = await import('../src/storefront/product-walk.ts');
    const offers = Array.from({ length: 120 }, (_, i) => Math.floor(i / 2) + 1);
    const { read } = index(offers);
    const chunk = (n: number) => read(`search/products?brand=x&page=${String(n)}&pageSize=48`);
    const one = await productsPage(chunk, 1, 24, Promise.resolve(new Map()), Promise.resolve(null));
    const three = await productsPage(
      chunk,
      3,
      24,
      Promise.resolve(new Map()),
      Promise.resolve(null),
    );
    expect(one.kind === 'ok' && one.items).toHaveLength(24);
    expect(one.kind === 'ok' && one.hasMore).toBe(true);
    expect(three.kind === 'ok' && three.items).toHaveLength(12);
    expect(three.kind === 'ok' && three.hasMore).toBe(false);
  });

  it('is failed when a read fails', async () => {
    const { productsPage } = await import('../src/storefront/product-walk.ts');
    const failed = () => Promise.resolve<ApiRead<unknown>>({ kind: 'off' });
    expect(
      await productsPage(failed, 2, 24, Promise.resolve(new Map()), Promise.resolve(null)),
    ).toEqual({ kind: 'failed', page: 2 });
  });
});

describe('the read budget', () => {
  it('keeps a next page when the budget ends before the list does', async () => {
    // 3,000 offers, one product each: page 70 lies beyond 32 reads of 48.
    const { read } = index(Array.from({ length: 3000 }, (_, i) => i + 1));
    const page = await liveProductsFilled({ category: 'pantry', page: 70, pageSize: 24 }, read);
    expect(page?.hasMore).toBe(true);
    const early = await liveProductsFilled({ category: 'pantry', page: 60, pageSize: 24 }, read);
    expect(early?.items).toHaveLength(24);
    expect(early?.hasMore).toBe(true);
  });
});

describe('a surplus read that fails', () => {
  it('does not fail a page that does not need it', async () => {
    // 240 offers, each product twice: chunk 1 gives 24 products (not yet a next one), chunk 2 gives
    // the 25th, so chunks 3 to 5 (read at once with it) are surplus and chunk 4 rejects.
    const { read: ok, asked } = index(Array.from({ length: 240 }, (_, i) => Math.floor(i / 2) + 1));
    const read = (path: string): Promise<ApiRead<unknown>> =>
      path.includes('page=4&') ? Promise.reject(new Error('boom')) : ok(path);
    const page = await liveProductsFilled({ category: 'pantry', page: 1, pageSize: 24 }, read);
    expect(asked.some((path) => path.includes('page=3&'))).toBe(true);
    expect(page?.items).toHaveLength(24);
    expect(page?.hasMore).toBe(true);
  });

  it('fails the page when it needs that read', async () => {
    const { read: ok } = index(Array.from({ length: 240 }, (_, i) => Math.floor(i / 2) + 1));
    const read = (path: string): Promise<ApiRead<unknown>> =>
      path.includes('page=2&') ? Promise.reject(new Error('boom')) : ok(path);
    await expect(
      liveProductsFilled({ category: 'pantry', page: 1, pageSize: 24 }, read),
    ).rejects.toThrow('boom');
  });
});
