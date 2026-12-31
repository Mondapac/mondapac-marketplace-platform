import { beforeEach, describe, expect, it, vi } from 'vitest';
import { localeParam } from '../src/i18n/locale.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import type { ProductDetail } from '../src/storefront/types.ts';

// The blog reads of the buyer site (blog upgrade PR 4.3): which public routes they ask, in which
// language, how a missing post differs from a fault, and the live product cards of a post.

const reads = vi.hoisted(() => ({
  answers: new Map<string, ApiRead<unknown> | Error>(),
  paths: [] as string[],
  locale: 'en',
  products: new Map<string, unknown>(),
  apiOn: true,
  timeouts: [] as number[],
}));

vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string, options?: { timeoutMs?: number }) => {
    reads.paths.push(path);
    if (options?.timeoutMs !== undefined) reads.timeouts.push(options.timeoutMs);
    const answer = reads.answers.get(path);
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(reads.answers.get(path) ?? { kind: 'failed' });
  },
}));
vi.mock('next-intl/server', () => ({ getLocale: () => Promise.resolve(reads.locale) }));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'www.mondapac.example' })),
}));
vi.mock('../src/storefront/config.ts', () => ({
  storefrontApiConfig: () => (reads.apiOn ? { imageOrigin: 'https://img.example' } : null),
  storefrontHostFor: () => ({ marketId: 'AU' }),
}));
vi.mock('../src/storefront/source.ts', () => ({
  loadProduct: (id: string) => {
    const answer = reads.products.get(id);
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  },
}));

const {
  blogImages,
  loadBlogList,
  loadBlogPost,
  loadBlogTag,
  loadLinkedPosts,
  loadPostProducts,
  shelfCardOf,
} = await import('../src/blog/blog-source.ts');

const ID = (n: number) => `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;

beforeEach(() => {
  reads.answers.clear();
  reads.paths.length = 0;
  reads.products.clear();
  reads.locale = 'en';
  reads.apiOn = true;
  reads.timeouts.length = 0;
});

describe('blog reads', () => {
  it('asks the default language without a query and another with locale', () => {
    expect(localeParam('en')).toBe('');
    expect(localeParam('fa')).toBe('locale=fa');
    // The site's own locale carries the calendar and digits extension (src/i18n/request.ts).
    expect(localeParam('fa-u-ca-gregory-nu-latn')).toBe('locale=fa');
    expect(localeParam('en-u-ca-gregory-nu-latn')).toBe('');
    expect(localeParam('../x')).toBe('');
  });

  it('reads a list with its filters and page', async () => {
    reads.locale = 'fa-u-ca-gregory-nu-latn';
    reads.answers.set('blog/posts?category=recipes&page=2&locale=fa', {
      kind: 'ok',
      body: { items: [], page: 2, pageSize: 12, hasMore: false },
    });
    expect(await loadBlogList({ page: 2, category: 'recipes' })).toEqual({
      kind: 'ok',
      page: { items: [], page: 2, hasMore: false },
    });
    expect(await loadBlogList({ page: 1, kind: 'event' })).toEqual({ kind: 'failed' });
    expect(reads.paths).toContain('blog/posts?kind=event&locale=fa');
  });

  it('tells a missing or withdrawn post from a fault by the module code', async () => {
    reads.answers.set('blog/posts/gone-post', {
      kind: 'failed',
      status: 410,
      code: 'blog.gone',
    });
    reads.answers.set('blog/posts/no-post', {
      kind: 'failed',
      status: 404,
      code: 'blog.not-found',
    });
    expect(await loadBlogPost('gone-post')).toEqual({ kind: 'gone' });
    expect(await loadBlogPost('no-post')).toEqual({ kind: 'missing' });
    // A bare 404 (no blog code: a missing route) is a fault, not "no such post".
    reads.answers.set('blog/posts/broken-post', { kind: 'failed', status: 404 });
    await expect(loadBlogPost('broken-post')).rejects.toThrow('blog read unavailable');
  });

  it('never asks the API for a slug that cannot be one', async () => {
    expect(await loadBlogPost('category')).toEqual({ kind: 'missing' });
    expect(await loadBlogTag('Bad Tag')).toEqual({ kind: 'missing' });
    expect(reads.paths).toEqual([]);
  });

  it('reads the post in the language asked for (the calendar file asks the default)', async () => {
    reads.locale = 'fa-u-ca-gregory-nu-latn';
    await loadBlogPost('night-market', 'en').catch(() => undefined);
    expect(reads.paths).toEqual(['blog/posts/night-market']);
  });

  it('builds blog pictures on the photo origin of the host’s Market', async () => {
    expect((await blogImages())?.(ID(1), 'thumb')).toBe(
      `https://img.example/blog/public-images/AU/${ID(1)}/thumb`,
    );
    reads.apiOn = false;
    expect(await blogImages()).toBeNull();
  });
});

