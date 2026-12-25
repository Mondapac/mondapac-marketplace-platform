import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Money } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OfferHit } from '../domain/offer-document';
import type { NamedCategory } from '../domain/scope-counts';
import { ConfigSearchPolicy } from '../infrastructure/config-search-policy';
import type { CandidateScope } from './ports/offer-candidates.reader';
import type { UnitSpecial } from './ports/special-prices';
import type { WasAsk } from './ports/was-price-check';
import type {
  DirectorySourceStore,
  DirectoryStoreOffer,
  StoreOfferWords,
} from './ports/store-directory-sources';
import { OffersReader, OFFERS_TTL_MS, type OffersDependencies } from './offers-reader';
import { StubCardFacts } from './testing/stub-card-facts';
import { StubSalePrices } from './testing/stub-sale-prices';
import { ListOffers } from './use-cases/list-offers.use-case';

// The Offers page read (marketing plan PR 2.6) in memory on both Market fixtures: which products are
// on it (a special of pricing, a sale of promotions, never the candidate alone), the filters and
// their counts, the stores' own offers as lines, and what a source that fails does.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-20T00:00:00Z');
const ENDS = T0.add({ hours: 48 });

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const offer = (n: number) => id<'Offer'>(0x1000 + n);
const variant = (n: number) => id<'Variant'>(0x2000 + n);
const product = (n: number) => id<'Product'>(0x900 + n);
const [FARM, BAKERY] = [id<'Seller'>(0x51), id<'Seller'>(0x52)];
const [MEAT, BEEF, BREAD] = [id<'Category'>(0xca), id<'Category'>(0xcb), id<'Category'>(0xcc)];
const BRAND = id<'Brand'>(0xba);
const TREE: readonly NamedCategory[] = [
  { id: MEAT, parentId: null, name: 'Meat' },
  { id: BEEF, parentId: MEAT, name: 'Beef' },
  { id: BREAD, parentId: null, name: 'Bread' },
];

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('the Offers page in market %s', (code, currency) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const visitor = testCallContext(market, 'anonymous', 'offers-page-abcdef');
  const money = (amount: bigint): Money => ({ amount, currency });
  const store = (
    sellerId: Id<'Seller'>,
    slug: string,
    serviceAreaCode: string,
  ): DirectorySourceStore => ({
    sellerId,
    slug,
    name: `The ${slug}`,
    serviceAreaCode,
    serviceAreaName: serviceAreaCode.toUpperCase(),
    sellingSince: 2026,
    firstApprovedAt: T0,
    logo: null,
    activityIds: [],
  });
  const words = (over: Partial<StoreOfferWords> = {}): StoreOfferWords => ({
    kind: 'buy-get',
    reward: { kind: 'percent', bps: 10_000 },
    cap: null,
    minSpend: null,
    buyQty: 2,
    getQty: 1,
    groupQty: null,
    setQty: null,
    usesPerCustomer: null,
    timesPerOrder: null,
    combinable: true,
    endsAt: null,
    ...over,
  });

  let clock: FixedClock;
  let documents: (OfferHit & { readonly price: bigint; readonly inStock: boolean })[];
  let stores: readonly DirectorySourceStore[] | null;
  let specials: Map<string, UnitSpecial>;
  let pricingUp: boolean;
  let onSpecial: ReadonlySet<Id<'Offer'>> | null;
  let storeOffers: readonly DirectoryStoreOffer[] | null;
  let tree: readonly NamedCategory[] | null;
  let hidden: Set<Id<'Offer'>>;
  let sales: StubSalePrices;
  let wasAsked: (readonly WasAsk[])[];
  let compositions: number;
  let brandProducts: readonly Id<'Product'>[] | null;
  let list: ListOffers;

  const add = (
    n: number,
    over: Partial<OfferHit> & { price?: bigint; inStock?: boolean } = {},
  ): OfferHit => {
    const hit = {
      offerId: offer(n),
      productId: product(n),
      sellerId: FARM,
      name: `Product ${n}`,
      shortText: null,
      categoryIds: [BEEF],
      rank: 0,
      price: 1000n,
      inStock: true,
      ...over,
    };
    documents.push(hit);
    return hit;
  };
  const unit = (n: number) => ({ offerId: offer(n), variantId: variant(n) });
  const putOnSpecial = (n: number, price = 800n) => {
    specials.set(`${offer(n)}/${variant(n)}`, {
      price: money(price),
      taxInclusive: true,
      endsAt: ENDS,
      regularPrice: money(1000n),
    });
    onSpecial = new Set([...(onSpecial ?? []), offer(n)]);
  };
  const inScope =
    ({ sellerIds, productIds, categoryIds }: CandidateScope) =>
    (hit: OfferHit) =>
      (sellerIds === null || sellerIds.includes(hit.sellerId)) &&
      (productIds === null || productIds.includes(hit.productId)) &&
      (categoryIds === null || hit.categoryIds.some((one) => categoryIds.includes(one)));

  beforeEach(() => {
    clock = new FixedClock(T0);
    documents = [];
    stores = [store(FARM, 'farm', 'north'), store(BAKERY, 'bakery', 'south')];
    specials = new Map();
    pricingUp = true;
    onSpecial = new Set();
    storeOffers = [];
    tree = TREE;
    hidden = new Set();
    sales = new StubSalePrices();
    wasAsked = [];
    compositions = 0;
    brandProducts = [];
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      clock,
      policy: new ConfigSearchPolicy(markets),
      candidates: {
        candidates: (
          _market: MarketContext,
          offerIds: readonly Id<'Offer'>[],
          scopes: readonly CandidateScope[],
          limit: number,
        ) =>
          Promise.resolve(
            documents
              .filter(
                (hit) =>
                  offerIds.includes(hit.offerId) || scopes.some((scope) => inScope(scope)(hit)),
              )
              .slice(0, limit),
          ),
      },
      visibility: {
        visible: (_context: CallContext, hits: readonly { readonly offerId: Id<'Offer'> }[]) =>
          Promise.resolve(
            new Set(hits.filter((hit) => !hidden.has(hit.offerId)).map((hit) => hit.offerId)),
          ),
      },
      sellUnits: {
        sellUnitsOf: (_market: MarketContext, offerIds: readonly Id<'Offer'>[]) =>
          Promise.resolve(
            new Map(
              documents
                .filter((hit) => offerIds.includes(hit.offerId))
                .map((hit) => [
                  hit.offerId,
                  {
                    facetCodes: [],
                    variants: [
                      {
                        variantId: id<'Variant'>(
                          Number.parseInt(hit.offerId.slice(-4), 16) + 0x1000,
                        ),
                        position: 0,
                        facetCodes: [],
                        gtin: null,
                        inStock: hit.inStock,
                        price: money(hit.price),
                      },
                    ],
                  },
                ]),
            ),
          ),
      },
      prices: {
        specials: () => Promise.resolve(pricingUp ? { specials, priced: new Set() } : null),
      },
      sales,
      wasPrice: {
        eligible: (_context: CallContext, asks: readonly WasAsk[]) => {
          wasAsked.push(asks);
          return Promise.resolve(asks.map(() => true));
        },
      },
      images: { of: () => Promise.resolve(new Map()) },
      cards: new StubCardFacts(),
      categories: {
        subtreeOf: (_context: CallContext, categoryId: Id<'Category'>) =>
          Promise.resolve(categoryId === MEAT ? [MEAT, BEEF] : [categoryId]),
      },
      categoryTree: { tree: () => Promise.resolve(tree) },
      brands: {
        productIdsOfBrand: () =>
          Promise.resolve(
            brandProducts === null ? null : { productIds: brandProducts, truncated: false },
          ),
      },
      directorySources: {
        stores: () => {
          compositions += 1;
          return Promise.resolve(stores);
        },
        offersOnSpecial: () => Promise.resolve(onSpecial),
        storeOffers: () => Promise.resolve(storeOffers),
      },
      storeDocuments: {
        offerCounts: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) =>
          Promise.resolve(
            new Map(
              sellerIds.flatMap((sellerId): [Id<'Seller'>, number][] => {
                const count = documents.filter((hit) => hit.sellerId === sellerId).length;
                return count === 0 ? [] : [[sellerId, count]];
              }),
            ),
          ),
        productsOfSellers: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) =>
          Promise.resolve(
            new Map(
              sellerIds.map((sellerId) => [
                sellerId,
                new Set(
                  documents.filter((hit) => hit.sellerId === sellerId).map((hit) => hit.productId),
                ),
              ]),
            ),
          ),
      },
    } as unknown as OffersDependencies;
    list = new ListOffers(gate, deps, new OffersReader(deps));
  });

  const page = async (input: object = {}) => {
    const answer = await list.execute(visitor, input);
    if (!answer.ok) throw new Error(answer.error.code);
    return answer.value;
  };
  const names = async (input: object = {}) => (await page(input)).items.map((item) => item.name);

  it('shows a special with its end and earlier price, and a sale with the price before it', async () => {
    add(1);
    add(2);
    putOnSpecial(1);
    sales.scopes_ = [
      { sellerIds: [FARM], productIds: [product(2)], categoryIds: [], brandIds: [] },
    ];
    sales.set(unit(2), money(700n), ENDS);

    const { items, total, hasMore } = await page();

    expect(items).toEqual([
      expect.objectContaining({
        productId: product(1),
        variantId: variant(1),
        price: money(800n),
        regularPrice: money(1000n),
        sale: null,
        specialEndsAt: ENDS,
      }),
      expect.objectContaining({
        productId: product(2),
        price: money(1000n),
        regularPrice: null,
        sale: { from: money(700n), varies: false, was: money(1000n), endsAt: ENDS },
        specialEndsAt: null,
      }),
    ]);
    expect([total, hasMore]).toEqual([2, false]);
    // The was-price rule is asked once for the whole page, for the price before the offer.
    expect(wasAsked.map((asks) => asks.map((ask) => ask.price.amount))).toEqual([[1000n, 1000n]]);
  });

  it('never shows a candidate that costs no less: no sale answered, out of stock, not shown now', async () => {
    for (const n of [1, 2, 3, 4]) add(n, n === 2 ? { inStock: false } : {});
    hidden.add(offer(3));
    onSpecial = new Set([offer(1), offer(2), offer(3), offer(4)]);
    for (const n of [2, 3, 4]) putOnSpecial(n);
    expect(await names()).toEqual(['Product 4']);
  });

  it('finds the goods of a sale by product, category with what is below it, and brand', async () => {
    add(1);
    add(2, { categoryIds: [BREAD] });
    add(3, { sellerId: BAKERY });
    for (const n of [1, 2, 3]) sales.set(unit(n), money(900n));
    const scope = { sellerIds: null, productIds: [], categoryIds: [], brandIds: [] };
    const found = async (over: object) => {
      sales.scopes_ = [{ ...scope, ...over }];
      clock.set(clock.now().add({ milliseconds: OFFERS_TTL_MS }));
      return (await names()).sort();
    };
    expect(await found({ sellerIds: [FARM], categoryIds: [MEAT] })).toEqual(['Product 1']);
    expect(await found({ categoryIds: [BREAD] })).toEqual(['Product 2']);
    brandProducts = [product(3)];
    expect(await found({ brandIds: [BRAND] })).toEqual(['Product 3']);
    expect(await found({})).toEqual(['Product 1', 'Product 2', 'Product 3']);
  });

  it('lets the stores take turns and cuts pages after the filters', async () => {
    for (const n of [1, 2, 3]) add(n);
    add(4, { sellerId: BAKERY, categoryIds: [BREAD] });
    for (const n of [1, 2, 3, 4]) putOnSpecial(n);
    const first = await page({ limit: 3 });
    expect(first.items.map((item) => item.name)).toEqual(['Product 1', 'Product 4', 'Product 2']);
    expect([first.hasMore, first.total]).toEqual([true, 4]);
    expect(await names({ limit: 3, page: 2 })).toEqual(['Product 3']);
    expect(await names({ category: MEAT })).toEqual(['Product 1', 'Product 2', 'Product 3']);
    expect(await names({ area: 'south' })).toEqual(['Product 4']);
    expect(await names({ store: 'bakery' })).toEqual(['Product 4']);
    expect(await names({ store: 'nobody' })).toEqual([]);
  });

  it('counts each choice of a filter with the other filters as they are', async () => {
    for (const n of [1, 2]) add(n);
    add(3, { categoryIds: [BREAD] });
    add(4, { sellerId: BAKERY, categoryIds: [BREAD] });
    for (const n of [1, 2, 3, 4]) putOnSpecial(n);
    expect((await page()).facets).toEqual({
      categories: [
        { id: MEAT, count: 2 },
        { id: BREAD, count: 2 },
      ],
      areas: [
        { code: 'north', name: 'NORTH', count: 3 },
        { code: 'south', name: 'SOUTH', count: 1 },
      ],
    });
    expect((await page({ area: 'south', category: BREAD })).facets).toEqual({
      categories: [{ id: BREAD, count: 1 }],
      areas: [
        { code: 'north', name: 'NORTH', count: 1 },
        { code: 'south', name: 'SOUTH', count: 1 },
      ],
    });
  });

  it('answers the offers of stores as lines, with the first of their products', async () => {
    for (const n of [1, 2, 3, 4]) add(n);
    add(5, { sellerId: BAKERY });
    const some = { productIds: [1, 2, 3, 4, 9].map(product), needsEveryProduct: false };
    storeOffers = [
      { sellerId: FARM, ...some, terms: words() },
      { sellerId: FARM, ...some, terms: null }, // told as a price, or not the seller's own money
      { sellerId: FARM, productIds: [product(9)], needsEveryProduct: false, terms: words() },
      {
        sellerId: FARM,
        productIds: [product(1), product(9)],
        needsEveryProduct: true,
        terms: words({ kind: 'bundle' }),
      },
      {
        sellerId: BAKERY,
        productIds: [],
        needsEveryProduct: false,
        terms: words({ kind: 'cart', minSpend: money(5000n), endsAt: ENDS }),
      },
      { sellerId: id<'Seller'>(0x99), ...some, terms: words() }, // a store that does not sell now
    ];
    const line = (over: object) => expect.objectContaining(over) as unknown;
    const [soonest, farm] = [
      line({ store: { slug: 'bakery', name: 'The bakery' }, productCount: 0, products: [] }),
      line({
        store: { slug: 'farm', name: 'The farm' },
        words: words(),
        productCount: 4,
        products: [1, 2, 3].map((n) => ({ productId: product(n), name: `Product ${n}` })),
      }),
    ];
    expect((await page()).storeOffers).toEqual([soonest, farm]);
    expect((await page({ store: 'farm' })).storeOffers).toEqual([farm]);
    expect((await page({ area: 'south' })).storeOffers).toEqual([soonest]);
    // A line is about a store, so a category or a later page has none.
    expect((await page({ category: MEAT })).storeOffers).toEqual([]);
    expect((await page({ page: 2 })).storeOffers).toEqual([]);
  });

  it('composes once a minute for everyone, and prices every page again', async () => {
    add(1);
    add(2);
    putOnSpecial(1);
    putOnSpecial(2);
    await Promise.all([page(), page()]);
    specials.delete(`${offer(1)}/${variant(1)}`); // its special has just ended
    expect(await names()).toEqual(['Product 2']);
    expect(compositions).toBe(1);
    clock.set(T0.add({ milliseconds: OFFERS_TTL_MS }));
    expect((await page()).total).toBe(1);
    expect(compositions).toBe(2);
  });

  it('still shows the specials, and asks again soon, when promotions or the tree cannot answer', async () => {
    add(1);
    putOnSpecial(1);
    sales.failing = true;
    sales.scopes_ = null;
    storeOffers = null;
    tree = null;
    expect(await names()).toEqual(['Product 1']);
    clock.set(T0.add({ seconds: 5 }));
    await page();
    expect(compositions).toBe(2);
  });

  it.each([
    ['pricing', () => (pricingUp = false)],
    ['the specials', () => (onSpecial = null)],
    ['sellers', () => (stores = null)],
  ])('is unavailable, never an empty page, when %s cannot answer', async (_name, breakIt) => {
    add(1);
    putOnSpecial(1);
    breakIt();
    expect(await list.execute(visitor, {})).toEqual({
      ok: false,
      error: { code: 'search.unavailable' },
    });
  });

  it.each([
    [{ category: 'x' }, 'category'],
    [{ area: 'no spaces' }, 'area'],
    [{ store: 'Not_A_Slug' }, 'store'],
    [{ limit: 25 }, 'limit'],
    [{ page: 101 }, 'page'],
  ])('refuses %j', async (input, path) => {
    expect(await list.execute(visitor, input)).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path }] },
    });
    expect(compositions).toBe(0);
  });
});
