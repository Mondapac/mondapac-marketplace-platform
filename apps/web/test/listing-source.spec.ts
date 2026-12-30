import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';
import { liveCategory, liveProducts } from '../src/storefront/listing-source.ts';

const MEAT = '0b5e1c3a-0000-4000-8000-000000000001';
const LAMB = '0b5e1c3a-0000-4000-8000-000000000002';
const OFFER = '0b5e1c3a-0000-4000-8000-0000000000a1';
const SELLER = '0b5e1c3a-0000-4000-8000-0000000000b1';
const P1 = '0b5e1c3a-0000-4000-8000-0000000000c1';
const P2 = '0b5e1c3a-0000-4000-8000-0000000000c2';

const CHOPS = '0b5e1c3a-0000-4000-8000-0000000000c0';
const TREE = {
  locale: 'en',
  categories: [
    { id: MEAT, parentId: null, slug: 'meat', name: 'Meat', depth: 0, position: 0 },
    { id: LAMB, parentId: MEAT, slug: 'lamb', name: 'Lamb', depth: 1, position: 0 },
  ],
};

const item = (productId: string, name: unknown, categoryIds: unknown = [LAMB]) => ({
  offerId: OFFER,
  productId,
  sellerId: SELLER,
  name,
  shortText: null,
  categoryIds,
});

/** A reader that answers the tree and the search body, recording the paths it was asked. */
function reader(search: ApiRead<unknown>, tree: ApiRead<unknown> = { kind: 'ok', body: TREE }) {
  const paths: string[] = [];
  const read = (path: string): Promise<ApiRead<unknown>> => {
    paths.push(path);
    return Promise.resolve(path === 'catalog/categories' ? tree : search);
  };
  return { read, paths };
}

