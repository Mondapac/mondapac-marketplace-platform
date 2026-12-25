import { describe, expect, it } from 'vitest';
import { homeFrom } from '../src/storefront/home-source.ts';
import { showcaseIdsOf, showcasesOf, showcasesPath } from '../src/storefront/showcase-source.ts';
import type { ApiRead } from '../src/storefront/api.ts';
import type { HomeSection } from '../src/storefront/types.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const CAT = '44444444-4444-4444-8444-444444444444';
const OFFER = '55555555-5555-4555-8555-555555555555';
const UNIT = '66666666-6666-4666-8666-666666666666';

const lookups = {
  departments: new Map([[CAT, 'meat']]),
  slugs: new Map([[CAT, 'fresh-meat']]),
  names: new Map([[CAT, 'Fresh meat']]),
};

const item = (n: number, over: Record<string, unknown> = {}) => ({
  offerId: OFFER,
  productId: `p${n}`,
  sellerId: null,
  name: `Product ${n}`,
  shortText: null,
  categoryIds: [CAT],
  primaryImage: null,
  sellerName: 'Green Acre',
  badges: [],
  onlyLeft: null,
  price: { amount: '1890', currency: 'AUD' },
  priceFrom: false,
  cartVariantId: UNIT,
  special: null,
  rank: null,
  rating: null,
  ...over,
});

const showcase = (over: Record<string, unknown> = {}) => ({
  id: A,
  content: 'product',
  from: 'source',
  title: null,
  subtitle: null,
  source: { kind: 'specials' },
  icon: 'none',
  showAll: { kind: 'auto' },
  layout: 'carousel',
  rows: null,
  colour: { preset: 'plain' },
  cardSize: 'regular',
  card: null,
  devices: 'all',
  ranked: false,
  items: [item(1), item(2)],
  ...over,
});

describe('showcase ids of a page', () => {
  const placed = (id: unknown) => ({ module: 'showcase', config: { showcaseId: id } });
  it('lists each showcase once, in page order, lower case', () => {
    expect(
      showcaseIdsOf([
        placed(B),
        { module: 'product-shelf', config: {} },
        placed(A.toUpperCase()),
        placed(B),
        placed('not-an-id'),
      ]),
    ).toEqual([B, A]);
  });
  it('asks for at most eight', () => {
    const ids = Array.from(
      { length: 10 },
      (_, i) => `${String(i).repeat(8)}-1111-4111-8111-111111111111`,
    );
    expect(showcaseIdsOf(ids.map(placed))).toHaveLength(8);
  });
  it('builds one read for all of them', () => {
    expect(showcasesPath([A, B])).toBe(`search/showcases?ids=${A},${B}`);
  });
  it('asks for the titles in the buyer language, and never sends English or a malformed code', () => {
    expect(showcasesPath([A], 'fa')).toBe(`search/showcases?ids=${A}&language=fa`);
    // The request's locale carries Intl extensions; the read asks for the code alone.
    expect(showcasesPath([A], 'fa-u-ca-gregory-nu-latn')).toBe(
      `search/showcases?ids=${A}&language=fa`,
    );
    expect(showcasesPath([A], 'en')).toBe(`search/showcases?ids=${A}`);
    for (const language of ['FA', 'fa-IR', 'f', 'abcd', '../x']) {
      expect(showcasesPath([A], language)).toBe(`search/showcases?ids=${A}`);
    }
  });
});

