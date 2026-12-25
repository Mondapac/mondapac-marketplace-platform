import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_LISTING_SETTINGS } from '../src/catalog/listing-settings.ts';

// The server action behind Load more: the page size must be one the setting allows and the page
// stays within the setting's cap, read fresh on every call.

const state = vi.hoisted(() => ({
  settings: null as Record<string, unknown> | null,
  calls: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('../src/catalog/listing-settings-source.ts', () => ({
  loadListingSettings: () => Promise.resolve(state.settings),
}));
vi.mock('../src/storefront/catalog.ts', () => ({
  findProducts: (query: unknown) => {
    state.calls.push(query);
    return Promise.resolve({ items: [], page: 2, pageSize: 24, hasMore: false });
  },
}));

vi.mock('../src/storefront/source.ts', () => ({
  loadMoreBrandProducts: (...args: unknown[]) => {
    state.calls.push({ brand: args });
    return Promise.resolve({ items: [], page: 2, pageSize: 24, hasMore: false });
  },
  loadMoreStoreProducts: (...args: unknown[]) => {
    state.calls.push({ store: args });
    return Promise.resolve({ items: [], page: 2, pageSize: 24, hasMore: false });
  },
  loadMoreOffers: (...args: unknown[]) => {
    state.calls.push({ offers: args });
    return Promise.resolve({ items: [], page: 2, pageSize: 24, hasMore: false });
  },
}));

const { loadMoreProducts } = await import('../src/catalog/load-more.ts');
const ask = (page: number, pageSize: number) =>
  loadMoreProducts({ scope: { category: 'pantry' }, query: '', page, pageSize });

beforeEach(() => {
  state.settings = { style: 'auto', pageSize: 24, autoLoads: 3, maxProducts: 240 };
  state.calls.length = 0;
});

describe('loadMoreProducts bounds', () => {
  it('answers up to the last page the cap allows and refuses the next', async () => {
    // 240 products of 24: page 10 is the last.
    expect(await ask(10, 24)).not.toBeNull();
    expect(await ask(11, 24)).toBeNull();
    expect(await ask(101, 24)).toBeNull();
  });

  it('works the cap out from the size it is asked for', async () => {
    expect(await ask(20, 12)).not.toBeNull();
    expect(await ask(21, 12)).toBeNull();
    expect(await ask(4, 60)).not.toBeNull();
    expect(await ask(5, 60)).toBeNull();
  });

  it('follows a changed setting at once', async () => {
    state.settings = { ...state.settings, maxProducts: 96 };
    expect(await ask(5, 24)).toBeNull();
    expect(await ask(4, 24)).not.toBeNull();
  });

  it('passes the asked size to the listing read', async () => {
    await ask(2, 36);
    expect(state.calls[0]).toMatchObject({ page: 2, pageSize: 36 });
    expect(FALLBACK_LISTING_SETTINGS.style).toBe('numbered');
  });
});

describe('loadMoreProducts for the brand, store and offers lists', () => {
  const askScope = (scope: object, page = 2, pageSize = 24) =>
    loadMoreProducts({ scope, query: 'all=1', page, pageSize });

  it('reads a brand, a store and the offers by their own scope', async () => {
    expect(await askScope({ brand: 'acme' })).not.toBeNull();
    expect(await askScope({ store: 'kedron-farms' }, 3, 36)).not.toBeNull();
    expect(await askScope({ offers: true })).not.toBeNull();
    expect(state.calls).toEqual([
      { brand: ['acme', 2, 24] },
      { store: ['kedron-farms', 3, 36] },
      { offers: [2, 24, {}] },
    ]);
  });

  it('keeps the filters of the Offers page, and drops a value that is no filter', async () => {
    const scope = { offers: true };
    const query = 'category=meat&area=north&store=Not%20A%20Slug&sort=name';
    expect(await loadMoreProducts({ scope, query, page: 2, pageSize: 24 })).not.toBeNull();
    expect(state.calls).toEqual([{ offers: [2, 24, { category: 'meat', area: 'north' }] }]);
  });

  it('keeps the same cap and size bounds as a category', async () => {
    expect(await askScope({ brand: 'acme' }, 11)).toBeNull();
    expect(await askScope({ offers: true }, 2, 25)).toBeNull();
    expect(state.calls).toEqual([]);
  });

  it('refuses a scope that names two lists, or a list with search words or a category', async () => {
    expect(await askScope({ brand: 'acme', store: 'kedron-farms' })).toBeNull();
    expect(await askScope({ brand: 'acme', category: 'pantry' })).toBeNull();
    expect(await askScope({ offers: true, q: 'rice' })).toBeNull();
    expect(await askScope({ brand: 5 })).toBeNull();
    expect(await askScope({ offers: false })).toBeNull();
    expect(state.calls).toEqual([]);
  });
});
