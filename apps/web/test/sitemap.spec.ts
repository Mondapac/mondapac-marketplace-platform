import { resolveRobots } from 'next/dist/build/webpack/loaders/metadata/resolve-route-data.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';
import { productHref } from '../src/storefront/links.ts';
import type * as SeoSettings from '../src/seo/seo-settings.ts';

// The request's Host header and what the API answers per path.
const request = vi.hoisted(
  (): {
    host: string | null;
    sampleData: boolean;
    imageOrigin: string | null;
    api: (path: string) => unknown;
  } => ({
    host: 'shop.example',
    sampleData: false,
    imageOrigin: null,
    api: () => ({ kind: 'failed' }),
  }),
);

// The Market's panel switch (SEO settings, phase 3), the third condition of the indexing rule.
const panel = vi.hoisted(() => ({ indexing: true }));
vi.mock('../src/seo/seo-settings.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof SeoSettings>();
  return {
    ...actual,
    loadSiteSeo: async () => ({ ...(await actual.loadSiteSeo()), indexing: panel.indexing }),
    readSiteSeoWith: async (...args: Parameters<typeof actual.readSiteSeoWith>) => ({
      ...(await actual.readSiteSeoWith(...args)),
      indexing: panel.indexing,
    }),
  };
});
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers(request.host === null ? {} : { host: request.host })),
}));
vi.mock('../src/storefront/source.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  get SAMPLE_DATA() {
    return request.sampleData;
  },
}));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () => ({
    apiBaseUrl: 'https://api.shop.example',
    hosts: [
      { origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' },
      { origin: 'https://nz.example', host: 'nz.example', marketId: 'NZ' },
    ],
    clientAddressKey: null,
    imageOrigin: request.imageOrigin,
  }),
}));
vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string) => Promise.resolve(request.api(path) as ApiRead<unknown>),
}));

vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getTranslations: ({ namespace }: { namespace: 'store' }) =>
      Promise.resolve(createTranslator({ locale: 'en', messages, namespace })),
  };
});

const { default: robots } = await import('../app/robots.ts');
const { GET: feedRoute } = await import('../app/(shop)/blog/rss.xml/route.ts');
const { clearSitemapCache, CACHE_MS } = await import('../src/seo/sitemap.ts');
const { GET: indexRoute } = await import('../app/sitemap.xml/route.ts');
const { GET: childRoute } = await import('../app/sitemaps/[name]/route.ts');

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// The C6a flags decide: shown in the menu (switch on, live products, parent shown) and not noindex.
const shown = { inMenu: true, hasLiveProducts: true };
const TREE = {
  categories: [
    { id: id(1), parentId: null, slug: 'meat', name: 'Meat', ...shown },
    {
      id: id(2),
      parentId: null,
      slug: 'empty-top',
      name: 'Empty top',
      inMenu: false,
      hasLiveProducts: false,
    },
    { id: id(3), parentId: id(1), slug: 'lamb', name: 'Lamb', ...shown },
    { id: id(5), parentId: id(3), slug: 'lamb-chops', name: 'Lamb chops', ...shown },
    {
      id: id(4),
      parentId: id(1),
      slug: 'empty-sub',
      name: 'Empty sub',
      inMenu: false,
      hasLiveProducts: false,
    },
    // Has products, but the admin switched it out of the menu.
    {
      id: id(6),
      parentId: id(1),
      slug: 'off-menu',
      name: 'Off menu',
      inMenu: false,
      hasLiveProducts: true,
    },
    // Shown, but the admin asked search engines to leave it out.
    {
      id: id(7),
      parentId: id(1),
      slug: 'no-index',
      name: 'No index',
      ...shown,
      seo: { noindex: true },
    },
  ],
};
const item = (n: number) => ({ productId: id(1000 + n), name: `Product ${n}`, offers: [] });

/** The API: the tree, plus `search/products` answering `pages` pages of `perPage` items. */
function serve(options: { pages?: number; perPage?: number; emptyCategories?: string[] } = {}) {
  const { pages = 1, perPage = 2, emptyCategories = [id(2), id(4)] } = options;
  const reads: string[] = [];
  request.api = (path) => {
    reads.push(path);
    if (path === 'catalog/categories') return { kind: 'ok', body: TREE };
    const params = new URLSearchParams(path.split('?')[1]);
    const category = params.get('category');
    if (category !== null && emptyCategories.includes(category))
      return { kind: 'ok', body: { items: [], hasMore: false } };
    const page = Number(params.get('page'));
    const items =
      page <= pages ? Array.from({ length: perPage }, (_, i) => item(page * 100 + i)) : [];
    return { kind: 'ok', body: { items, hasMore: page < pages } };
  };
  return reads;
}

