import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { ApiRead } from '../src/storefront/api.ts';
import type * as SeoSettings from '../src/seo/seo-settings.ts';

// The category page on the live tree (categories C6): filter chips of the children shown with
// their counts and "Other {name}" on a level-3 category, the short description, the deep crumbs,
// the "Other" view (`?direct=1`) and the empty category, with the API answering from a stub.

const api = vi.hoisted(() => ({
  paths: [] as string[],
  items: [] as unknown[],
  extra: {},
  /** The request's locale, as src/i18n/request.ts answers it. */
  locale: 'en',
  /** The category tree of the asked language; null: the English one. */
  farsi: null as Record<string, unknown> | null,
  /** The answer of the listing settings route; null = refused. */
  settings: null as Record<string, unknown> | null,
}));

// The Market's panel switch (SEO settings, phase 3), the third condition of the indexing rule.
vi.mock('../src/seo/seo-settings.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof SeoSettings>();
  return {
    ...actual,
    loadSiteSeo: async () => ({ ...(await actual.loadSiteSeo()), indexing: true }),
  };
});
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'shop.example' })),
  cookies: () => Promise.resolve({ get: () => undefined }),
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve(api.locale),
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ replace: () => undefined }),
}));
// Indexing on, so a page's own noindex is what the metadata shows.
vi.mock('../src/storefront/source.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SAMPLE_DATA: false,
}));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () => ({
    apiBaseUrl: 'https://api.shop.example',
    hosts: [{ origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' }],
    clientAddressKey: null,
    imageOrigin: 'https://media.shop.example',
  }),
}));

