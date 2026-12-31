import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import request from 'supertest';
import { CategorySlugResolveQuery } from '../src/modules/catalog/application/use-cases/category-slug-resolve.use-case';
import { PublicCategoryTreeQuery } from '../src/modules/catalog/application/use-cases/public-category-tree.use-case';
import { ListBestsellers } from '../src/modules/search/application/use-cases/list-bestsellers.use-case';
import { ViewProductDetail } from '../src/modules/search/application/use-cases/view-product-detail.use-case';
import { ListOffers } from '../src/modules/search/application/use-cases/list-offers.use-case';
import { ListSpecials } from '../src/modules/search/application/use-cases/list-specials.use-case';
import { SharedTestApps } from './support/shared-test-app';
import { TEST_MARKETS } from './support/test-config';

// The storefront read routes over HTTP (storefront reads package): GET /catalog/categories and
// GET /catalog/categories/resolve (categories C6a),
// GET /search/bestsellers, GET /search/specials and GET /search/product-detail/:productId with the real guards, rate limiter and
// controllers; the use cases are stubs. This proves anonymous access (no session, no CSRF), the
// request Market, the strict query string, the answer shapes (Money as a string amount and its
// currency), `no-store` and the status of each refusal.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CATEGORY = id<'Category'>(0xca);
const IMAGE = {
  imageId: id<'ProductImage'>(0x701),
  width: 1600,
  height: 1200,
  alt: 'Halal sausages',
};
const ITEM = {
  offerId: id<'Offer'>(1),
  productId: id<'Product'>(2),
  sellerId: id<'Seller'>(3),
  name: 'Halal sausages',
  shortText: null,
  categoryIds: [CATEGORY],
  primaryImage: IMAGE,
};
const BADGE = {
  typeCode: 'halal',
  typeName: 'Halal',
  artworkKey: 'halal',
  basis: 'SELLER',
  sellerClaim: false,
  issuerName: 'Council',
  validUntilLocalDate: '2027-03-01',
  verifiedWithIssuer: true,
};
const ENDS = '2026-10-20T00:00:00Z';
/** The card facts a shelf item carries; the stray `issuerName` must not reach the body. */
const FACTS = {
  sellerName: 'Kedron Farms',
  badges: [{ typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal', issuerName: 'Council' }],
  onlyLeft: 3,
};
const FACTS_BODY = {
  sellerName: 'Kedron Farms',
  badges: [{ typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal' }],
  onlyLeft: 3,
};
const MEAT = {
  id: CATEGORY,
  parentId: null,
  slug: 'meat',
  name: 'Meat',
  depth: 0,
  position: 0,
  shortDescription: 'Fresh cuts',
  imageUrl: `/catalog/category-images/AU/${CATEGORY}/medium`,
  seo: { title: 'Halal meat', description: null, noindex: false },
  showInMenu: true,
  hasLiveProducts: true,
  liveProductCount: 4,
  inMenu: true,
};
const PRODUCT = ITEM.productId;

type Call = { route: string; actor: string; market: string; input: unknown };

describe.each(TEST_MARKETS)('storefront reads over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const BESTSELLER = {
    ...ITEM,
    price: { from: { amount: 900n, currency }, varies: false },
    // Fields beyond the ones the route allows must never reach the body.
    sale: {
      from: { amount: 720n, currency },
      varies: false,
      was: { amount: 900n, currency },
      endsAt: Temporal.Instant.from(ENDS),
      promotionId: 'must-not-appear',
    },
    cartVariantId: id<'Variant'>(4),
    ...FACTS,
  };
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let calls: Call[];
  const next: Record<string, unknown> = {};
  const get = (path: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(path)
      .set({ 'x-market-id': code, ...headers });
  const stub = (route: string) => ({
    execute: (
      context: { actor: { kind: string }; market: { marketId: string } },
      input: unknown,
    ) => {
      calls.push({ route, actor: context.actor.kind, market: context.market.marketId, input });
      return Promise.resolve(next[route]);
    },
  });

  beforeEach(async () => {
    calls = [];
    next.tree = ok({ locale: 'en-AU', defaultLocale: 'en-AU', categories: [MEAT] });
    next.resolve = ok({ kind: 'category', id: CATEGORY, slug: 'meat' });
    next.bestsellers = ok({ items: [BESTSELLER] });
    next.specials = ok({
      items: [
        {
          ...ITEM,
          variantId: id<'Variant'>(4),
          price: { amount: 800n, currency },
          regularPrice: { amount: 1000n, currency },
          sale: null,
          taxInclusive: true,
          specialEndsAt: Temporal.Instant.from(ENDS),
          ...FACTS,
        },
      ],
    });
    next.detail = ok({
      productId: PRODUCT,
      name: 'Halal sausages',
      shortDescription: null,
      description: 'Beef',
      categoryIds: [CATEGORY],
      brand: { slug: 'kedron-farms', name: 'Kedron Farms' },
      specifications: [
        {
          groupCode: 'details',
          specifications: [
            {
              code: 'origin',
              name: 'Country of origin',
              value: { kind: 'text', text: 'Australia' },
            },
            {
              code: 'diet',
              name: 'Diet',
              value: { kind: 'list', items: ['Halal', 'Gluten free'] },
            },
          ],
        },
      ],
      images: [IMAGE, { ...IMAGE, imageId: id<'ProductImage'>(0x702), width: 800, height: 800 }],
      variantImages: [
        {
          variantId: id<'Variant'>(4),
          imageIds: [id<'ProductImage'>(0x702), id<'ProductImage'>(0x701)],
        },
      ],
      variantTypes: [
        {
          code: 'colour',
          name: 'Colour',
          displayStyle: 'swatches',
          options: [
            { code: 'red', label: 'Red', swatch: '#CC0000' },
            { code: 'blue', label: 'Blue', swatch: null },
          ],
        },
      ],
      offers: [
        {
          offerId: ITEM.offerId,
          sellerId: ITEM.sellerId,
          seller: {
            storeName: 'Butcher',
            storeSlug: 'butcher',
            logo: { id: 'logo-1', width: 512, height: 512, key: 'must-not-appear' },
            minimumOrder: { amount: 2500n, currency },
          },
          units: [
            {
              variantId: id<'Variant'>(4),
              label: '500 g',
              axes: [{ typeCode: 'colour', optionCode: 'red' }],
              price: { amount: 800n, currency },
              taxInclusive: true,
              special: { endsAt: Temporal.Instant.from(ENDS) },
              sale: {
                price: { amount: 640n, currency },
                endsAt: null,
                promotionId: 'must-not-appear',
              },
              regularPrice: { amount: 1000n, currency },
              stock: { status: 'low', onlyLeft: 2 },
            },
          ],
          // Fields beyond the seven the route allows must never reach the body.
          badges: [{ ...BADGE, certificateId: 'must-not-appear' }],
        },
      ],
    });
    ({ app } = await apps.get('stubbed', {
      override: (builder) =>
        builder
          .overrideProvider(PublicCategoryTreeQuery)
          .useValue(stub('tree'))
          .overrideProvider(CategorySlugResolveQuery)
          .useValue(stub('resolve'))
          .overrideProvider(ListBestsellers)
          .useValue(stub('bestsellers'))
          .overrideProvider(ListOffers)
          .useValue(stub('offers'))
          .overrideProvider(ListSpecials)
          .useValue(stub('specials'))
          .overrideProvider(ViewProductDetail)
          .useValue(stub('detail')),
    }));
  });
  afterAll(() => apps.close());

  it('answers the category tree to a visitor with no session, not cacheable', async () => {
    const response = await get('/catalog/categories', {
      cookie: `__Host-session-customer-${code}=whatever`,
    });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).toEqual({ locale: 'en-AU', defaultLocale: 'en-AU', categories: [MEAT] });
    expect(calls).toEqual([{ route: 'tree', actor: 'anonymous', market: code, input: {} }]);
  });

  it('passes the asked locale of the category tree to the use case', async () => {
    const response = await get('/catalog/categories?locale=fa-IR');

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { route: 'tree', actor: 'anonymous', market: code, input: { locale: 'fa-IR' } },
    ]);
  });

  it('resolves a category slug to a visitor with no session, not cacheable', async () => {
    const live = await get('/catalog/categories/resolve?slug=meat');
    next.resolve = ok({ kind: 'redirect', slug: 'halal-meat', permanent: true });
    const moved = await get('/catalog/categories/resolve?slug=old-meat');
    next.resolve = ok({ kind: 'redirect', slug: 'pantry', permanent: false });
    const hidden = await get('/catalog/categories/resolve?slug=secret');
    next.resolve = err({ code: 'catalog.category-not-found' });
    const missing = await get('/catalog/categories/resolve?slug=nothing');
    next.resolve = err({ code: 'catalog.categories-unavailable' });
    const unavailable = await get('/catalog/categories/resolve?slug=meat');

    expect(live.status).toBe(200);
    expect(live.headers['cache-control']).toBe('no-store');
    expect(live.body).toEqual({ kind: 'category', id: CATEGORY, slug: 'meat' });
    expect(moved.body).toEqual({ kind: 'redirect', slug: 'halal-meat', permanent: true });
    expect(hidden.body).toEqual({ kind: 'redirect', slug: 'pantry', permanent: false });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ statusCode: 404, code: 'catalog.category-not-found' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ statusCode: 503, code: 'catalog.categories-unavailable' });
    expect(calls.map((call) => [call.route, call.actor, call.market, call.input])).toEqual([
      ['resolve', 'anonymous', code, { slug: 'meat' }],
      ['resolve', 'anonymous', code, { slug: 'old-meat' }],
      ['resolve', 'anonymous', code, { slug: 'secret' }],
      ['resolve', 'anonymous', code, { slug: 'nothing' }],
      ['resolve', 'anonymous', code, { slug: 'meat' }],
    ]);
  });

  it.each([
    'a'.repeat(121),
    '%2F%2Fevil.com',
    '%5C%5Cevil.com',
    'https%3A%2F%2Fevil.com',
    'Meat',
    'meat%2Flamb',
  ])('answers 404 for slug=%s without calling the use case or redirecting', async (slug) => {
    const response = await get(`/catalog/categories/resolve?slug=${slug}`);

    expect(response.status).toBe(404);
    expect(response.headers.location).toBeUndefined();
    expect(response.body).toEqual({ statusCode: 404, code: 'catalog.category-not-found' });
    expect(calls).toEqual([]);
  });

  it('answers the best sellers with the strict query string', async () => {
    const response = await get(`/search/bestsellers?category=${CATEGORY}&limit=6`);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      items: [
        {
          ...ITEM,
          price: { amount: '900', currency },
          priceFrom: false,
          sale: {
            from: { amount: '720', currency },
            varies: false,
            was: { amount: '900', currency },
            endsAt: ENDS,
          },
          cartVariantId: id<'Variant'>(4),
          ...FACTS_BODY,
        },
      ],
    });
    expect(calls).toEqual([
      {
        route: 'bestsellers',
        actor: 'anonymous',
        market: code,
        input: { category: CATEGORY, limit: 6 },
      },
    ]);
  });

  it('answers the specials with Money as a string amount and the Market currency', async () => {
    const response = await get('/search/specials');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      items: [
        {
          ...ITEM,
          variantId: id<'Variant'>(4),
          price: { amount: '800', currency },
          regularPrice: { amount: '1000', currency },
          sale: null,
          taxInclusive: true,
          specialEndsAt: ENDS,
          ...FACTS_BODY,
        },
      ],
    });
    expect(calls[0]).toMatchObject({ route: 'specials', actor: 'anonymous', input: {} });
  });

  it('answers the offers field by field: nothing of the promotion but its public words', async () => {
    const secret = { promotionId: id<'Promotion'>(9), budgetMinor: 1n };
    next.offers = ok({
      items: [
        {
          ...ITEM,
          variantId: id<'Variant'>(4),
          price: { amount: 1000n, currency },
          taxInclusive: true,
          regularPrice: null,
          sale: {
            from: { amount: 800n, currency },
            varies: false,
            was: null,
            endsAt: null,
            ...secret,
          },
          specialEndsAt: null,
          ...FACTS,
        },
      ],
      hasMore: false,
      total: 1,
      facets: {
        categories: [{ id: CATEGORY, count: 1 }],
        areas: [{ code: 'north', name: 'North', count: 1 }],
      },
      timeZone: 'Etc/UTC',
      storeOffers: [
        {
          store: { slug: 'farm', name: 'Farm', sellerId: id<'Seller'>(5) },
          words: {
            kind: 'multi-buy',
            reward: { kind: 'fixed', amount: { amount: 1000n, currency } },
            cap: null,
            minSpend: null,
            buyQty: null,
            getQty: null,
            groupQty: 3,
            setItems: [],
            maxShareBps: 5000,
            limitedUnits: false,
            usesPerCustomer: 1,
            timesPerOrder: null,
            combinable: true,
            endsAt: Temporal.Instant.from(ENDS),
            ...secret,
          },
          productCount: 4,
          products: [{ productId: PRODUCT, name: 'Lamb', quantity: null }],
        },
      ],
    });

    const response = await get(`/search/offers?category=${CATEGORY}&area=north&store=farm&page=1`);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(calls[0]).toMatchObject({
      route: 'offers',
      actor: 'anonymous',
      input: { category: CATEGORY, area: 'north', store: 'farm', page: 1 },
    });
    expect(response.body).toEqual({
      items: [
        {
          ...ITEM,
          variantId: id<'Variant'>(4),
          price: { amount: '1000', currency },
          taxInclusive: true,
          regularPrice: null,
          sale: { from: { amount: '800', currency }, varies: false, was: null, endsAt: null },
          specialEndsAt: null,
          ...FACTS_BODY,
        },
      ],
      hasMore: false,
      total: 1,
      facets: {
        categories: [{ id: CATEGORY, count: 1 }],
        areas: [{ code: 'north', name: 'North', count: 1 }],
      },
      timeZone: 'Etc/UTC',
      storeOffers: [
        {
          store: 'farm',
          storeName: 'Farm',
          kind: 'multi-buy',
          reward: { kind: 'fixed', bps: null, amount: { amount: '1000', currency } },
          cap: null,
          minSpend: null,
          buyQty: null,
          getQty: null,
          groupQty: 3,
          maxShareBps: 5000,
          limitedUnits: false,
          usesPerCustomer: 1,
          timesPerOrder: null,
          combinable: true,
          endsAt: ENDS,
          productCount: 4,
          products: [{ productId: PRODUCT, name: 'Lamb', quantity: null }],
        },
      ],
    });
  });

  it('hands the specials page to the use case and answers hasMore', async () => {
    next.specials = ok({ items: [], hasMore: true });

    const response = await get('/search/specials?limit=6&page=2');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [], hasMore: true });
    expect(calls[0]).toMatchObject({ route: 'specials', input: { limit: 6, page: 2 } });
  });

  it('answers a special whose regular price the was-price rule does not allow with regularPrice null', async () => {
    next.specials = ok({
      items: [
        {
          ...ITEM,
          variantId: id<'Variant'>(4),
          price: { amount: 800n, currency },
          regularPrice: null,
          sale: null,
          taxInclusive: true,
          specialEndsAt: Temporal.Instant.from(ENDS),
          sellerName: null,
          badges: [],
          onlyLeft: null,
        },
      ],
    });

    const response = await get('/search/specials');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [expect.objectContaining({ price: { amount: '800', currency }, regularPrice: null })],
    });
  });

  it('answers the product page with Money as a string amount, not cacheable', async () => {
    const response = await get(`/search/product-detail/${PRODUCT}`);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).toEqual({
      productId: PRODUCT,
      name: 'Halal sausages',
      shortDescription: null,
      description: 'Beef',
      categoryIds: [CATEGORY],
      brand: { slug: 'kedron-farms', name: 'Kedron Farms' },
      specifications: [
        {
          groupCode: 'details',
          specifications: [
            {
              code: 'origin',
              name: 'Country of origin',
              value: { kind: 'text', text: 'Australia' },
            },
            {
              code: 'diet',
              name: 'Diet',
              value: { kind: 'list', items: ['Halal', 'Gluten free'] },
            },
          ],
        },
      ],
      images: [IMAGE, { ...IMAGE, imageId: id<'ProductImage'>(0x702), width: 800, height: 800 }],
      variantImages: [
        {
          variantId: id<'Variant'>(4),
          imageIds: [id<'ProductImage'>(0x702), id<'ProductImage'>(0x701)],
        },
      ],
      variantTypes: [
        {
          code: 'colour',
          name: 'Colour',
          displayStyle: 'swatches',
          options: [
            { code: 'red', label: 'Red', swatch: '#CC0000' },
            { code: 'blue', label: 'Blue', swatch: null },
          ],
        },
      ],
      offers: [
        {
          offerId: ITEM.offerId,
          sellerId: ITEM.sellerId,
          seller: {
            storeName: 'Butcher',
            storeSlug: 'butcher',
            logo: { id: 'logo-1', width: 512, height: 512 },
            minimumOrder: { amount: '2500', currency },
          },
          units: [
            {
              variantId: id<'Variant'>(4),
              label: '500 g',
              axes: [{ typeCode: 'colour', optionCode: 'red' }],
              price: { amount: '800', currency },
              taxInclusive: true,
              special: { endsAt: ENDS },
              sale: { price: { amount: '640', currency }, endsAt: null },
              regularPrice: { amount: '1000', currency },
              stock: { status: 'low', onlyLeft: 2 },
            },
          ],
          badges: [BADGE],
        },
      ],
    });
    expect(JSON.stringify(response.body)).not.toContain('must-not-appear');
    expect(JSON.stringify(response.body)).not.toContain('sellable');
    expect(JSON.stringify(response.body)).not.toMatch(/objectKey|object_key|sha256|uploader|http/);
    expect(calls).toEqual([
      { route: 'detail', actor: 'anonymous', market: code, input: { productId: PRODUCT } },
    ]);
  });

  it('answers 200 with an empty badges list when the badge source failed (the page does not fail)', async () => {
    // The use case answers `badges: []` for a failing source (see product-detail-use-case.spec);
    // the route must carry that through as an empty list, never drop the key or fail the page.
    const detail = next.detail as { ok: true; value: { offers: { badges: unknown[] }[] } };
    detail.value.offers[0]!.badges = [];

    const response = await get(`/search/product-detail/${PRODUCT}`);

    expect(response.status).toBe(200);
    const [offer] = (response.body as { offers: { badges: unknown; units: unknown[] }[] }).offers;
    expect(offer!.badges).toEqual([]);
    expect(offer!.units).toHaveLength(1);
  });

  it('refuses a market-less request before any use case', async () => {
    const responses = await Promise.all(
      [
        '/catalog/categories',
        '/search/bestsellers',
        '/search/specials',
        '/search/offers',
        `/search/product-detail/${PRODUCT}`,
      ].map((path) => request(app.getHttpServer()).get(path)),
    );

    for (const response of responses) expect(response.status).toBeGreaterThanOrEqual(400);
    expect(calls).toEqual([]);
  });

  it.each([
    ['/catalog/categories?depth=2', 'depth'],
    ['/catalog/categories?locale=en-AU&locale=fa-IR', 'locale'],
    ['/catalog/categories?locale=%3Cscript%3E', 'locale'],
    ['/catalog/categories/resolve', 'slug'],
    ['/catalog/categories/resolve?slug=a&slug=b', 'slug'],
    ['/catalog/categories/resolve?slug=meat&next=%2F%2Fevil.com', 'next'],
    ['/search/bestsellers?sort=price', 'sort'],
    ['/search/bestsellers?limit=six', 'limit'],
    ['/search/bestsellers?limit=-1', 'limit'],
    ['/search/bestsellers?page=2', 'page'],
    ['/search/offers?area=a&area=b', 'area'],
    ['/search/offers?sort=price', 'sort'],
    ['/search/specials?page=two', 'page'],
    ['/search/specials?page=2&page=3', 'page'],
    ['/search/specials?category=a&category=b', 'category'],
    ['/search/specials?limit[a]=1', 'limit[a]'],
    [`/search/product-detail/${PRODUCT}?locale=fr`, 'locale'],
    [`/search/product-detail/${PRODUCT}?a=1&b=2`, 'a'],
  ])('answers 400 for %s without calling the use case', async (path, field) => {
    const response = await get(path);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'validation.failed',
      details: {
        fields: expect.arrayContaining([expect.objectContaining({ path: field })]) as unknown,
      },
    });
    expect(calls).toEqual([]);
  });

  it("passes the buyer's language of the product page, once and as text", async () => {
    expect((await get(`/search/product-detail/${PRODUCT}?language=fa`)).status).toBe(200);
    expect(calls.at(-1)?.input).toEqual({ productId: PRODUCT, language: 'fa' });

    const twice = await get(`/search/product-detail/${PRODUCT}?language=fa&language=ar`);
    expect(twice.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('maps the product page refusals: bad id 400, not found 404, unavailable 503', async () => {
    next.detail = err({
      code: 'validation.failed',
      fields: [{ path: 'productId', code: 'format' }],
    });
    const invalid = await get('/search/product-detail/not-a-uuid');
    next.detail = err({ code: 'search.product-not-found' });
    const missing = await get(`/search/product-detail/${PRODUCT}`);
    next.detail = err({ code: 'search.unavailable' });
    const unavailable = await get(`/search/product-detail/${PRODUCT}`);

    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'productId', code: 'format' }] },
    });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ statusCode: 404, code: 'search.product-not-found' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ statusCode: 503, code: 'search.unavailable' });
  });

  it('maps the refusals: validation 400, unavailable 503', async () => {
    next.bestsellers = err({
      code: 'validation.failed',
      fields: [{ path: 'limit', code: 'range' }],
    });
    next.specials = err({ code: 'search.unavailable' });
    next.tree = err({ code: 'catalog.categories-unavailable' });

    const invalid = await get('/search/bestsellers?limit=99');
    const unavailable = await get('/search/specials');
    const tree = await get('/catalog/categories');

    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'limit', code: 'range' }] },
    });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ statusCode: 503, code: 'search.unavailable' });
    expect(tree.status).toBe(503);
    expect(tree.body).toEqual({ statusCode: 503, code: 'catalog.categories-unavailable' });
  });
});
