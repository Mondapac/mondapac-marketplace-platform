import { describe, expect, it } from 'vitest';
import { walkPage, type WalkChunk } from '../src/storefront/product-walk.ts';
import type { ShelfCard } from '../src/storefront/types.ts';

// A listing that loaded more holds several pages as one list: `span` pages from `page`.

const card = (n: number): ShelfCard => ({
  id: `p${n}`,
  name: `Product ${n}`,
  category: 'pantry',
  sellerName: 'Seller',
  certifications: [],
  price: { amount: 100, currency: 'AUD' },
});

/** A route of `total` cards served in chunks of 10. */
const route =
  (total: number) =>
  (apiPage: number): Promise<WalkChunk | undefined> => {
    const from = (apiPage - 1) * 10;
    const cards = Array.from({ length: Math.max(0, Math.min(10, total - from)) }, (_, i) =>
      card(from + i + 1),
    );
    return Promise.resolve({ cards, hasMore: total > from + 10 });
  };

describe('walkPage span', () => {
  it('cuts one page by default', async () => {
    const walked = await walkPage(route(100), 2, 12);
    expect(walked?.items.map((c) => c.id)[0]).toBe('p13');
    expect(walked?.items).toHaveLength(12);
    expect(walked?.hasMore).toBe(true);
  });

  it('cuts several pages as one list', async () => {
    const walked = await walkPage(route(100), 2, 12, 3);
    expect(walked?.items).toHaveLength(36);
    expect(walked?.items[0]?.id).toBe('p13');
    expect(walked?.items.at(-1)?.id).toBe('p48');
    expect(walked?.hasMore).toBe(true);
  });

  it('ends the list where the route ends, with no more to load', async () => {
    const walked = await walkPage(route(30), 1, 12, 3);
    expect(walked?.items).toHaveLength(30);
    expect(walked?.hasMore).toBe(false);
  });
});