describe('showcases of an answer', () => {
  it('uses the automatic title and link of the source when the admin gave none', () => {
    const [view] = showcasesOf({ showcases: [showcase()] }, lookups);
    expect(view?.title).toBe('Special prices');
    expect(view?.href).toBe('/offers');
    const [byCategory] = showcasesOf(
      { showcases: [showcase({ source: { kind: 'category', categoryId: CAT } })] },
      lookups,
    );
    expect(byCategory?.title).toBe('Fresh meat');
    expect(byCategory?.href).toBe('/c/fresh-meat');
  });

  it('marks the automatic title so the page writes it from the site texts', () => {
    const [auto] = showcasesOf({ showcases: [showcase()] }, lookups);
    expect(auto?.titleKey).toBe('specials');
    const [own] = showcasesOf({ showcases: [showcase({ title: 'Mine' })] }, lookups);
    expect(own?.titleKey).toBeUndefined();
  });

  it('carries the server clock and the Market zone, the answer own clock first', () => {
    const [drawn] = showcasesOf({ showcases: [showcase()] }, lookups, null, 1_700_000_000_000);
    expect(drawn?.card.serverNow).toBe(1_700_000_000_000);
    const [own] = showcasesOf(
      { now: '2026-12-28T10:00:00Z', timeZone: 'Australia/Brisbane', showcases: [showcase()] },
      lookups,
      null,
      1,
    );
    expect(own?.card.serverNow).toBe(Date.parse('2026-12-28T10:00:00Z'));
    expect(own?.card.timeZone).toBe('Australia/Brisbane');
    const [bad] = showcasesOf({ timeZone: 'Mars/Base', showcases: [showcase()] }, lookups);
    expect(bad?.card.timeZone).toBeUndefined();
  });

  it('takes the admin title, a site path for Show all, and drops another site', () => {
    const [own] = showcasesOf(
      {
        showcases: [
          showcase({ title: 'Weekend deals', showAll: { kind: 'path', path: '/offers?x=1' } }),
        ],
      },
      lookups,
    );
    expect(own?.title).toBe('Weekend deals');
    expect(own?.href).toBe('/offers?x=1');
    const [away] = showcasesOf(
      { showcases: [showcase({ showAll: { kind: 'path', path: 'https://evil.example' } })] },
      lookups,
    );
    expect(away?.href).toBeUndefined();
    const [off] = showcasesOf({ showcases: [showcase({ showAll: { kind: 'off' } })] }, lookups);
    expect(off?.href).toBeUndefined();
  });

  it('keeps the special end and the regular price the API sent, and nothing else', () => {
    const [view] = showcasesOf(
      {
        showcases: [
          showcase({
            items: [
              item(1, {
                price: { amount: '1890', currency: 'AUD' },
                special: {
                  variantId: UNIT,
                  regularPrice: { amount: '2400', currency: 'AUD' },
                  endsAt: '2026-12-28T13:00:00Z',
                },
              }),
              item(2, {
                special: { variantId: UNIT, regularPrice: null, endsAt: '2026-12-28T13:00:00Z' },
              }),
              item(3),
            ],
          }),
        ],
      },
      lookups,
    );
    const [one, two, three] = view?.items ?? [];
    expect(one?.wasPrice).toEqual({ amount: 2400, currency: 'AUD' });
    expect(one?.specialEndsAt).toBe('2026-12-28T13:00:00Z');
    expect(two?.wasPrice).toBeUndefined();
    expect(two?.onSpecial).toBe(true);
    expect(three?.specialEndsAt).toBeUndefined();
    expect(three?.onSpecial).toBeUndefined();
  });

  it('shows a sale and counts down to the end of the shown price', () => {
    const aud = (amount: string) => ({ amount, currency: 'AUD' });
    const sale = { from: aud('1500'), varies: false, was: null, endsAt: '2026-12-27T13:00:00Z' };
    const special = { variantId: UNIT, regularPrice: null, endsAt: '2026-12-28T13:00:00Z' };
    const [view] = showcasesOf(
      {
        showcases: [
          showcase({
            items: [
              item(1, { sale }),
              item(2, { sale, special }),
              item(3, { sale: { ...sale, endsAt: null }, special }),
              item(4, { sale: { ...sale, from: aud('9900') } }),
            ],
          }),
        ],
      },
      lookups,
    );
    expect(view?.items.map((card) => [card.price?.amount, card.specialEndsAt])).toEqual([
      [1500, '2026-12-27T13:00:00Z'],
      [1500, '2026-12-27T13:00:00Z'],
      [1500, '2026-12-28T13:00:00Z'],
      [1890, undefined],
    ]);
  });

  it('shows rank numbers only on a ranked list built from its own source', () => {
    const ranked = (over: Record<string, unknown> = {}) =>
      showcase({
        layout: 'ranked-list',
        ranked: true,
        items: [item(1, { rank: 1 }), item(2, { rank: 2 })],
        ...over,
      });
    expect(showcasesOf({ showcases: [ranked()] }, lookups)[0]?.items.map((i) => i.rank)).toEqual([
      1, 2,
    ]);
    expect(
      showcasesOf({ showcases: [ranked({ from: 'fallback' })] }, lookups)[0]?.items.map(
        (i) => i.rank,
      ),
    ).toEqual([undefined, undefined]);
    // The view says it was drawn from the fallback (the stats count those views apart).
    expect(
      showcasesOf({ showcases: [ranked({ from: 'fallback' })] }, lookups)[0]?.fromFallback,
    ).toBe(true);
    expect(showcasesOf({ showcases: [ranked()] }, lookups)[0]?.fromFallback).toBeUndefined();
    expect(
      showcasesOf({ showcases: [ranked({ layout: 'grid' })] }, lookups)[0]?.items.map(
        (i) => i.rank,
      ),
    ).toEqual([undefined, undefined]);
  });

  it('accepts a ready colour or a well-formed custom one, else plain', () => {
    const colour = (value: unknown) =>
      showcasesOf({ showcases: [showcase({ colour: value })] }, lookups)[0]?.colour;
    expect(colour({ preset: 'deal' })).toEqual({ preset: 'deal' });
    expect(colour({ preset: 'custom', background: '#5B2A86', text: '#FFFFFF' })).toEqual({
      preset: 'custom',
      background: '#5B2A86',
      text: '#FFFFFF',
    });
    expect(
      colour({ preset: 'custom', background: 'red; background: url(x)', text: '#FFFFFF' }),
    ).toEqual({
      preset: 'plain',
    });
    expect(colour({ preset: 'neon' })).toEqual({ preset: 'plain' });
  });

  it('reads the card switches: only an explicit false hides a detail', () => {
    const [view] = showcasesOf(
      { showcases: [showcase({ card: { timeLeft: false, addToCart: false, rating: true } })] },
      lookups,
    );
    expect(view?.card).toEqual({
      discountBadge: true,
      timeLeft: false,
      rating: true,
      addToCart: false,
    });
  });

  it('leaves out what it cannot draw: Tile row, brand content, no usable card', () => {
    const answer = {
      showcases: [
        showcase({ id: A, layout: 'tile-row' }),
        showcase({ id: B, content: 'brand' }),
        showcase({ id: C, items: [{ productId: 'x' }] }),
        showcase({ id: CAT, layout: 'grid' }),
      ],
    };
    expect(showcasesOf(answer, lookups).map((v) => v.id)).toEqual([CAT]);
    expect(showcasesOf({ showcases: 'nope' }, lookups)).toEqual([]);
    expect(showcasesOf(null, lookups)).toEqual([]);
  });
});

