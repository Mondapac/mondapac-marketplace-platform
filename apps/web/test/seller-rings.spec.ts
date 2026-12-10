import { describe, expect, it, vi } from 'vitest';
import { withSellerRings } from '../src/storefront/seller-rings.ts';
import type { ProductDetail, ProductOffer } from '../src/storefront/types.ts';

const RINGS = { satisfaction: 96, onTime: 98, asDescribed: 99, count: 214 };
const offer = (id: string): ProductOffer => ({
  id: `o-${id}`,
  seller: { id, name: `Store ${id}`, certificates: [] },
  price: { amount: 100, currency: 'AUD' },
  certifications: [],
});
const detail = (): ProductDetail =>
  ({
    offers: [offer('a'), offer('b')],
    variants: [
      { id: 'v1', inStock: true, offers: [offer('a')] },
      { id: 'v2', inStock: true, offers: [offer('b'), offer('a')] },
    ],
  }) as unknown as ProductDetail;

describe('withSellerRings', () => {
  it("puts each seller's ratings on its offers and variants, one read per seller", async () => {
    const load = vi.fn((id: string) => Promise.resolve(id === 'a' ? RINGS : null));
    const out = await withSellerRings(detail(), load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(out.offers[0]?.seller.ratings).toEqual(RINGS);
    expect(out.offers[1]?.seller.ratings).toBeUndefined();
    expect(out.variants?.[1]?.offers[1]?.seller.ratings).toEqual(RINGS);
  });

  it('shows no ratings when a read fails or finds none, and never throws', async () => {
    const input = detail();
    const failing = await withSellerRings(input, () => Promise.reject(new Error('down')));
    expect(failing).toBe(input);
    const none = await withSellerRings(input, () => Promise.resolve(null));
    expect(none).toBe(input);
  });
});