const locs = async (response: Response): Promise<string[]> =>
  [...(await response.text()).matchAll(/<loc>([^<]*)<\/loc>/gu)].map((m) => m[1] ?? '');

beforeEach(() => {
  clearSitemapCache();
  vi.stubEnv('STOREFRONT_INDEXING', 'on');
  request.host = 'shop.example';
  request.sampleData = false;
  request.imageOrigin = null;
  request.api = () => ({ kind: 'failed' });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('robots.txt with indexing on', () => {
  const body = async (): Promise<string> => resolveRobots(await robots());

  it('blocks private pages and filter or sort URLs, and names the sitemap of the host', async () => {
    const text = await body();
    for (const path of ['/search', '/cart', '/checkout', '/account'])
      for (const rule of [`${path}$`, `${path}/`, `${path}?`])
        expect(text).toContain(`Disallow: ${rule}\n`);
    expect(text).not.toMatch(/^Disallow: \/(search|cart|checkout|account)\n/mu);
    for (const name of ['sort', 'special', 'sameday', 'low', 'cert', 'seller', 'price', 'new'])
      expect(text).toContain(`Disallow: /*?${name}=\n`);
    expect(text).toContain('Disallow: /*&sort=\n');
    expect(text).toContain('Sitemap: https://shop.example/sitemap.xml');
  });

  it('keeps paged listings crawlable', async () => {
    expect(await body()).not.toMatch(/page/u);
  });

  it('never disallows the whole site', async () => {
    expect(await body()).not.toMatch(/^Disallow: \/$/mu);
  });

  it('gives an unknown host no Sitemap line', async () => {
    request.host = 'unknown.example';
    const text = await body();
    expect(text).not.toContain('Sitemap:');
    expect(text).toContain('Disallow: /search');
  });

  it.each(['shop.example:8443', 'shop.example<x>', 'shop.example evil', ''])(
    'gives the Host %j no Sitemap line',
    async (host) => {
      request.host = host;
      expect(await body()).not.toContain('Sitemap:');
    },
  );

  it.each(['SHOP.example', 'shop.example.'])(
    'names the configured origin, not the typed Host %j',
    async (host) => {
      request.host = host;
      expect(await body()).toContain('Sitemap: https://shop.example/sitemap.xml');
    },
  );

  it('gives a host of another Market no Sitemap line', async () => {
    request.host = 'nz.example';
    expect(await body()).not.toContain('Sitemap:');
  });

  it('adds no rule and no Sitemap line while indexing is off', async () => {
    vi.stubEnv('STOREFRONT_INDEXING', 'off');
    expect(await body()).toBe('User-Agent: *\nAllow: /\n\n');
  });

  it('adds no rule while the storefront runs on sample data', async () => {
    request.sampleData = true;
    expect(await body()).toBe('User-Agent: *\nAllow: /\n\n');
  });
});

describe('sitemap answers', () => {
  const child = (name: string) =>
    childRoute(new Request('https://shop.example/'), {
      params: Promise.resolve({ name }),
    });

  it('is 404 while indexing is off', async () => {
    serve();
    vi.stubEnv('STOREFRONT_INDEXING', 'off');
    expect((await indexRoute()).status).toBe(404);
    expect((await child('pages.xml')).status).toBe(404);
  });

  it('is 404 on sample data', async () => {
    serve();
    request.sampleData = true;
    expect((await indexRoute()).status).toBe(404);
  });

  it('is 404 for an unknown host and for another Market', async () => {
    serve();
    for (const host of ['unknown.example', 'nz.example', null]) {
      request.host = host;
      expect((await indexRoute()).status).toBe(404);
      expect((await child('categories.xml')).status).toBe(404);
    }
  });

  it('is 503 when a read fails, never an empty sitemap', async () => {
    request.api = () => ({ kind: 'failed', status: 500 });
    expect((await indexRoute()).status).toBe(503);
    expect((await child('categories.xml')).status).toBe(503);
    expect((await child('products-1.xml')).status).toBe(503);
  });

  it('is 503 when the product search fails after the tree is read', async () => {
    request.api = (path) =>
      path === 'catalog/categories' ? { kind: 'ok', body: TREE } : { kind: 'failed' };
    expect((await indexRoute()).status).toBe(503);
  });

  it('is 404 for a child that does not exist', async () => {
    serve();
    for (const name of ['nope.xml', 'products-0.xml', 'products-6.xml', 'products-1', '..%2Fx.xml'])
      expect((await child(name)).status).toBe(404);
  });

  it('is XML that nobody caches', async () => {
    serve();
    const response = await indexRoute();
    expect(response.headers.get('content-type')).toContain('application/xml');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('sitemap index', () => {
  it('lists the pages, the categories and the product children that have products', async () => {
    serve({ pages: 1 });
    expect(await locs(await indexRoute())).toEqual([
      'https://shop.example/sitemaps/pages.xml',
      'https://shop.example/sitemaps/categories.xml',
      'https://shop.example/sitemaps/products-1.xml',
    ]);
  });

  it('lists no product child while there are no products', async () => {
    serve({ pages: 0 });
    expect(await locs(await indexRoute())).toHaveLength(2);
  });

  it('lists a second product child once the first is full', async () => {
    serve({ pages: 21 });
    expect((await locs(await indexRoute())).slice(2)).toEqual([
      'https://shop.example/sitemaps/products-1.xml',
      'https://shop.example/sitemaps/products-2.xml',
    ]);
  });
});

describe('sitemap children', () => {
  const child = (name: string) =>
    childRoute(new Request('https://shop.example/'), {
      params: Promise.resolve({ name }),
    });

  it('lists the home page and the sellers list, and no private page', async () => {
    serve();
    const urls = await locs(await child('pages.xml'));
    expect(urls).toEqual(['https://shop.example/', 'https://shop.example/sellers']);
  });

  it('lists shown categories with products at any depth, one segment each, and never an empty one', async () => {
    serve();
    expect(await locs(await child('categories.xml'))).toEqual([
      'https://shop.example/c/meat',
      'https://shop.example/c/lamb',
      'https://shop.example/c/lamb-chops',
    ]);
  });

  it('reads the category tree once for the whole child', async () => {
    const reads = serve();
    await child('categories.xml');
    expect(reads.filter((path) => path === 'catalog/categories')).toHaveLength(1);
  });

  it('lists products by their card link, once each, on the request origin', async () => {
    serve({ pages: 2, perPage: 2 });
    const urls = await locs(await child('products-1.xml'));
    expect(urls).toHaveLength(4);
    expect(urls.every((url) => url.startsWith('https://shop.example/p/'))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('lists the descriptive path /p/<name>-<id>, the same as the product card link', async () => {
    serve({ pages: 1, perPage: 2 });
    const urls = await locs(await child('products-1.xml'));
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      const match =
        /^https:\/\/shop\.example\/p\/product-(\d+)-(0{8}-0000-4000-8000-\d{12})$/u.exec(url);
      expect(match).not.toBeNull();
      // The name part is the product's name as the search read gives it.
      expect(url).toBe(`https://shop.example${productHref(match![2]!, `Product ${match![1]!}`)}`);
    }
  });

  it('stops paging at hasMore false', async () => {
    const reads = serve({ pages: 3 });
    await child('products-1.xml');
    expect(reads.filter((path) => path.startsWith('search/products'))).toHaveLength(3);
  });

  it('lists no search, cart, checkout, account, filtered or seller URL', async () => {
    serve({ pages: 2 });
    const urls = [
      ...(await locs(await child('pages.xml'))),
      ...(await locs(await child('categories.xml'))),
      ...(await locs(await child('products-1.xml'))),
    ];
    for (const url of urls) {
      expect(url).not.toMatch(/\/(search|cart|checkout|account|l)(\/|$)|\/s\/|[?&]/u);
    }
    expect(urls.some((url) => /\/sellers$/u.test(url))).toBe(true);
  });

  it('stops at the cap, with one log line that points to package 4B', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const reads = serve({ pages: 500, perPage: 1 });
    const urls = await locs(await child('products-5.xml'));
    expect(urls).toHaveLength(20);
    expect(reads.filter((path) => path.startsWith('search/products')).at(-1)).toContain('page=100');
    const caps = log.mock.calls.filter(([line]) => String(line).includes('sitemap-product-cap'));
    expect(caps).toHaveLength(1);
  });

  it('logs nothing when the catalogue ends before the cap', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    serve({ pages: 3 });
    await child('products-1.xml');
    expect(
      log.mock.calls.filter(([line]) => String(line).includes('sitemap-product-cap')),
    ).toHaveLength(0);
  });

  it('escapes what it prints', async () => {
    serve();
    const text = await (await child('categories.xml')).text();
    expect(text).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/u);
    expect(text).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(text).not.toMatch(/lastmod|priority|changefreq/u);
  });
});

describe('sitemap host and cache', () => {
  const child = (name: string) =>
    childRoute(new Request('https://shop.example/'), { params: Promise.resolve({ name }) });

  it.each(['shop.example:8443', 'shop.example<x>', 'shop.example evil', 'shop.example.evil'])(
    'answers 404 for the Host %j',
    async (host) => {
      serve();
      request.host = host;
      expect((await indexRoute()).status).toBe(404);
      expect((await child('pages.xml')).status).toBe(404);
    },
  );

  it('accepts the listed host in other case or with a trailing dot', async () => {
    serve();
    for (const host of ['SHOP.EXAMPLE', 'shop.example.']) {
      request.host = host;
      expect((await child('pages.xml')).status).toBe(200);
    }
  });

  it('reads the API once for repeated fetches inside the cache time', async () => {
    const reads = serve({ pages: 2 });
    await child('products-1.xml');
    const first = reads.length;
    await child('products-1.xml');
    await indexRoute();
    await indexRoute();
    // One build of the index: the product pages it checks and one blog list read (PR 4.4).
    expect(reads.length - first).toBeLessThanOrEqual(4);
    const again = reads.length;
    await indexRoute();
    expect(reads.length).toBe(again);
  });

  it('reads again after the cache time', async () => {
    vi.useFakeTimers();
    try {
      const reads = serve();
      await child('categories.xml');
      const first = reads.length;
      vi.advanceTimersByTime(CACHE_MS + 1);
      await child('categories.xml');
      expect(reads.length).toBeGreaterThan(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not keep a failure', async () => {
    request.api = () => ({ kind: 'failed', status: 500 });
    expect((await child('categories.xml')).status).toBe(503);
    serve();
    expect((await child('categories.xml')).status).toBe(200);
  });

  it('checks the switch on every request, cached or not', async () => {
    serve();
    expect((await child('pages.xml')).status).toBe(200);
    vi.stubEnv('STOREFRONT_INDEXING', 'off');
    expect((await child('pages.xml')).status).toBe(404);
  });
});

describe('image sitemap (products children)', () => {
  const IMAGE = '01990000-0000-7000-8000-0000000000a1';
  const child = (name: string) =>
    childRoute(new Request('https://shop.example/'), {
      params: Promise.resolve({ name }),
    });
  const withPhoto = (): void => {
    request.api = (path) => {
      if (path === 'catalog/categories') return { kind: 'ok', body: TREE };
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return {
        kind: 'ok',
        body: {
          hasMore: false,
          items:
            page === 1
              ? [
                  {
                    ...item(1),
                    primaryImage: { imageId: IMAGE, width: 1600, height: 1200, alt: 'Product 1' },
                  },
                  item(2),
                ]
              : [],
        },
      };
    };
  };

  it('lists the large photo of a product, with the image namespace', async () => {
    request.imageOrigin = 'https://img.example';
    withPhoto();
    const text = await (await child('products-1.xml')).text();
    expect(text).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(text).toContain(
      `<image:image><image:loc>https://img.example/catalog/public-images/AU/${id(1001)}/${IMAGE}/large</image:loc></image:image>`,
    );
    // The product without a photo is listed on its own.
    expect(text.match(/<image:image>/gu)).toHaveLength(1);
    expect(text.match(/<url>/gu)).toHaveLength(2);
  });

  it('lists every photo of a product, in order, from `images`', async () => {
    request.imageOrigin = 'https://img.example';
    const SECOND = '01990000-0000-7000-8000-0000000000a2';
    const ref = (imageId: string) => ({ imageId, width: 1600, height: 1200, alt: 'Product 1' });
    request.api = (path) => {
      if (path === 'catalog/categories') return { kind: 'ok', body: TREE };
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return {
        kind: 'ok',
        body: {
          hasMore: false,
          items:
            page === 1
              ? [{ ...item(1), primaryImage: ref(IMAGE), images: [ref(IMAGE), ref(SECOND)] }]
              : [],
        },
      };
    };
    const text = await (await child('products-1.xml')).text();
    const base = `https://img.example/catalog/public-images/AU/${id(1001)}`;
    expect(text).toContain(
      `<image:image><image:loc>${base}/${IMAGE}/large</image:loc></image:image>` +
        `<image:image><image:loc>${base}/${SECOND}/large</image:loc></image:image>`,
    );
  });

  it('caps at 8, skips repeats and invalid refs, and falls back to primaryImage', async () => {
    request.imageOrigin = 'https://img.example';
    const at = (n: number) => `01990000-0000-7000-8000-0000000000${(0xb0 + n).toString(16)}`;
    const ref = (imageId: string) => ({ imageId, width: 1600, height: 1200, alt: 'Product' });
    const many = [
      ref(at(0)),
      ref(at(0)),
      { imageId: 'nope' },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ref(at(n))),
    ];
    request.api = (path) => {
      if (path === 'catalog/categories') return { kind: 'ok', body: TREE };
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return {
        kind: 'ok',
        body: {
          hasMore: false,
          items:
            page === 1
              ? [
                  { ...item(1), primaryImage: ref(at(0)), images: many },
                  { ...item(2), primaryImage: ref(IMAGE), images: [{ imageId: 'nope' }] },
                  { ...item(3), images: [] },
                ]
              : [],
        },
      };
    };
    const text = await (await child('products-1.xml')).text();
    const base1 = `https://img.example/catalog/public-images/AU/${id(1001)}`;
    const urls = [...text.matchAll(/<image:loc>([^<]+)<\/image:loc>/gu)].map((m) => m[1]);
    expect(urls.filter((u) => u!.startsWith(base1))).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map((n) => `${base1}/${at(n)}/large`),
    );
    expect(urls).toContain(
      `https://img.example/catalog/public-images/AU/${id(1002)}/${IMAGE}/large`,
    );
    expect(urls.some((u) => u!.includes(id(1003)))).toBe(false);
  });

  it('lists no image without a photo origin', async () => {
    request.imageOrigin = null;
    withPhoto();
    const text = await (await child('products-1.xml')).text();
    expect(text).not.toContain('<image:image>');
    expect(text.match(/<url>/gu)).toHaveLength(2);
  });

  it('lists no image from an http origin', async () => {
    request.imageOrigin = 'http://localhost:4000';
    withPhoto();
    expect(await (await child('products-1.xml')).text()).not.toContain('<image:image>');
  });

  it('leaves the other children without the image namespace', async () => {
    request.imageOrigin = 'https://img.example';
    withPhoto();
    expect(await (await child('categories.xml')).text()).not.toContain('xmlns:image');
  });
});

describe('blog sitemap (blog upgrade PR 4.4)', () => {
  const child = (name: string) =>
    childRoute(new Request('https://shop.example/'), {
      params: Promise.resolve({ name }),
    });
  const post = (n: number, over: Record<string, unknown> = {}) => ({
    id: id(2000 + n),
    kind: 'product',
    slug: `post-${n}`,
    title: `Post ${n}`,
    excerpt: '',
    tags: [],
    featured: false,
    publishedAt: '2026-12-20T08:00:00Z',
    ...over,
  });
  const TAXONOMY = {
    categories: [
      {
        id: id(3001),
        slug: 'recipes',
        name: 'Recipes',
        parentId: null,
        posts: 1,
        postsWithSubcategories: 3,
      },
      { id: id(3002), slug: 'quick', name: 'Quick', parentId: id(3001), posts: 2 },
      {
        id: id(3003),
        slug: 'empty',
        name: 'Empty',
        parentId: null,
        posts: 0,
        postsWithSubcategories: 0,
      },
    ],
    tags: [{ id: id(3100), slug: 'lamb', name: 'Lamb', posts: 3 }],
  };

  /** The catalogue of `serve`, plus a blog of `pages` list pages (and its events and taxonomy). */
  function serveBlog(pages: readonly (readonly ReturnType<typeof post>[])[], events = true) {
    const reads = serve();
    const catalog = request.api;
    request.api = (path) => {
      if (path === 'blog/taxonomy') {
        reads.push(path);
        return { kind: 'ok', body: TAXONOMY };
      }
      if (!path.startsWith('blog/posts')) return catalog(path);
      reads.push(path);
      const params = new URLSearchParams(path.split('?')[1]);
      if (params.get('kind') === 'event')
        return {
          kind: 'ok',
          body: { items: events ? [post(90, { kind: 'event' })] : [], hasMore: false },
        };
      const page = Number(params.get('page') ?? '1');
      return { kind: 'ok', body: { items: pages[page - 1] ?? [], hasMore: page < pages.length } };
    };
    return reads;
  }

  it('lists blog.xml in the index only while the blog has a live post', async () => {
    serveBlog([[post(1)]]);
    expect(await locs(await indexRoute())).toContain('https://shop.example/sitemaps/blog.xml');
    clearSitemapCache();
    serveBlog([]);
    expect(await locs(await indexRoute())).not.toContain('https://shop.example/sitemaps/blog.xml');
  });

  it('lists /blog, the events page, the categories with live posts and every live post', async () => {
    serveBlog([[post(1), post(2)], [post(3)]]);
    expect(await locs(await child('blog.xml'))).toEqual([
      'https://shop.example/blog',
      'https://shop.example/blog/events',
      'https://shop.example/blog/category/recipes',
      'https://shop.example/blog/category/quick',
      'https://shop.example/blog/post-1',
      'https://shop.example/blog/post-2',
      'https://shop.example/blog/post-3',
    ]);
  });

  it('never lists a tag page, and leaves out the events page with no event', async () => {
    serveBlog([[post(1)]], false);
    const urls = await locs(await child('blog.xml'));
    expect(urls.some((url) => url.includes('/blog/tag/'))).toBe(false);
    expect(urls).not.toContain('https://shop.example/blog/events');
  });

  it('is empty while the blog has no live post', async () => {
    serveBlog([]);
    expect(await locs(await child('blog.xml'))).toEqual([]);
  });

  it('lists the cover of a post from an https picture origin only', async () => {
    request.imageOrigin = 'https://img.example';
    serveBlog([[post(1, { coverImageId: id(4001) })]]);
    expect(await (await child('blog.xml')).text()).toContain(
      `<image:loc>https://img.example/blog/public-images/AU/${id(4001)}/large</image:loc>`,
    );
    clearSitemapCache();
    request.imageOrigin = 'http://localhost:4000';
    serveBlog([[post(1, { coverImageId: id(4001) })]]);
    expect(await (await child('blog.xml')).text()).not.toContain('<image:image>');
  });

  it('is 503 when a blog read fails, never a shorter sitemap', async () => {
    serveBlog([[post(1)]]);
    const catalog = request.api;
    request.api = (path) =>
      path === 'blog/taxonomy' ? { kind: 'failed', status: 500 } : catalog(path);
    expect((await child('blog.xml')).status).toBe(503);
  });

  it('is 404 while indexing is off', async () => {
    vi.stubEnv('STOREFRONT_INDEXING', 'off');
    serveBlog([[post(1)]]);
    expect((await child('blog.xml')).status).toBe(404);
  });
  it('serves the RSS feed of the newest live posts on a listed host, whatever the switch', async () => {
    vi.stubEnv('STOREFRONT_INDEXING', 'off');
    serveBlog([[post(1, { featured: true, publishedAt: '2026-12-01T08:00:00Z' }), post(2)]]);
    const response = await feedRoute();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    const text = await response.text();
    expect(text).toContain('<title>Mondapac blog</title>');
    expect([...text.matchAll(/<link>([^<]+)<\/link>/gu)].map((m) => m[1])).toEqual([
      'https://shop.example/blog',
      'https://shop.example/blog/post-2',
      'https://shop.example/blog/post-1',
    ]);
  });

  it('keeps the feed for ten minutes and answers 503 on a fault, 404 on an unknown host', async () => {
    const reads = serveBlog([[post(1)]]);
    await feedRoute();
    const first = reads.length;
    await feedRoute();
    expect(reads.length).toBe(first);
    clearSitemapCache();
    request.api = () => ({ kind: 'failed', status: 500 });
    expect((await feedRoute()).status).toBe(503);
    request.host = 'other.example';
    expect((await feedRoute()).status).toBe(404);
  });
});