describe('home with showcases', () => {
  const page = {
    kind: 'page',
    page: {
      key: 'home',
      versionNo: 1,
      slots: [
        {
          key: 'main',
          kind: 'modules',
          modules: [
            { id: 'm1', module: 'showcase', config: { showcaseId: A } },
            { id: 'm2', module: 'showcase', config: { showcaseId: B } },
            { id: 'm3', module: 'showcase', config: { showcaseId: C } },
          ],
        },
      ],
    },
  };
  const ok = (body: unknown): ApiRead<unknown> => ({ kind: 'ok', body });
  const kinds = (sections: readonly HomeSection[]) =>
    sections.map((s) => (s.kind === 'showcase' ? `showcase:${s.view.id}` : s.kind));

  it('draws the showcases the answer holds, in page order, with no gap for a missing one', () => {
    const content = homeFrom({
      page: ok(page),
      tree: { kind: 'failed' },
      shelves: new Map(),
      showcases: ok({ showcases: [showcase({ id: C }), showcase({ id: A, layout: 'grid' })] }),
    });
    // The page order is A, B, C: A first, B (not live) absent, then C.
    expect(kinds(content.sections)).toEqual([`showcase:${A}`, `showcase:${C}`]);
  });

  it('shows one "didn\'t load" message when the showcases read failed', () => {
    const content = homeFrom({
      page: ok(page),
      tree: { kind: 'failed' },
      shelves: new Map(),
      showcases: { kind: 'failed', status: 503 },
    });
    expect(kinds(content.sections)).toEqual(['failed']);
  });

  it('draws a category showcase in the categories slot instead of the strip', () => {
    const content = homeFrom({
      page: ok({
        kind: 'page',
        page: {
          key: 'home',
          versionNo: 1,
          slots: [
            {
              key: 'categories',
              kind: 'modules',
              modules: [{ id: 'c', module: 'showcase', config: { showcaseId: A } }],
            },
          ],
        },
      }),
      tree: { kind: 'failed' },
      shelves: new Map(),
      showcases: ok({
        showcases: [
          showcase({
            content: 'category',
            layout: 'tile-row',
            source: { kind: 'chosen' },
            items: [],
            tiles: [{ id: CAT, slug: 'fresh-meat', name: 'Fresh meat', imageUrl: null }],
          }),
        ],
      }),
    });
    expect(kinds(content.sections)).toEqual([`showcase:${A}`]);
    expect(content.categories).toEqual([]);
  });

  it('draws the old shelves and category strip as before', () => {
    const content = homeFrom({
      page: ok({
        kind: 'page',
        page: {
          key: 'home',
          versionNo: 1,
          slots: [
            {
              key: 'categories',
              kind: 'modules',
              modules: [{ id: 'c', module: 'category-circles', config: {} }],
            },
          ],
        },
      }),
      tree: { kind: 'failed' },
      shelves: new Map(),
    });
    expect(kinds(content.sections)).toEqual(['failed']);
  });
});