const product = (over: Partial<ProductDetail> = {}): ProductDetail => ({
  id: ID(1),
  name: 'Lamb shoulder',
  category: 'meat',
  description: '',
  specifications: [],
  photos: ['https://img.example/p.jpg'],
  offers: [
    {
      id: ID(50),
      variantId: ID(60),
      seller: { id: ID(70), name: 'Hilal Butchers', certificates: [] },
      price: { amount: 1890, currency: 'AUD' },
      certifications: [],
    },
  ],
  similar: [],
  ...over,
});

describe('live product cards of a post', () => {
  it('carts the one sell unit of a single-Variant product', () => {
    expect(shelfCardOf(product())).toEqual({
      id: ID(1),
      name: 'Lamb shoulder',
      sellerName: 'Hilal Butchers',
      category: 'meat',
      price: { amount: 1890, currency: 'AUD' },
      certifications: [],
      imageUrl: 'https://img.example/p.jpg',
      unit: { offerId: ID(50), variantId: ID(60) },
      sellerId: ID(70),
    });
  });

  it('sends a product with several Variants to its page to choose', () => {
    const card = shelfCardOf(
      product({
        variants: [{ id: ID(60) }, { id: ID(61) }] as unknown as ProductDetail['variants'],
      }),
    );
    expect(card.priceFrom).toBe(true);
    expect(card.unit).toBeUndefined();
  });

  it('leaves out a product that is gone or failed to read', async () => {
    reads.products.set(ID(1), product());
    reads.products.set(ID(2), undefined);
    reads.products.set(ID(3), new Error('down'));
    const cards = await loadPostProducts([ID(1), ID(2), ID(3)]);
    expect([...cards.keys()]).toEqual([ID(1)]);
  });

  it('reads nothing with the API off', async () => {
    reads.apiOn = false;
    reads.products.set(ID(1), product());
    expect((await loadPostProducts([ID(1)])).size).toBe(0);
  });
});

describe('"From the blog" read (PR 4.6)', () => {
  const card = (n: number) => ({
    id: ID(n),
    kind: 'news',
    slug: `post-${n}`,
    title: `Post ${n}`,
    excerpt: '',
    coverImageId: null,
    coverAlt: null,
    categoryId: null,
    category: null,
    tagIds: [],
    tags: [],
    authorDisplay: 'Mondapac team',
    sellerId: null,
    featured: false,
    publishedAt: '2026-12-21T08:00:00.000Z',
    event: null,
  });

  it('asks for a product by id and a brand by address, in the page language, with a short wait', async () => {
    reads.locale = 'fa-u-ca-gregory-nu-latn';
    reads.answers.set(`blog/linked-posts?product=${ID(7)}&locale=fa`, {
      kind: 'ok',
      body: { items: [card(1), card(2), card(3), card(4)] },
    });
    const posts = await loadLinkedPosts({ kind: 'product', id: ID(7).toUpperCase() });
    // Never more than three, whatever the answer holds.
    expect(posts.map((p) => p.slug)).toEqual(['post-1', 'post-2', 'post-3']);
    reads.locale = 'en';
    reads.answers.set('blog/linked-posts?brand=acme-tea', {
      kind: 'ok',
      body: { items: [card(5)] },
    });
    expect((await loadLinkedPosts({ kind: 'brand', slug: 'acme-tea' })).map((p) => p.id)).toEqual([
      ID(5),
    ]);
    expect(reads.timeouts).toEqual([1500, 1500]);
  });

  it('is no posts on a fault, a throw, a malformed body or the API off, and never asks for a bad target', async () => {
    expect(await loadLinkedPosts({ kind: 'product', id: ID(1) })).toEqual([]);
    reads.answers.set(`blog/linked-posts?product=${ID(2)}`, new Error('socket hang up'));
    expect(await loadLinkedPosts({ kind: 'product', id: ID(2) })).toEqual([]);
    reads.answers.set(`blog/linked-posts?product=${ID(3)}`, { kind: 'ok', body: 'nonsense' });
    expect(await loadLinkedPosts({ kind: 'product', id: ID(3) })).toEqual([]);
    reads.answers.set(`blog/linked-posts?product=${ID(4)}`, { kind: 'off' });
    expect(await loadLinkedPosts({ kind: 'product', id: ID(4) })).toEqual([]);
    reads.paths.length = 0;
    expect(await loadLinkedPosts({ kind: 'product', id: '../x' })).toEqual([]);
    expect(await loadLinkedPosts({ kind: 'brand', slug: 'Not A Brand' })).toEqual([]);
    expect(reads.paths).toEqual([]);
  });
});
