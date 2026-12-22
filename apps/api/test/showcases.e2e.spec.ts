import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import request from 'supertest';
import { ListShowcases } from '../src/modules/search/application/use-cases/list-showcases.use-case';
import { PreviewShowcase } from '../src/modules/search/application/use-cases/preview-showcase.use-case';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// The showcase routes over HTTP (showcases phase 1 PR 3): GET /search/showcases with the real
// guards, rate limiter and controller, and POST /search/admin/showcase-preview's session gate. The
// use cases are stubs. This proves anonymous access, the closed query string, the body built field
// by field (Money as a string amount, nothing extra passed on), `no-store`, and the refusals.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SHOWCASE = id<'StorefrontShowcase'>(0x5c1);
const CATEGORY = id<'Category'>(0xca);
const ENDS = '2026-12-23T00:00:00Z';

describe.each(TEST_MARKETS)('showcases over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  let app: NestExpressApplication;
  let calls: { route: string; actor: string; input: unknown }[];
  const next: Record<string, unknown> = {};
  const get = (path: string) => request(app.getHttpServer()).get(path).set({ 'x-market-id': code });
  const stub = (route: string) => ({
    execute: (context: { actor: { kind: string } }, input: unknown) => {
      calls.push({ route, actor: context.actor.kind, input });
      return Promise.resolve(next[route]);
    },
  });
  const VIEW = {
    id: SHOWCASE,
    content: 'product',
    from: 'source',
    title: 'Today only',
    subtitle: null,
    source: { kind: 'specials' },
    icon: 'none',
    showAll: { kind: 'auto' },
    layout: 'deal-band',
    rows: null,
    colour: { preset: 'deal' },
    cardSize: 'regular',
    card: { discountBadge: true, wasPrice: true, timeLeft: true },
    devices: 'all',
    ranked: false,
    internalName: 'must-not-appear',
    items: [
      {
        offerId: id<'Offer'>(1),
        productId: id<'Product'>(2),
        sellerId: id<'Seller'>(3),
        name: 'Halal sausages',
        shortText: null,
        categoryIds: [CATEGORY],
        primaryImage: null,
        sellerName: 'Kedron Farms',
        badges: [{ typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal', issuerName: 'X' }],
        onlyLeft: null,
        price: { amount: 800n, currency },
        priceFrom: false,
        cartVariantId: id<'Variant'>(4),
        special: {
          variantId: id<'Variant'>(4),
          regularPrice: { amount: 1000n, currency },
          endsAt: Temporal.Instant.from(ENDS),
        },
        rank: null,
        rating: null,
        pinned: true,
      },
    ],
    tiles: [],
  };
  const BRAND_VIEW = {
    ...VIEW,
    id: id<'StorefrontShowcase'>(0x5c9),
    content: 'brand',
    source: { kind: 'chosen' },
    layout: 'tile-row',
    card: null,
    items: [],
    tiles: [
      {
        id: id<'Brand'>(0xb1),
        slug: 'saffron-co',
        name: 'Saffron Co',
        logoImageId: 'logo-1',
        logoAlt: 'Saffron Co logo',
        imageUrl: null,
        status: 'must-not-appear',
      },
    ],
  };
  const NOW = '2026-12-22T07:30:00Z';

  beforeEach(async () => {
    calls = [];
    next.list = ok({
      now: Temporal.Instant.from(NOW),
      timeZone: 'Australia/Brisbane',
      showcases: [VIEW, BRAND_VIEW],
    });
    next.preview = ok({ from: 'none', showcase: null });
    ({ app } = await createTestApp({
      override: (builder) =>
        builder
          .overrideProvider(ListShowcases)
          .useValue(stub('list'))
          .overrideProvider(PreviewShowcase)
          .useValue(stub('preview')),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it('answers a visitor with no session, field by field, not cacheable', async () => {
    const response = await get(`/search/showcases?ids=${SHOWCASE}&category=${CATEGORY}`);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([
      { route: 'list', actor: 'anonymous', input: { ids: SHOWCASE, category: CATEGORY } },
    ]);
    const { items } = VIEW;
    const shown: Record<string, unknown> = { ...VIEW };
    delete shown['internalName'];
    delete shown['items'];
    const brandShown: Record<string, unknown> = { ...BRAND_VIEW };
    delete brandShown['internalName'];
    expect(response.body).toEqual({
      now: NOW,
      timeZone: 'Australia/Brisbane',
      showcases: [
        {
          ...shown,
          items: [
            {
              offerId: items[0]!.offerId,
              productId: items[0]!.productId,
              sellerId: items[0]!.sellerId,
              name: 'Halal sausages',
              shortText: null,
              categoryIds: [CATEGORY],
              primaryImage: null,
              sellerName: 'Kedron Farms',
              badges: [{ typeCode: 'halal', typeName: 'Halal', artworkKey: 'halal' }],
              onlyLeft: null,
              price: { amount: '800', currency },
              priceFrom: false,
              cartVariantId: items[0]!.cartVariantId,
              special: {
                variantId: items[0]!.cartVariantId,
                regularPrice: { amount: '1000', currency },
                endsAt: ENDS,
              },
              rank: null,
              rating: null,
            },
          ],
        },
        {
          ...brandShown,
          tiles: [
            {
              id: id<'Brand'>(0xb1),
              slug: 'saffron-co',
              name: 'Saffron Co',
              logoImageId: 'logo-1',
              logoAlt: 'Saffron Co logo',
              imageUrl: null,
            },
          ],
        },
      ],
    });
  });

  it.each([
    [`/search/showcases?ids=${SHOWCASE}&limit=20`, 'limit'],
    [`/search/showcases?ids=${SHOWCASE}&sellerId=x`, 'sellerId'],
    [`/search/showcases?ids=${SHOWCASE}&ids=${SHOWCASE}`, 'ids'],
    [`/search/showcases?ids[a]=1`, 'ids[a]'],
    [`/search/showcases?ids=${SHOWCASE}&category=a&category=b`, 'category'],
  ])('answers 400 for %s without calling the use case', async (path, field) => {
    const response = await get(path);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation.failed',
      details: {
        fields: expect.arrayContaining([expect.objectContaining({ path: field })]) as unknown,
      },
    });
    expect(calls).toEqual([]);
  });

  it('maps the refusals: validation 400, unavailable 503', async () => {
    next.list = err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'range' }] });
    const invalid = await get(`/search/showcases?ids=${SHOWCASE}`);
    next.list = err({ code: 'search.unavailable' });
    const unavailable = await get(`/search/showcases?ids=${SHOWCASE}`);

    expect(invalid.status).toBe(400);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ statusCode: 503, code: 'search.unavailable' });
  });

  it('refuses the admin preview without an admin session, before the use case', async () => {
    const response = await request(app.getHttpServer())
      .post('/search/admin/showcase-preview')
      .set({ 'x-market-id': code, 'content-type': 'application/json' })
      .send({ content: 'product', config: {} });

    expect([401, 403]).toContain(response.status);
    expect(calls).toEqual([]);
  });
});