const PAGE = {
  items: [
    item(P1, 'Lamb shoulder, 1 kg'),
    item(P1, 'Lamb shoulder, 1 kg (second offer)'),
    item(P2, '   '),
    item(P2, 'Lamb cutlets', 'not-a-list'),
    { name: 'No ids' },
    'junk',
  ],
  page: 2,
  pageSize: 12,
  hasMore: true,
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('category of a URL', () => {
  it('is undefined with the API off, null for an unknown slug, else the tree node', async () => {
    const off = () => Promise.resolve<ApiRead<unknown>>({ kind: 'off' });
    expect(await liveCategory('meat', undefined, off)).toBeUndefined();
    const { read } = reader({ kind: 'off' });
    expect(await liveCategory('nope', undefined, read)).toBeNull();
    expect(await liveCategory('meat', 'beef', read)).toBeNull();
    expect(await liveCategory('meat', undefined, read)).toEqual({
      category: {
        code: 'meat',
        name: 'Meat',
        shortName: 'Meat',
        children: [{ code: 'lamb', name: 'Lamb' }],
        page: { trail: [], depth: 0 },
      },
    });
    expect((await liveCategory('meat', 'lamb', read))?.child).toEqual({
      code: 'lamb',
      name: 'Lamb',
    });
  });

  it('gives a deep category its trail, depth, short description, SEO and live flag', async () => {
    const tree: ApiRead<unknown> = {
      kind: 'ok',
      body: {
        categories: [
          ...TREE.categories,
          {
            id: CHOPS,
            parentId: LAMB,
            slug: 'chops',
            name: 'Chops',
            shortDescription: 'Loin and rib',
            seo: { title: 'Lamb chops', noindex: false },
            hasLiveProducts: false,
            inMenu: false,
          },
        ],
      },
    };
    const { read } = reader({ kind: 'off' }, tree);

    expect((await liveCategory('chops', undefined, read))?.category.page).toEqual({
      trail: [
        { code: 'meat', name: 'Meat' },
        { code: 'lamb', name: 'Lamb' },
      ],
      depth: 2,
      shortDescription: 'Loin and rib',
      seo: { title: 'Lamb chops', noindex: false },
      hasLiveProducts: false,
    });
  });

  it('throws when the tree cannot be read, so the page shows its error state', async () => {
    await expect(
      liveCategory(
        'meat',
        undefined,
        reader({ kind: 'off' }, { kind: 'failed', status: 500 }).read,
      ),
    ).rejects.toThrow('category tree');
    await expect(
      liveCategory('meat', undefined, reader({ kind: 'off' }, { kind: 'ok', body: 'x' }).read),
    ).rejects.toThrow('category tree');
  });
});

describe('products of a listing', () => {
  it('asks the route for the category id, the page and the page size and nothing else', async () => {
    const { read, paths } = reader({ kind: 'ok', body: PAGE });
    await liveProducts({ category: 'meat', subcategory: 'lamb', page: 2, pageSize: 12 }, read);
    expect(paths.at(-1)).toBe(`search/products?category=${LAMB}&page=2&pageSize=12`);
    await liveProducts({ category: 'meat', page: 1, pageSize: 12 }, read);
    expect(paths.at(-1)).toBe(`search/products?category=${MEAT}&page=1&pageSize=12`);
    await liveProducts({ q: 'lamb & rice', page: 1, pageSize: 12 }, read);
    expect(paths.at(-1)).toBe('search/products?q=lamb+%26+rice&page=1&pageSize=12');
  });

  it('turns items into cards without a price, seller name, seal or add button, keeping the seller id', async () => {
    const { read } = reader({ kind: 'ok', body: PAGE });
    const page = await liveProducts({ q: 'lamb', page: 2, pageSize: 12 }, read);
    expect(page?.hasMore).toBe(true);
    // The repeat of P1, the blank name and the non-objects are dropped; a bad category list
    // only loses the illustration. A card carries its department (lamb is under meat).
    expect(page?.items).toEqual([
      {
        id: P1,
        name: 'Lamb shoulder, 1 kg',
        sellerName: '',
        sellerId: SELLER,
        category: 'meat',
        certifications: [],
      },
      {
        id: P2,
        name: 'Lamb cutlets',
        sellerName: '',
        sellerId: SELLER,
        category: '',
        certifications: [],
      },
    ]);
    expect(page?.items.some((card) => 'price' in card)).toBe(false);
  });

  it('gives the card its sell unit only when the API names exactly one', async () => {
    const V = '0b5e1c3a-0000-4000-8000-0000000000d1';
    const priced = { price: { from: { amount: '2290', currency: 'AUD' }, varies: false } };
    const { read } = reader({
      kind: 'ok',
      body: {
        items: [
          { ...item(P1, 'One unit'), ...priced, variantId: null, cartVariantId: V },
          { ...item(P2, 'Several units'), ...priced, variantId: null, cartVariantId: null },
        ],
        hasMore: false,
      },
    });
    const page = await liveProducts({ q: 'lamb', page: 1, pageSize: 12 }, read);
    expect(page?.items[0]?.unit).toEqual({ offerId: OFFER, variantId: V });
    expect(page?.items[1]?.unit).toBeUndefined();
  });

  it('gives a result card the seller name, the seals and "Only N left" of its cart unit', async () => {
    const V = '0b5e1c3a-0000-4000-8000-0000000000d1';
    const { read } = reader({
      kind: 'ok',
      body: {
        items: [
          {
            ...item(P1, 'Lamb shoulder'),
            price: { from: { amount: '2290', currency: 'AUD' }, varies: false },
            variantId: null,
            cartVariantId: V,
            sellerName: 'Kedron Farms',
            badges: [{ typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal' }],
            onlyLeft: 2,
          },
        ],
        hasMore: false,
      },
    });
    const page = await liveProducts({ q: 'lamb', page: 1, pageSize: 12 }, read);
    expect(page?.items[0]).toMatchObject({
      sellerName: 'Kedron Farms',
      certifications: [{ type: 'halal', label: 'Halal', artwork: 'halal' }],
      lowStock: 2,
      unit: { offerId: OFFER, variantId: V },
    });
  });

  it('drops an item whose product id is not a UUID, since the card links to it', async () => {
    const body = {
      items: [
        item('../../account', 'Path'),
        item('p1', 'Short id'),
        item(`${P1}/x`, 'Suffixed'),
        { ...item(P1, 'Number'), productId: 7 },
        item(P2, 'Lamb cutlets'),
      ],
      hasMore: false,
    };
    const page = await liveProducts(
      { q: 'lamb', page: 1, pageSize: 12 },
      reader({ kind: 'ok', body }).read,
    );
    expect(page?.items.map((card) => card.id)).toEqual([P2]);
  });

  it('matches nothing for a category the tree does not have, without reading products', async () => {
    const { read, paths } = reader({ kind: 'ok', body: PAGE });
    expect(await liveProducts({ category: 'nope', page: 1, pageSize: 12 }, read)).toEqual({
      items: [],
      hasMore: false,
      filters: [],
    });
    expect(paths).toEqual(['catalog/categories']);
  });

  it('is undefined with the API off and throws on an outage or a bad body', async () => {
    const off = () => Promise.resolve<ApiRead<unknown>>({ kind: 'off' });
    expect(await liveProducts({ q: 'lamb', page: 1, pageSize: 12 }, off)).toBeUndefined();
    for (const search of [
      { kind: 'failed', status: 500 },
      { kind: 'failed' },
      { kind: 'ok', body: null },
      { kind: 'ok', body: { items: 'x', hasMore: false } },
      { kind: 'ok', body: { items: [], hasMore: 'no' } },
    ] as const) {
      await expect(
        liveProducts({ q: 'lamb', page: 1, pageSize: 12 }, reader(search).read),
      ).rejects.toThrow('product search');
    }
  });
});

describe('variant filters, prices and GTIN of a listing (variants V8)', () => {
  const V1 = '0b5e1c3a-0000-4000-8000-0000000000d1';
  const priced = {
    ...item(P1, 'Lamb chops'),
    variantId: V1,
    price: { from: { amount: '1299', currency: 'AUD' }, varies: true },
  };
  const exact = { ...item(P2, 'Lamb mince'), variantId: null, price: null };
  const BODY = {
    items: [priced, exact],
    page: 1,
    pageSize: 12,
    hasMore: false,
    filters: [
      {
        code: 'size',
        name: 'Size',
        kind: 'choice',
        options: [
          { code: 'small', label: 'Small', count: 3, selected: true },
          { code: 'BAD CODE', label: 'Bad', count: 1, selected: false },
          { code: 'large', label: 'Large', count: null, selected: false },
        ],
        bounds: null,
        picked: null,
      },
      { code: 'weight', name: 'Weight', kind: 'range', options: [], bounds: null, picked: null },
      {
        code: 'organic',
        name: 'Organic',
        kind: 'toggle',
        options: [{ code: 'true', label: 'Yes', count: 2, selected: false }],
      },
    ],
    filtered: true,
    exactMatch: { productId: P1, variantId: V1 },
  };

  it('sends the filters in the API words and reads the price, the variant and the groups', async () => {
    const { read, paths } = reader({ kind: 'ok', body: BODY });
    const page = await liveProducts(
      {
        category: 'lamb',
        filters: {
          choices: [{ attr: 'size', values: ['large', 'small'] }],
          price: { min: 1000, max: 2500 },
        },
        page: 1,
        pageSize: 12,
      },
      read,
    );
    const asked = new URLSearchParams(paths[1]?.split('?')[1]);
    expect(asked.getAll('filter')).toEqual(['size:large,small']);
    expect(asked.get('price')).toBe('1000..2500');
    expect(page?.items[0]).toMatchObject({
      id: P1,
      price: { amount: 1299, currency: 'AUD' },
      priceFrom: true,
      variantId: V1,
    });
    expect(page?.items[1]).not.toHaveProperty('price');
    expect(page?.items[1]).not.toHaveProperty('variantId');
    // A range has no control on the page; a malformed option code is dropped.
    expect(page?.filters).toEqual([
      {
        code: 'size',
        name: 'Size',
        kind: 'choice',
        options: [
          { code: 'small', label: 'Small', count: 3, selected: true },
          { code: 'large', label: 'Large', count: null, selected: false },
        ],
      },
      {
        code: 'organic',
        name: 'Organic',
        kind: 'toggle',
        options: [{ code: 'true', label: 'Yes', count: 2, selected: false }],
      },
    ]);
    expect(page?.exactMatch).toEqual({ productId: P1, variantId: V1 });
  });

  it('keeps a single price without "From" and ignores a variant id that is not a UUID', async () => {
    const body = {
      ...BODY,
      items: [
        {
          ...priced,
          variantId: 'not-a-uuid',
          price: { from: { amount: '500', currency: 'NZD' }, varies: false },
        },
      ],
      exactMatch: { productId: 'x', variantId: V1 },
    };
    const page = await liveProducts(
      { q: 'lamb', page: 1, pageSize: 12 },
      reader({ kind: 'ok', body }).read,
    );
    expect(page?.items[0]).toMatchObject({ price: { amount: 500, currency: 'NZD' } });
    expect(page?.items[0]).not.toHaveProperty('priceFrom');
    expect(page?.items[0]).not.toHaveProperty('variantId');
    expect(page?.exactMatch).toBeUndefined();
  });
});

describe("the buyer's language", () => {
  it('goes with the search read, so the filters are named in it; the filter codes do not change', async () => {
    const paths: string[] = [];
    const read = (path: string): Promise<ApiRead<unknown>> => {
      paths.push(path);
      return Promise.resolve({ kind: 'ok', body: path.startsWith('catalog/') ? TREE : PAGE });
    };
    const filters = {
      choices: [{ attr: 'country-of-origin', values: ['au'] }],
      price: null,
    };
    const query = { q: 'lamb', filters, page: 1, pageSize: 12 };
    await liveProducts({ ...query, language: 'en' }, read);
    await liveProducts({ ...query, language: 'fa-u-ca-gregory-nu-latn' }, read);

    const [english, persian] = paths.filter((path) => path.startsWith('search/'));
    expect(english).not.toContain('language');
    expect(persian).toBe(`${english}&language=fa`);
  });
});