const id = (n: number) => `0b5e1c3a-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const row = (n: number, parent: number | null, slug: string, name: string, extra = {}) => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  slug,
  name,
  inMenu: true,
  hasLiveProducts: true,
  ...extra,
});
const TREE = {
  categories: [
    row(1, null, 'meat', 'Meat', { liveProductCount: 9 }),
    row(2, 1, 'lamb', 'Lamb', { liveProductCount: 9 }),
    row(3, 2, 'lamb-chops', 'Lamb chops', {
      liveProductCount: 5,
      shortDescription: 'Loin and rib, cut to order',
    }),
    row(4, 3, 'loin', 'Loin', { liveProductCount: 2 }),
    row(5, 3, 'rib', 'Rib', { liveProductCount: 0, hasLiveProducts: false, inMenu: false }),
    row(6, 2, 'goat', 'Goat', { liveProductCount: 0, hasLiveProducts: false, inMenu: false }),
  ],
};

vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string): Promise<ApiRead<unknown>> => {
    // The page's showcase slots read their own layout (showcases phase 4): none here.
    if (path.startsWith('storefront/pages/')) return Promise.resolve({ kind: 'failed' });
    api.paths.push(path);
    if (path === 'catalog/categories?locale=fa' && api.farsi !== null)
      return Promise.resolve({ kind: 'ok', body: api.farsi });
    if (path.startsWith('catalog/categories')) return Promise.resolve({ kind: 'ok', body: TREE });
    if (path === 'settings/public/storefront-listing')
      return Promise.resolve(
        api.settings === null ? { kind: 'failed' } : { kind: 'ok', body: api.settings },
      );
    return Promise.resolve({
      kind: 'ok',
      body: { items: api.items, hasMore: false, ...api.extra },
    });
  },
}));

const { default: CategoryPage, generateMetadata } = await import('../app/(shop)/c/[slug]/page.tsx');

const props = (slug: string, query: Record<string, string> = {}) => ({
  params: Promise.resolve({ slug }),
  searchParams: Promise.resolve(query),
});
const html = async (slug: string, query: Record<string, string> = {}) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>{(await CategoryPage(props(slug, query))) as ReactElement}</StoreProvider>
    </NextIntlClientProvider>,
  );
const chipsOf = (page: string) => /<nav class="fchips"[\s\S]*?<\/nav>/u.exec(page)?.[0] ?? '';
const ITEM = {
  offerId: id(90),
  productId: id(91),
  sellerId: id(92),
  name: 'Lamb loin chops',
  shortText: null,
  categoryIds: [id(4)],
};

beforeEach(() => {
  vi.stubEnv('STOREFRONT_INDEXING', 'on');
  api.paths.length = 0;
  api.items = [ITEM];
  api.extra = {};
  api.settings = null;
  api.locale = 'en';
  api.farsi = null;
});

describe('category page on the live tree', () => {
  it('offers the children shown with their counts and "Other {name}" with its own', async () => {
    const page = await html('lamb-chops');
    const chips = chipsOf(page);

    expect(chips).toContain('href="/c/loin"');
    expect(chips).toMatch(/Loin<span class="cnt num" aria-hidden="true">2<\/span>/u);
    expect(chips).toContain('<span class="sr-only">, 2 products</span>');
    // Rib is out of the menu (no live products): no chip leads to an empty list.
    expect(chips).not.toContain('/c/rib');
    // 5 on the category, 2 of them below it: 3 directly on it.
    expect(chips).toMatch(/href="\/c\/lamb-chops\?direct=1"[^>]*>Other Lamb chops<span[^>]*>3</u);
    expect(page).toContain('<p class="cdesc" dir="auto">Loin and rib, cut to order</p>');
  });

  it('gives no "Other" chip above level 3, and none on a category with nothing directly on it', async () => {
    expect(chipsOf(await html('lamb'))).not.toContain('direct=1');
    expect(chipsOf(await html('lamb'))).toContain('href="/c/lamb-chops"');
    // Meat is level 1: its only child chip, no "Other".
    expect(chipsOf(await html('meat'))).not.toContain('Other');
  });

  it('lists only the products directly on the category in its "Other" view, out of the index', async () => {
    const page = await html('lamb-chops', { direct: '1' });

    // "All" is gone from the row; a link leads back to the plain page.
    expect(page).toContain('class="fchips-back" href="/c/lamb-chops"');
    expect(page).toContain('‹ See all Lamb chops');
    expect(api.paths.at(-1)).toBe(
      `search/products?category=${id(3)}&direct=true&page=1&pageSize=48`,
    );
    expect(chipsOf(page)).toMatch(/aria-current="page" href="\/c\/lamb-chops\?direct=1"/u);
    expect(page).not.toContain('application/ld+json');
    const meta = await generateMetadata(props('lamb-chops', { direct: '1' }));
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates?.canonical).toBe('https://shop.example/c/lamb-chops');
  });

  it('ignores `direct` on a category that has no "Other" chip', async () => {
    await html('meat', { direct: '1' });
    expect(api.paths.at(-1)).not.toContain('direct');
    expect((await generateMetadata(props('meat', { direct: '1' }))).robots).toBeUndefined();
  });

  it('says what is empty in the "Other" view and links back to the whole category', async () => {
    api.items = [];
    const page = await html('lamb-chops', { direct: '1' });

    expect(page).toContain('There are no products in Other Lamb chops yet. Check back soon.');
    expect(page).toMatch(/<a class="btn" href="\/c\/lamb-chops">See all Lamb chops<\/a>/u);
  });

  it('keeps an empty category out of the index with its message and a link to its parent', async () => {
    api.items = [];
    const page = await html('goat');
    const meta = await generateMetadata(props('goat'));

    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(page).toContain('There are no products in Goat yet. Check back soon.');
    expect(page).toMatch(/<a class="btn" href="\/c\/lamb">See all Lamb<\/a>/u);
    expect(page).not.toContain('application/ld+json');
  });

  it('gives a level-4 page the whole trail as crumbs and structured data, and no chips', async () => {
    const page = await html('loin');
    const data = JSON.parse(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/u.exec(page)![1]!,
    ) as { '@graph': { itemListElement?: { position: number; name: string }[] }[] };

    expect(chipsOf(page)).toBe('');
    expect(data['@graph'][1]!.itemListElement!.map((c) => [c.position, c.name])).toEqual([
      [1, 'Home'],
      [2, 'Meat'],
      [3, 'Lamb'],
      [4, 'Lamb chops'],
      [5, 'Loin'],
    ]);
  });
});

describe('category page with variant filters (attributes A7, variants V8)', () => {
  const VARIANT = id(93);
  const filtered = { filter: 'size:small', price: '1000..2500' };
  beforeEach(() => {
    api.items = [
      {
        ...ITEM,
        variantId: VARIANT,
        price: { from: { amount: '1299', currency: 'AUD' }, varies: true },
      },
    ];
    api.extra = {
      filters: [
        {
          code: 'size',
          name: 'Size',
          kind: 'choice',
          options: [
            { code: 'small', label: 'Small', count: 1, selected: true },
            { code: 'large', label: 'Large', count: 4, selected: false },
          ],
          bounds: null,
          picked: null,
        },
      ],
      filtered: true,
    };
  });

  it('sends the URL filters to the search and shows them with the "From" price and variant link', async () => {
    const page = await html('lamb-chops', filtered);

    expect(api.paths.at(-1)).toBe(
      `search/products?category=${id(3)}&filter=size%3Asmall&price=1000..2500&page=1&pageSize=48`,
    );
    expect(page).toContain('All filters');
    // The chips of the filters in use: the option label and the price band, each removable.
    expect(page).toContain('aria-label="Remove filter: Small"');
    expect(page).toContain('href="/c/lamb-chops?price=1000..2500"');
    expect(page).toContain('aria-label="Remove filter: A$10 to A$25"');
    expect(page).toContain('href="/c/lamb-chops?filter=size%3Asmall"');
    expect(page).toContain('From A$12.99');
    // The card opens on the variant the filter chose, at the seller of the Offer it shows (`?o=`, not the store hint `?s=`).
    expect(page).toContain(`?v=${VARIANT}&amp;o=`);
  });

  it('keeps a filtered page out of the index with the plain category as canonical', async () => {
    const page = await html('lamb-chops', filtered);
    expect(page).not.toContain('application/ld+json');
    const meta = await generateMetadata(props('lamb-chops', filtered));
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates?.canonical).toBe('https://shop.example/c/lamb-chops');
    const plain = await generateMetadata(props('lamb-chops'));
    expect(plain.robots).not.toEqual({ index: false, follow: true });
  });
});

describe('category picture and language (panel-site links PR 5)', () => {
  const PICTURE = '/catalog/category-images/AU/01990000-0000-7000-8000-0000000000aa';

  it("shows the category's own picture beside the title, and nothing new without one", async () => {
    expect(await html('lamb-chops')).not.toContain('rhead-pic');
    api.locale = 'fa-u-ca-gregory-nu-latn';
    api.farsi = {
      categories: [row(1, null, 'meat', 'گوشت', { imageUrl: `${PICTURE}/medium` })],
    };
    const page = await html('meat');
    expect(page).toContain(`<img src="https://media.shop.example${PICTURE}/thumb" alt=""`);
  });

  it("reads the tree in the buyer's language, for the names and the product list alike", async () => {
    api.locale = 'fa-u-ca-gregory-nu-latn';
    api.farsi = {
      categories: [
        row(1, null, 'meat', 'گوشت', { liveProductCount: 9, shortDescription: 'تازه' }),
        row(2, 1, 'lamb', 'Lamb', { liveProductCount: 9 }),
      ],
    };
    const page = await html('meat');

    expect(page).toContain('<h1>گوشت</h1>');
    expect(page).toContain('تازه');
    // A child with no name in the language came in English from the API.
    expect(chipsOf(page)).toContain('Lamb');
    const trees = api.paths.filter((path) => path.startsWith('catalog/categories'));
    expect(new Set(trees)).toEqual(new Set(['catalog/categories?locale=fa']));
    expect(api.paths.some((path) => path.includes(`category=${id(1)}`))).toBe(true);
  });
});

describe('category page lazy load settings', () => {
  const AUTO = { style: 'auto', pageSize: 36, autoLoads: 3, maxProducts: 240 };
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...ITEM,
      offerId: id(200 + i),
      productId: id(300 + i),
      name: `Chop ${i + 1}`,
    }));
  const cardsIn = (page: string) => (page.match(/<article/gu) ?? []).length;

  it('stays numbered, with a page of 24, when the settings cannot be read', async () => {
    api.items = many(40);
    api.extra = { hasMore: true };
    const page = await html('lamb-chops');
    expect(page).not.toContain('lm-wrap');
    expect(cardsIn(page)).toBe(24);
  });

  it('lists a batch of the set size and keeps the numbered pager in the HTML', async () => {
    api.settings = AUTO;
    api.items = many(40);
    api.extra = { hasMore: true };
    const page = await html('lamb-chops');
    expect(cardsIn(page)).toBe(36);
    expect(page).toContain('lm-wrap');
    // The numbered pager is in the markup for crawlers and for a browser without a script.
    expect(page).toMatch(/<nav class="pager[^"]*"[\s\S]*href="\/c\/lamb-chops\?page=2"/u);
  });

  it('keeps an address with ?through out of the index', async () => {
    api.settings = AUTO;
    const meta = await generateMetadata(props('lamb-chops', { through: '3' }));
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect((await generateMetadata(props('lamb-chops'))).robots).not.toEqual({
      index: false,
      follow: true,
    });
    // A page with ?through has no structured data: it is not the indexable plain page.
    expect(await html('lamb-chops', { through: '3' })).not.toContain('application/ld+json');
  });
});
