import { describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/food-names/route.ts';
import * as source from '../src/product/food-facts-source.ts';

// `/api/food-names` (assistant diet basket, stage 5): the Market's food words only. The buyer's own
// browser keeps them for five minutes; a failed read (no words) is 503 and kept by nobody.

vi.mock('next-intl/server', () => ({ getLocale: () => Promise.resolve('en') }));
vi.mock('../src/product/food-facts-source.ts', () => ({ loadFoodNames: vi.fn() }));

const names = vi.mocked(source.loadFoodNames);

describe('GET /api/food-names', () => {
  it('answers the words, kept privately by the browser for five minutes', async () => {
    names.mockResolvedValueOnce({ allergens: { milk: 'Milk' }, diets: {}, groups: {} });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, max-age=300');
    expect(response.headers.get('vary')).toBe('cookie');
    expect(await response.json()).toEqual({ allergens: { milk: 'Milk' }, diets: {}, groups: {} });
  });

  it('answers a read with no words as 503 that nobody keeps', async () => {
    names.mockResolvedValueOnce({ allergens: {}, diets: {} });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