describe('brand and category showcases', () => {
  const BRAND = '77777777-7777-4777-8777-777777777777';
  const IMG = '88888888-8888-4888-8888-888888888888';
  const tile = (over: Record<string, unknown> = {}) => ({
    id: BRAND,
    slug: 'saffron-co',
    name: 'Saffron Co',
    logoImageId: IMG,
    logoAlt: 'Saffron logo',
    imageUrl: null,
    ...over,
  });
  const brandImages = (id: string) => ({
    src: `https://img.test/${id}/l256.webp`,
    width: 256,
    height: 256,
  });
  const sources = { brandImages, media: 'https://img.test' };
  const brandShowcase = (over: Record<string, unknown> = {}) =>
    showcase({
      content: 'brand',
      layout: 'tile-row',
      source: { kind: 'chosen' },
      items: [],
      tiles: [tile()],
      ...over,
    });

  it('reads brand tiles: link and logo are built here from the slug and image id', () => {
    const [view] = showcasesOf({ showcases: [brandShowcase()] }, lookups, null, undefined, sources);
    expect(view?.content).toBe('brand');
    expect(view?.titleKey).toBe('brands');
    expect(view?.href).toBe('/brands');
    expect(view?.tiles).toEqual([
      {
        id: BRAND,
        name: 'Saffron Co',
        href: '/brands/saffron-co',
        logo: {
          src: `https://img.test/${IMG}/l256.webp`,
          width: 256,
          height: 256,
          alt: 'Saffron logo',
        },
      },
    ]);
  });

  it('drops a tile with a bad slug or id, and a showcase left with no tile', () => {
    const body = {
      showcases: [
        brandShowcase({ tiles: [tile({ slug: '../x' }), tile({ id: 'nope' })] }),
        brandShowcase({ id: B, tiles: [tile(), tile()] }),
      ],
    };
    const views = showcasesOf(body, lookups, null, undefined, sources);
    expect(views.map((v) => v.id)).toEqual([B]);
    expect(views[0]?.tiles).toHaveLength(1);
  });

  it('refuses a layout the content does not draw', () => {
    expect(
      showcasesOf(
        { showcases: [brandShowcase({ layout: 'grid' })] },
        lookups,
        null,
        undefined,
        sources,
      ),
    ).toEqual([]);
    expect(
      showcasesOf(
        { showcases: [showcase({ layout: 'tile-row' })] },
        lookups,
        null,
        undefined,
        sources,
      ),
    ).toEqual([]);
  });

  const PICTURE = '/catalog/category-images/AU/01990000-0000-7000-8000-0000000000aa';
  it('takes a category picture only from the media origin or the site, else the built-in art', () => {
    const cat = (imageUrl: string | null, id: string) =>
      tile({ id, slug: 'bakery', name: 'Bakery', logoImageId: null, imageUrl });
    const [view] = showcasesOf(
      {
        showcases: [
          showcase({
            content: 'category',
            layout: 'tile-row',
            source: { kind: 'chosen' },
            items: [],
            tiles: [
              cat('https://img.test/c/1.webp', BRAND),
              cat('https://evil.test/c.webp', A),
              cat('/art/c.webp', B),
              cat(`${PICTURE}/medium`, '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4aff'),
              cat(null, C),
            ],
          }),
        ],
      },
      lookups,
      null,
      undefined,
      sources,
    );
    expect(view?.tiles.map((t) => t.imageUrl)).toEqual([
      'https://img.test/c/1.webp',
      undefined,
      '/art/c.webp',
      // The API's own path (panel-site links PR 5) loads from the media origin, small.
      `https://img.test${PICTURE}/thumb`,
      undefined,
    ]);
    expect(view?.titleKey).toBe('categories');
    expect(view?.tiles[0]?.href).toBe('/c/bakery');
  });

  it('titles subcategories of one category with that category and links it', () => {
    const [view] = showcasesOf(
      {
        showcases: [
          showcase({
            content: 'category',
            layout: 'grid',
            rows: 2,
            source: { kind: 'subcategories', categoryId: CAT },
            items: [],
            tiles: [tile({ logoImageId: null })],
          }),
        ],
      },
      lookups,
      null,
      undefined,
      sources,
    );
    expect(view?.title).toBe('Fresh meat');
    expect(view?.titleKey).toBeUndefined();
    expect(view?.href).toBe('/c/fresh-meat');
  });
});

describe('related products rows (product page)', () => {
  it('words a related source by its own automatic title and keeps what the page decides by', () => {
    const [view] = showcasesOf(
      {
        showcases: [
          showcase({
            source: { kind: 'bought-together' },
            hideWhenSoldOut: true,
            items: [item(1), item(2), item(3), item(4)],
          }),
        ],
      },
      lookups,
    );
    expect(view).toMatchObject({
      title: 'Usually bought together',
      titleKey: 'bought-together',
      sourceKind: 'bought-together',
      hideWhenSoldOut: true,
    });
    expect(view?.fromFallback).toBeUndefined();
  });

  it('marks a fallback and leaves the switch out when the API does not set it', () => {
    const [view] = showcasesOf(
      {
        showcases: [
          showcase({
            from: 'fallback',
            title: 'More from this store',
            source: { kind: 'same-seller' },
          }),
        ],
      },
      lookups,
    );
    expect(view).toMatchObject({
      title: 'More from this store',
      sourceKind: 'same-seller',
      fromFallback: true,
    });
    expect(view?.titleKey).toBeUndefined();
    expect(view?.hideWhenSoldOut).toBeUndefined();
  });
});
