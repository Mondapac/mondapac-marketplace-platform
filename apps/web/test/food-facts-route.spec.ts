import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/food-facts/route.ts';
import * as source from '../src/product/food-facts-source.ts';

// `/api/food-facts` (diet and allergen plan, DA4 cart warning): public, no session, no-store; the
// Offer ids are checked before any read; a failed read is 503; words only while food data shows.

vi.mock('next-intl/server', () => ({ getLocale: () => Promise.resolve('en') }));
vi.mock('../src/product/food-facts-source.ts', () => ({
  loadOffersFood: vi.fn(),
  loadFoodNames: vi.fn(() =>
    Promise.resolve({ allergens: { milk: 'Milk' }, diets: {}, groups: {} }),
  ),
}));

const facts = vi.mocked(source.loadOffersFood);
const names = vi.mocked(source.loadFoodNames);
const call = (ids: string) =>
  GET(new Request(`http://shop.test/api/food-facts?offerIds=${encodeURIComponent(ids)}`));
const O1 = '01890000-0000-7000-8000-000000000001';

beforeEach(() => {
  facts.mockReset();
  names.mockClear();
});

describe('GET /api/food-facts', () => {
  it('refuses a missing, malformed or too long list with 400 and reads nothing', async () => {
    for (const ids of [
      '',
      'a b',
      '../cart',
      Array.from({ length: 51 }, (_, i) => `o${i}`).join(','),
    ]) {
      const response = await call(ids);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(facts).not.toHaveBeenCalled();
  });

  it('takes upper case ids and sample keys with a seller', async () => {
    facts.mockResolvedValueOnce({ shown: true, offers: [], products: [] });
    const response = await call(`${O1.toUpperCase()},whole-chicken:logan-road`);
    expect(response.status).toBe(200);
    expect(facts).toHaveBeenCalledWith([O1.toUpperCase(), 'whole-chicken:logan-road']);
  });

  it('answers the facts and the words, each Offer asked once', async () => {
    facts.mockResolvedValueOnce({ shown: true, offers: [], products: [] });
    const response = await call(`${O1},${O1},whole-chicken:logan-road`);
    expect(facts).toHaveBeenCalledWith([O1, 'whole-chicken:logan-road']);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      facts: { shown: true, offers: [], products: [] },
      names: { allergens: { milk: 'Milk' }, diets: {}, groups: {} },
    });
  });

  it('reads no words while the Market hides food data', async () => {
    facts.mockResolvedValueOnce({ shown: false });
    const response = await call(O1);
    expect(await response.json()).toEqual({ facts: { shown: false }, names: null });
    expect(names).not.toHaveBeenCalled();
  });

  it('answers 503 when the read failed', async () => {
    facts.mockResolvedValueOnce(null);
    const response = await call(O1);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'catalog.unavailable' });
  });
});
