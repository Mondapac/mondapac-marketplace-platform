import { Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  RawReadName,
  RawReadParams,
  RawReadPort,
  RawReadRow,
} from '../../../platform/persistence/raw-reads/raw-read-port';
import type { ShowcaseBrandCard, ShowcaseCategory } from '../../catalog';
import type {
  LiveShowcase,
  ShowcaseConfig,
  ShowcaseHealthReport,
  ShowcaseItems,
} from '../../storefront';
import type { OfferHit } from '../domain/offer-document';
import { parseShowcasesQuery, SHOWCASE_CACHE_MS } from '../domain/showcase-query';
import { ConfigSearchPolicy } from '../infrastructure/config-search-policy';
import { RawOfferSearchReader } from '../infrastructure/raw-offer-search.reader';
import { PagePreviewController } from '../presentation/page-preview.controller';
import { RATE_LIMIT_CLASS } from '../../../platform/rate-limit/rate-limit.decorator';
import type { BrandProducts } from './ports/brand-products';
import type { OfferSearchRequest } from './ports/offer-search.reader';
import type { HitSellUnits, OfferVariantReader } from './ports/offer-variant.reader';
import type { ShelfDocumentsReader } from './ports/shelf-documents.reader';
import type { ShelfSources, ShelfSpecial } from './ports/shelf-sources';
import type { ShowcaseTiles } from './ports/showcase-tiles';
import type {
  SalesRankPage,
  SalesRanks,
  ShowcaseDefinitions,
  ShowcaseDocumentsReader,
} from './ports/showcase-sources';
import { ShowcaseCache } from './showcase-cache';
import type { ShowcaseDependencies } from './showcase-dependencies';
import { dedupeShowcases, type BuiltProductShowcase } from './showcase-products';
import { StubCardFacts } from './testing/stub-card-facts';
import { StubSalePrices } from './testing/stub-sale-prices';
import { ListShowcases, type ShowcaseView } from './use-cases/list-showcases.use-case';
import { CheckShowcaseHealth } from './use-cases/check-showcase-health.use-case';
import { PreviewShowcase } from './use-cases/preview-showcase.use-case';
import { ViewPagePreview } from './use-cases/view-page-preview.use-case';
import { ListPersonalShowcase } from './use-cases/list-personal-showcase.use-case';
import { ListPersonalShowcaseGuest } from './use-cases/list-personal-showcase-guest.use-case';
import type { PersonalSignals, PersonalViews } from './ports/personal-signals';

// The showcase reads (design v5, sections 5, 7 and 8) in memory, on both Market fixtures: the
// request names only ids; each live showcase is built from its own source, re-checked, filtered,
// ordered and capped; a short source falls back (own title, no ranks) or hides; a ranked list is
// only ordering's sales ranks, never filled; the page de-duplication runs in the order asked; the
// answer is cached under the live version and state counter, never past a special's end.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T00:00:00Z');

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const offer = (n: number) => id<'Offer'>(0x1000 + n);
const product = (n: number) => id<'Product'>(0x900 + n);
const variant = (n: number) => id<'Variant'>(0x2000 + n);
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const CATEGORY = id<'Category'>(0xca);
const OTHER_CATEGORY = id<'Category'>(0xcb);
const SHOWCASE_1 = id<'StorefrontShowcase'>(0x5c1);
const SHOWCASE_2 = id<'StorefrontShowcase'>(0x5c2);
const EDITOR = id<'Account'>(0xed);

const hit = (
  n: number,
  {
    seller = SELLER_A,
    categories = [CATEGORY],
  }: { seller?: Id<'Seller'>; categories?: Id<'Category'>[] } = {},
): OfferHit => ({
  offerId: offer(n),
  productId: product(n),
  sellerId: seller,
  name: `Product ${n.toString().padStart(3, '0')}`,
  shortText: null,
  categoryIds: categories,
  rank: 0,
});

class MemoryShelves implements ShelfDocumentsReader {
  documents: OfferHit[] = [];
  readonly reads: string[] = [];
  byOfferIds(_market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    this.reads.push('byOfferIds');
    return Promise.resolve(this.documents.filter((d) => offerIds.includes(d.offerId)));
  }
  byProductId(_market: MarketContext, productId: Id<'Product'>, limit: number) {
    this.reads.push('byProductId');
    return Promise.resolve(this.documents.filter((d) => d.productId === productId).slice(0, limit));
  }
  browseBySeller(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.documents.filter((d) => d.sellerId === sellerId));
  }
  browseByProducts(_market: MarketContext, productIds: readonly Id<'Product'>[]) {
    return Promise.resolve(this.documents.filter((d) => productIds.includes(d.productId)));
  }
  byProductIds(_market: MarketContext, productIds: readonly Id<'Product'>[], perProduct: number) {
    return Promise.resolve(
      productIds.flatMap((productId) =>
        this.documents.filter((d) => d.productId === productId).slice(0, perProduct),
      ),
    );
  }
  browseAll(): Promise<readonly OfferHit[]> {
    return Promise.resolve([]);
  }
}

/** `search.offer-browse` over the documents in memory: a category's Offers by name. */
class MemoryRawReads implements RawReadPort {
  constructor(private readonly shelves: MemoryShelves) {}
  rawRead<K extends RawReadName>(
    _market: MarketContext,
    name: K,
    params: RawReadParams<K>,
  ): Promise<RawReadRow<K>[]> {
    if (name !== 'search.offer-browse') return Promise.reject(new Error(`unexpected ${name}`));
    const { categoryIds, limit, offset } = params as RawReadParams<'search.offer-browse'>;
    const from = Number(offset);
    const rows = this.shelves.documents
      .filter((d) => d.categoryIds.some((c) => categoryIds.includes(c)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(from, from + Number(limit));
    return Promise.resolve(rows as unknown as RawReadRow<K>[]);
  }
}

/**
 * The real reader, with its own bounds, that also keeps what it was asked. A stand-in without the
 * bounds once hid that every category showcase asked for more than the reader gives.
 */
class RecordingReader extends RawOfferSearchReader {
  readonly requests: OfferSearchRequest[] = [];
  constructor(shelves: MemoryShelves) {
    super(new MemoryRawReads(shelves));
  }
  override search(market: MarketContext, request: OfferSearchRequest) {
    this.requests.push(request);
    return super.search(market, request);
  }
}

class StubSources implements ShelfSources {
  specials_: ShelfSpecial[] | null = [];
  calls = 0;
  bestSellingOfferIds(): Promise<readonly Id<'Offer'>[] | null> {
    return Promise.resolve([]);
  }
  boughtTogetherOfferIds() {
    return Promise.resolve([]);
  }
  specials() {
    this.calls += 1;
    return Promise.resolve(this.specials_);
  }
}

/** Ordering's ranks of each period, paged like the facade (`afterRank`, `limit`). */
class StubRanks implements SalesRanks {
  ranked = new Map<string, Id<'Offer'>[]>();
  failing = false;
  readonly pages: { period: string; afterRank: number; limit: number }[] = [];
  page(_context: CallContext, period: string, afterRank: number, limit: number) {
    this.pages.push({ period, afterRank, limit });
    if (this.failing) return Promise.resolve(null);
    const all = this.ranked.get(period) ?? [];
    const offerIds = all.slice(afterRank, afterRank + limit);
    const next = afterRank + limit < all.length ? afterRank + limit : null;
    return Promise.resolve({ offerIds, nextAfterRank: next } satisfies SalesRankPage);
  }
  /** Ordering's product pairs by product (most buyers first); a failing read answers null. */
  pairs = new Map<Id<'Product'>, Id<'Product'>[]>();
  readonly pairsAsked: { productId: Id<'Product'>; limit: number }[] = [];
  boughtTogether(_context: CallContext, productId: Id<'Product'>, limit: number) {
    this.pairsAsked.push({ productId, limit });
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve((this.pairs.get(productId) ?? []).slice(0, limit));
  }
}

class StubDefinitions implements ShowcaseDefinitions {
  live_: LiveShowcase[] = [];
  failing = false;
  readonly asked: (readonly string[])[] = [];
  readonly languages: (string | null | undefined)[] = [];
  live(_context: CallContext, ids: readonly Id<'StorefrontShowcase'>[], language?: string | null) {
    this.asked.push(ids);
    this.languages.push(language);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(
      ids.flatMap((wanted) => this.live_.filter((showcase) => showcase.id === wanted)),
    );
  }
  allLive() {
    return Promise.resolve(this.failing ? null : this.live_);
  }
  recorded: ShowcaseHealthReport[][] = [];
  recordHealth(_context: CallContext, reports: readonly ShowcaseHealthReport[]) {
    this.recorded.push([...reports]);
    return Promise.resolve(reports.length);
  }
}

class StubDocuments implements ShowcaseDocumentsReader {
  listed = new Map<Id<'Offer'>, number>();
  topRated: Id<'Product'>[] = [];
  stars = new Map<Id<'Product'>, { count: number; sum: number }>();
  constructor(private readonly shelves: MemoryShelves) {}
  newest(_market: MarketContext, _categoryIds: unknown, limit: number) {
    const at = (d: OfferHit) => this.listed.get(d.offerId) ?? 0;
    return Promise.resolve(
      [...this.shelves.documents].sort((a, b) => at(b) - at(a)).slice(0, limit),
    );
  }
  listedAt(_market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    return Promise.resolve(
      new Map(
        offerIds.flatMap((o) => (this.listed.has(o) ? [[o, this.listed.get(o)!] as const] : [])),
      ),
    );
  }
  topRatedProductIds(_market: MarketContext, limit: number) {
    return Promise.resolve(this.topRated.slice(0, limit));
  }
  ratings(_market: MarketContext, productIds: readonly Id<'Product'>[]) {
    return Promise.resolve(
      new Map(
        productIds.flatMap((p) => (this.stars.has(p) ? [[p, this.stars.get(p)!] as const] : [])),
      ),
    );
  }
}

/** Catalog's brand cards (active, with a live product) and the live public category tree. */
class StubTiles implements ShowcaseTiles {
  brands = new Map<string, ShowcaseBrandCard>();
  brandOf = new Map<Id<'Product'>, Id<'Brand'>>();
  tree: ShowcaseCategory[] = [];
  picked = new Map<Id<'Product'>, readonly Id<'Product'>[]>();
  failing = false;
  readonly asked: (readonly string[])[] = [];
  brandCards(_context: CallContext, brandIds: readonly string[]) {
    this.asked.push(brandIds);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(
      brandIds.flatMap((b) => (this.brands.has(b) ? [this.brands.get(b)!] : [])),
    );
  }
  brandsOfProducts(_context: CallContext, productIds: readonly Id<'Product'>[]) {
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(
      new Map(
        productIds.flatMap((p) =>
          this.brandOf.has(p) ? [[p, this.brandOf.get(p)!] as const] : [],
        ),
      ),
    );
  }
  pickedProducts(_context: CallContext, productId: Id<'Product'>) {
    return Promise.resolve(this.failing ? null : (this.picked.get(productId) ?? []));
  }
  /** The category names of a language, by category id. */
  readonly namesIn = new Map<string, ReadonlyMap<string, string>>();
  readonly treeLanguages: (string | null)[] = [];
  categories(_context: CallContext, language: string | null) {
    this.treeLanguages.push(language);
    const names = this.namesIn.get(language ?? '');
    return Promise.resolve(
      this.failing
        ? null
        : this.tree.map((node) => ({ ...node, name: names?.get(node.id) ?? node.name })),
    );
  }
}

class StubSellUnits implements OfferVariantReader {
  units = new Map<Id<'Offer'>, HitSellUnits>();
  sellUnitsOf(_market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    return Promise.resolve(
      new Map(
        offerIds.flatMap((o) => (this.units.has(o) ? [[o, this.units.get(o)!] as const] : [])),
      ),
    );
  }
  unitsWithGtin() {
    return Promise.resolve([]);
  }
  hitsOf() {
    return Promise.resolve([]);
  }
}

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('storefront showcases read in market %s', (code, currency) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const rule = declaration.rule;
      const held =
        context.actor.kind === 'authenticated' && context.actor.accountId === EDITOR
          ? ['storefront.showcase.edit']
          : [];
      const allowed = rule.kind !== 'permissions' || rule.allOf.every((key) => held.includes(key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const anonymous = testCallContext(market, 'anonymous', 'showcase-anon-abcd');
  const editor = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: EDITOR,
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'showcase-editor-abcd',
  );

  let clock: FixedClock;
  let shelves: MemoryShelves;
  let sources: StubSources;
  let ranks: StubRanks;
  let definitions: StubDefinitions;
  let documents: StubDocuments;
  let sellUnits: StubSellUnits;
  let hidden: Set<Id<'Offer'>>;
  let wasEligible: Set<Id<'Variant'>>;
  let brandProducts: Id<'Product'>[];
  let cards: StubCardFacts;
  let sales: StubSalePrices;
  let tiles: StubTiles;
  let deps: ShowcaseDependencies;

  const price = (amount: bigint, inStock = true): HitSellUnits => ({
    facetCodes: [],
    variants: [
      {
        variantId: variant(0),
        position: 0,
        facetCodes: [],
        gtin: null,
        inStock,
        price: { amount, currency },
      },
    ],
  });

  beforeEach(() => {
    clock = new FixedClock(T0);
    shelves = new MemoryShelves();
    sources = new StubSources();
    ranks = new StubRanks();
    definitions = new StubDefinitions();
    documents = new StubDocuments(shelves);
    sellUnits = new StubSellUnits();
    hidden = new Set();
    wasEligible = new Set();
    brandProducts = [];
    cards = new StubCardFacts();
    sales = new StubSalePrices();
    tiles = new StubTiles();
    const brands: BrandProducts = {
      productIdsOf: () => Promise.resolve({ productIds: [], truncated: false }),
      productIdsOfBrand: () => Promise.resolve({ productIds: brandProducts, truncated: false }),
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      reader: new RecordingReader(shelves),
      shelves,
      sources,
      visibility: {
        visible: (_context, offers) =>
          Promise.resolve(
            new Set(offers.filter((o) => !hidden.has(o.offerId)).map((o) => o.offerId)),
          ),
      },
      policy: new ConfigSearchPolicy(markets),
      variants: {
        published: (_context, offerIds) =>
          Promise.resolve(
            new Map(offerIds.map((o) => [o, new Set([variant(0), variant(1)])] as const)),
          ),
      },
      sellUnits,
      images: { of: () => Promise.resolve(new Map()) },
      categories: { subtreeOf: (_context, categoryId) => Promise.resolve([categoryId]) },
      cards,
      sales,
      wasPrice: {
        eligible: (_context, asks) =>
          Promise.resolve(asks.map(({ variantId }) => wasEligible.has(variantId))),
      },
      definitions,
      ranks,
      brands,
      documents,
      tiles,
      cache: new ShowcaseCache(),
      clock,
    };
  });

  const config = (overrides: Partial<ShowcaseConfig> = {}): ShowcaseConfig => ({
    title: null,
    subtitle: null,
    icon: 'none',
    showAll: { kind: 'auto' },
    source: { kind: 'new-arrivals' },
    filters: {
      categoryId: null,
      includeSubcategories: true,
      brandId: null,
      sellerId: null,
      priceMin: null,
      priceMax: null,
      specialsOnly: false,
      inStockOnly: false,
    },
    order: 'source',
    limit: 4,
    minimum: 2,
    perSellerLimit: null,
    fallback: null,
    layout: 'carousel',
    rows: null,
    colour: { preset: 'plain' },
    cardSize: 'regular',
    card: {
      discountBadge: true,
      wasPrice: true,
      timeLeft: true,
      rating: true,
      sellerName: true,
      addToCart: true,
      fewLeft: true,
    },
    devices: 'all',
    ...overrides,
  });
  const live = (
    showcaseId: Id<'StorefrontShowcase'>,
    settings: ShowcaseConfig,
    items: Partial<ShowcaseItems> = {},
    extra: Partial<LiveShowcase> = {},
  ): LiveShowcase => ({
    id: showcaseId,
    content: 'product',
    versionId: id<'StorefrontShowcaseVersion'>(0x7e0),
    stateCounter: 1,
    endsAt: null,
    config: settings,
    items: { chosen: [], pinned: [], excluded: [], ...items },
    translated: null,
    ...extra,
  });
  const list = async (query: Record<string, string>) => {
    const result = await new ListShowcases(gate, deps).execute(anonymous, query);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.showcases;
  };
  const offersOf = (view: ShowcaseView | undefined) => view?.items.map((item) => item.offerId);

  it.each([
    ['category', { kind: 'category', categoryId: CATEGORY, includeSubcategories: true }],
    ['page-context', { kind: 'page-context' }],
  ] as const)('shows a "%s" showcase, read as deep as its window', async (_kind, source) => {
    // More documents than one search page: the first 200 by name are of another seller.
    shelves.documents = Array.from({ length: 230 }, (_, n) =>
      hit(n + 1, { seller: n < 200 ? SELLER_A : SELLER_B }),
    );
    const settings = config({ source });
    definitions.live_ = [
      live(SHOWCASE_1, settings),
      live(SHOWCASE_2, { ...settings, filters: { ...settings.filters!, sellerId: SELLER_B } }),
    ];

    const [all, filtered] = await list({
      ids: `${SHOWCASE_1},${SHOWCASE_2}`,
      category: CATEGORY,
    });

    expect(offersOf(all)).toEqual([1, 2, 3, 4].map(offer));
    expect(offersOf(filtered)).toEqual([201, 202, 203, 204].map(offer));
  });
  const documentsFor = (...numbers: number[]) => {
    shelves.documents = numbers.map((n) => hit(n));
    numbers.forEach((n, index) => {
      documents.listed.set(offer(n), 1000 - index);
      sellUnits.units.set(offer(n), price(BigInt(100 * (index + 1))));
    });
  };

  it("takes only showcase ids (at most 8), the page category and the buyer's language", () => {
    expect(parseShowcasesQuery({ ids: `${SHOWCASE_1},${SHOWCASE_2}` })).toEqual({
      ok: true,
      value: {
        showcaseIds: [SHOWCASE_1, SHOWCASE_2],
        pageCategoryId: null,
        excludeProductId: null,
        language: null,
      },
    });
    expect(parseShowcasesQuery({ ids: SHOWCASE_1, language: 'fa' })).toMatchObject({
      ok: true,
      value: { language: 'fa' },
    });
    for (const language of ['FA', 'fa-IR', 'f', 'abcd', '../x']) {
      expect(parseShowcasesQuery({ ids: SHOWCASE_1, language })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'language', code: 'format' }] },
      });
    }
    const nine = [...Array(9).keys()].map((n) => id(0x5d0 + n)).join(',');
    for (const ids of [undefined, '', nine, 'x', `${SHOWCASE_1},${SHOWCASE_1}`]) {
      expect(parseShowcasesQuery({ ids }).ok).toBe(false);
    }
    expect(parseShowcasesQuery({ ids: SHOWCASE_1, category: 'drop table' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'category', code: 'format' }] },
    });
  });

  it('is the anonymous rule; the preview needs storefront.showcase.edit', async () => {
    expect(ListShowcases.access).toEqual({
      name: 'search.list-showcases',
      rule: { kind: 'anonymous' },
    });
    const denied = await new PreviewShowcase(gate, deps).execute(anonymous, {
      content: 'product',
      config: {},
    });
    expect(denied).toEqual({ ok: false, error: { code: 'access.unauthenticated' } });
  });

  it("answers the API clock and the Market's time zone with the showcases", async () => {
    const result = await new ListShowcases(gate, deps).execute(anonymous, { ids: SHOWCASE_1 });
    expect(result).toEqual({
      ok: true,
      value: {
        now: T0,
        timeZone: markets.get(market.marketId).timezone,
        showcases: [],
      },
    });
  });

  it("takes the product page's own product as one product id, else 400", () => {
    expect(parseShowcasesQuery({ ids: SHOWCASE_1, product: product(1) })).toMatchObject({
      ok: true,
      value: { excludeProductId: product(1) },
    });
    expect(parseShowcasesQuery({ ids: SHOWCASE_1, product: 'x' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'product', code: 'format' }] },
    });
  });

  it("leaves the page's own product out of every showcase, from the cache too", async () => {
    documentsFor(1, 2, 3, 4, 5, 6);
    definitions.live_ = [live(SHOWCASE_1, config({ title: 'Just in' }))];

    expect(offersOf((await list({ ids: SHOWCASE_1 }))[0])).toEqual([
      offer(1),
      offer(2),
      offer(3),
      offer(4),
    ]);
    // Same version and counter: this read is answered from the cache, then the product is dropped.
    const [view] = await list({ ids: SHOWCASE_1, product: product(1) });
    expect(offersOf(view)).toEqual([offer(2), offer(3), offer(4), offer(5)]);
    // An unknown product changes nothing; the cache still holds the whole answer.
    expect(offersOf((await list({ ids: SHOWCASE_1, product: product(99) }))[0])).toEqual([
      offer(1),
      offer(2),
      offer(3),
      offer(4),
    ]);
  });

  it('keeps a full row full, and counts a ranked list again from 1', async () => {
    documentsFor(1, 2, 3, 4, 5, 6);
    ranks.ranked.set(
      '7d',
      [1, 2, 3, 4, 5, 6].map((n) => offer(n)),
    );
    definitions.live_ = [
      live(
        SHOWCASE_1,
        config({ source: { kind: 'bestsellers', window: '7d' }, layout: 'ranked-list', limit: 4 }),
      ),
    ];
    await list({ ids: SHOWCASE_1 });
    const [view] = await list({ ids: SHOWCASE_1, product: product(2) });
    expect(offersOf(view)).toEqual([offer(1), offer(3), offer(4), offer(5)]);
    expect(view!.items.map((item) => item.rank)).toEqual([1, 2, 3, 4]);
  });

  it('leaves a pinned product out too, and builds again without it when the row would be short', async () => {
    documentsFor(1, 2, 3, 4);
    definitions.live_ = [live(SHOWCASE_1, config({ limit: 4 }), { pinned: [product(3)] })];
    const first = await list({ ids: SHOWCASE_1 });
    expect(offersOf(first[0])?.[0]).toEqual(offer(3));
    // Four products, a row of four: removing the pin leaves three, so it is built again (not
    // cached) and shows the three left, over the minimum.
    const [view] = await list({ ids: SHOWCASE_1, product: product(3) });
    expect(offersOf(view)).toEqual([offer(1), offer(2), offer(4)]);
  });

  it('hides a showcase the page product would leave under its minimum', async () => {
    documentsFor(1, 2);
    definitions.live_ = [live(SHOWCASE_1, config())];
    expect(offersOf((await list({ ids: SHOWCASE_1 }))[0])).toEqual([offer(1), offer(2)]);

    // Two products, minimum two: without the page's own product only one is left.
    expect(await list({ ids: SHOWCASE_1, product: product(1) })).toEqual([]);
  });

  describe('sources related to the open product (related products phase 1 PR 3)', () => {
    const PARENT = id<'Category'>(0xc0);
    const BRAND = id<'Brand'>(0xb1);
    /** A second Offer of a product (another seller), numbered apart from the product's own. */
    const second = (n: number, seller = SELLER_B, categories = [CATEGORY]): OfferHit => ({
      ...hit(n, { seller, categories }),
      offerId: offer(0x500 + n),
    });
    const unitsOf = (amount: bigint, facets: string[] = [], inStock = true): HitSellUnits => ({
      ...price(amount, inStock),
      facetCodes: facets,
    });
    const tree = () => {
      tiles.tree = [
        {
          id: PARENT,
          parentId: null,
          slug: 'pantry',
          name: 'Pantry',
          depth: 0,
          position: 0,
          imageUrl: null,
          hasLiveProducts: true,
          inMenu: true,
        },
        {
          id: CATEGORY,
          parentId: PARENT,
          slug: 'rice',
          name: 'Rice',
          depth: 1,
          position: 0,
          imageUrl: null,
          hasLiveProducts: true,
          inMenu: true,
        },
        {
          id: OTHER_CATEGORY,
          parentId: PARENT,
          slug: 'grains',
          name: 'Grains',
          depth: 1,
          position: 1,
          imageUrl: null,
          hasLiveProducts: true,
          inMenu: true,
        },
      ];
      deps = {
        ...deps,
        categories: {
          subtreeOf: (_context, categoryId) =>
            Promise.resolve(
              categoryId === PARENT ? [PARENT, CATEGORY, OTHER_CATEGORY] : [categoryId],
            ),
        },
      };
    };
    const related = (
      kind: 'similar' | 'same-brand' | 'same-seller' | 'bought-together' | 'picked',
      extra: Partial<ShowcaseConfig> = {},
    ) =>
      live(
        SHOWCASE_1,
        config({ source: { kind }, hideWhenSoldOut: kind === 'bought-together', ...extra }),
      );

    it('orders "similar" by shared facets and a near price, diet only breaking ties, never the open product', async () => {
      tree();
      // Open product 1: rice, $10, basmati, vegan. Its second seller's Offer is never shown.
      shelves.documents = [hit(1), second(1), ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => hit(n))];
      sellUnits.units.set(offer(1), unitsOf(1000n, ['grain=basmati', 'food-diet=vegan']));
      sellUnits.units.set(offer(0x501), unitsOf(1200n));
      sellUnits.units.set(offer(2), unitsOf(900n)); // near price only: 1
      sellUnits.units.set(offer(3), unitsOf(5000n, ['grain=basmati'])); // facet only: 1
      sellUnits.units.set(offer(4), unitsOf(1100n, ['grain=basmati'])); // facet + near: 2
      sellUnits.units.set(offer(5), unitsOf(950n, ['food-diet=vegan'])); // near, diet tie: 1
      for (const n of [6, 7, 8, 9]) sellUnits.units.set(offer(n), unitsOf(9000n));
      definitions.live_ = [related('similar')];

      const [view] = await list({ ids: SHOWCASE_1, product: product(1) });

      expect(offersOf(view)).toEqual([offer(4), offer(5), offer(2), offer(3)]);
      expect(view!.items.some((item) => item.productId === product(1))).toBe(false);
    });

    it('widens "similar" to the parent category when the deepest holds fewer than 8 others', async () => {
      tree();
      shelves.documents = [
        hit(1),
        hit(2),
        hit(3, { categories: [OTHER_CATEGORY] }),
        hit(4, { categories: [OTHER_CATEGORY] }),
      ];
      for (const n of [1, 2, 3, 4]) sellUnits.units.set(offer(n), unitsOf(1000n));
      definitions.live_ = [related('similar')];

      const [view] = await list({ ids: SHOWCASE_1, product: product(1) });

      expect(offersOf(view)?.sort()).toEqual([offer(2), offer(3), offer(4)].sort());
      const asked = (deps.reader as RecordingReader).requests.map((r) => r.categoryIds);
      expect(asked).toEqual([[CATEGORY], [PARENT, CATEGORY, OTHER_CATEGORY]]);
      expect((deps.reader as RecordingReader).requests.every((r) => r.limit === 200)).toBe(true);
    });

    it('shows one card per product: its cheapest Offer that can be shown, ties by Offer id', async () => {
      tree();
      shelves.documents = [hit(1), hit(2), second(2), hit(3), second(3), hit(4)];
      sellUnits.units.set(offer(1), unitsOf(1000n));
      sellUnits.units.set(offer(2), unitsOf(800n));
      sellUnits.units.set(offer(0x502), unitsOf(700n)); // cheaper, another seller
      sellUnits.units.set(offer(3), unitsOf(600n));
      sellUnits.units.set(offer(0x503), unitsOf(500n));
      hidden.add(offer(0x503)); // cheaper but its seller may not sell
      sellUnits.units.set(offer(4), unitsOf(900n));
      definitions.live_ = [related('similar')];

      const [view] = await list({ ids: SHOWCASE_1, product: product(1) });

      expect(new Set(offersOf(view))).toEqual(new Set([offer(0x502), offer(3), offer(4)]));
    });

    it('reads the brand and the featured seller on the server, and leaves the product out', async () => {
      shelves.documents = [
        hit(1),
        second(1),
        hit(2),
        hit(3),
        hit(4, { seller: SELLER_B }),
        hit(5, { seller: SELLER_B }),
      ];
      for (const n of [1, 2, 3, 4, 5]) sellUnits.units.set(offer(n), unitsOf(1000n));
      // The featured Offer is the cheapest: seller B's.
      sellUnits.units.set(offer(0x501), unitsOf(500n));
      tiles.brandOf.set(product(1), BRAND);
      brandProducts = [product(1), product(2), product(3)];

      definitions.live_ = [related('same-brand')];
      expect(offersOf((await list({ ids: SHOWCASE_1, product: product(1) }))[0])).toEqual([
        offer(2),
        offer(3),
      ]);
      definitions.live_ = [
        live(SHOWCASE_2, config({ source: { kind: 'same-seller' }, hideWhenSoldOut: false })),
      ];
      expect(offersOf((await list({ ids: SHOWCASE_2, product: product(1) }))[0])).toEqual([
        offer(4),
        offer(5),
      ]);
    });

    it('shows "bought together" in ordering\'s pair order, re-checked, and falls back to the same seller', async () => {
      shelves.documents = [1, 2, 3, 4, 5].map((n) => hit(n));
      for (const n of [1, 2, 3, 4, 5]) sellUnits.units.set(offer(n), unitsOf(1000n));
      ranks.pairs.set(product(1), [product(4), product(2), product(3)]);
      hidden.add(offer(3));
      definitions.live_ = [related('bought-together')];

      const [view] = await list({ ids: SHOWCASE_1, product: product(1) });

      expect(offersOf(view)).toEqual([offer(4), offer(2)]);
      expect(view!.from).toBe('source');
      // The buyer site hides this row on a product no seller has in stock.
      expect(view!.hideWhenSoldOut).toBe(true);
      expect(ranks.pairsAsked).toEqual([{ productId: product(1), limit: 24 }]);

      // Too few real pairs: its complement, the same seller, under its own title.
      ranks.pairs.set(product(5), [product(2)]);
      definitions.live_ = [
        live(
          SHOWCASE_2,
          config({
            source: { kind: 'bought-together' },
            hideWhenSoldOut: true,
            fallback: { source: { kind: 'same-seller' }, title: 'More from this store' },
          }),
        ),
      ];
      const [fallback] = await list({ ids: SHOWCASE_2, product: product(5) });
      expect(fallback!.from).toBe('fallback');
      expect(offersOf(fallback)).toEqual([offer(1), offer(2), offer(4)]);
    });

    it('shows "picked" in the admin\'s order, re-checked, never the open product, and fails closed', async () => {
      shelves.documents = [1, 2, 3, 4, 5].map((n) => hit(n));
      for (const n of [1, 2, 3, 4, 5]) sellUnits.units.set(offer(n), unitsOf(1000n));
      tiles.picked.set(product(1), [product(5), product(1), product(3), product(2), product(4)]);
      hidden.add(offer(3));
      definitions.live_ = [related('picked')];

      const [view] = await list({ ids: SHOWCASE_1, product: product(1) });

      expect(offersOf(view)).toEqual([offer(5), offer(2), offer(4)]);
      expect(view!.from).toBe('source');
      // Nothing picked: no row; catalog failing: no row either.
      expect(await list({ ids: SHOWCASE_1, product: product(2) })).toEqual([]);
      tiles.failing = true;
      expect(await list({ ids: SHOWCASE_1, product: product(4) })).toEqual([]);
    });

    it('answers the same empty row for no product, an unknown one and a hidden one', async () => {
      tree();
      documentsFor(1, 2, 3, 4);
      definitions.live_ = [related('similar')];
      expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
      expect(await list({ ids: SHOWCASE_1, product: product(99) })).toEqual([]);
      hidden.add(offer(1));
      expect(await list({ ids: SHOWCASE_1, product: product(1) })).toEqual([]);
      // Made-up products never fill the related part of the cache (Mojtaba, PR 2057 review).
      expect(deps.cache.size('related')).toBe(0);
    });

    it('fails closed when ordering cannot answer', async () => {
      documentsFor(1, 2, 3);
      ranks.failing = true;
      definitions.live_ = [related('bought-together')];
      expect(await list({ ids: SHOWCASE_1, product: product(1) })).toEqual([]);
    });

    it('caches a related answer per product, apart from the shared answers', async () => {
      tree();
      documentsFor(1, 2, 3, 4);
      definitions.live_ = [related('similar')];
      const first = offersOf((await list({ ids: SHOWCASE_1, product: product(1) }))[0]);
      const second_ = offersOf((await list({ ids: SHOWCASE_1, product: product(2) }))[0]);
      expect(first).not.toContain(offer(1));
      expect(second_).not.toContain(offer(2));
      expect(deps.cache.size('related')).toBe(2);
      expect(deps.cache.size('showcase')).toBe(0);
      const reads = (deps.reader as RecordingReader).requests.length;
      await list({ ids: SHOWCASE_1, product: product(1) });
      expect((deps.reader as RecordingReader).requests.length).toBe(reads);
    });
  });

  it('builds a showcase from its live version, re-checked, newest first, cut to its count', async () => {
    documentsFor(1, 2, 3, 4, 5, 6);
    hidden.add(offer(2));
    cards.sellerNames.set(SELLER_A, { storeName: 'Kedron Farms' });
    documents.stars.set(product(1), { count: 3, sum: 13 });
    definitions.live_ = [live(SHOWCASE_1, config({ title: 'Just in' }))];

    const [view] = await list({ ids: SHOWCASE_1 });

    expect(offersOf(view)).toEqual([offer(1), offer(3), offer(4), offer(5)]);
    expect(view).toMatchObject({ id: SHOWCASE_1, from: 'source', title: 'Just in', ranked: false });
    expect(view!.items[0]).toMatchObject({
      sellerName: 'Kedron Farms',
      price: { amount: 100n, currency },
      rating: { average: 4.3, count: 3 },
      rank: null,
      special: null,
    });
  });

  it('leaves out an unknown or not-live showcase and one with too few products, alike', async () => {
    documentsFor(1);
    definitions.live_ = [live(SHOWCASE_1, config())];
    expect(await list({ ids: `${SHOWCASE_2},${SHOWCASE_1}` })).toEqual([]);
    definitions.failing = true;
    const result = await new ListShowcases(gate, deps).execute(anonymous, { ids: SHOWCASE_1 });
    expect(result).toEqual({ ok: false, error: { code: 'search.unavailable' } });
  });

  it('ranks only Offers that sold, filtered over every rank, never filled with unsold ones', async () => {
    shelves.documents = [
      ...[...Array(1500).keys()].map((n) => hit(n + 100, { categories: [OTHER_CATEGORY] })),
      hit(1),
      hit(2),
      hit(3),
    ];
    for (const d of shelves.documents) sellUnits.units.set(d.offerId, price(500n));
    ranks.ranked.set('7d', [
      ...[...Array(1500).keys()].map((n) => offer(n + 100)),
      offer(2),
      offer(1),
    ]);
    definitions.live_ = [
      live(
        SHOWCASE_1,
        config({
          source: { kind: 'bestsellers', window: '7d' },
          layout: 'ranked-list',
          rows: 1,
          filters: { ...config().filters!, categoryId: CATEGORY },
        }),
      ),
    ];

    const [view] = await list({ ids: SHOWCASE_1 });

    // Product 3 is in the category but never sold: it is not ranked, and nothing fills the list.
    expect(offersOf(view)).toEqual([offer(2), offer(1)]);
    expect(view!.items.map((item) => item.rank)).toEqual([1, 2]);
    expect(view!.ranked).toBe(true);
    expect(ranks.pages.map((page) => page.afterRank)).toEqual([0, 1000]);
  });

  it('falls back to its fallback source under the minimum, with its own title and no ranks', async () => {
    documentsFor(1, 2, 3);
    ranks.ranked.set('24h', [offer(1)]);
    const settings = config({
      source: { kind: 'bestsellers', window: '24h' },
      layout: 'ranked-list',
      rows: 1,
      fallback: { source: { kind: 'new-arrivals' }, title: 'New this week' },
    });
    definitions.live_ = [live(SHOWCASE_1, settings)];

    const [view] = await list({ ids: SHOWCASE_1 });

    expect(view).toMatchObject({
      from: 'fallback',
      title: 'New this week',
      source: { kind: 'new-arrivals' },
      ranked: false,
    });
    expect(offersOf(view)).toEqual([offer(1), offer(2), offer(3)]);
    expect(view!.items.every((item) => item.rank === null)).toBe(true);

    // A fallback that is short too hides the showcase.
    shelves.documents = [hit(1)];
    definitions.live_ = [live(SHOWCASE_1, settings, {}, { stateCounter: 2 })];
    expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
  });

  it("shows the admin's own titles in the buyer's language only where Reviewed, else English", async () => {
    documentsFor(1, 2, 3);
    ranks.ranked.set('24h', [offer(1)]);
    const own = config({ title: 'Just in', subtitle: 'Fresh today' });
    const ranked = config({
      source: { kind: 'bestsellers', window: '24h' },
      layout: 'ranked-list',
      rows: 1,
      fallback: { source: { kind: 'new-arrivals' }, title: 'New this week' },
    });
    definitions.live_ = [
      live(SHOWCASE_1, own, {}, { translated: { language: 'fa', title: 'تازه رسیده' } }),
      live(
        SHOWCASE_2,
        ranked,
        {},
        { translated: { language: 'fa', fallbackTitle: 'تازه‌های هفته' } },
      ),
    ];

    const [first, second] = await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}`, language: 'fa' });

    expect(definitions.languages.at(-1)).toBe('fa');
    // The subtitle has no Reviewed translation: its English shows, never nothing.
    expect(first).toMatchObject({ title: 'تازه رسیده', subtitle: 'Fresh today' });
    // On a fallback, the fallback's own translated title, and no subtitle.
    expect(second).toMatchObject({ from: 'fallback', title: 'تازه‌های هفته', subtitle: null });

    // An automatic title stays automatic (null) even if a stray translation came back.
    definitions.live_ = [
      live(
        SHOWCASE_1,
        config(),
        {},
        { stateCounter: 2, translated: { language: 'fa', title: 'x' } },
      ),
    ];
    const [automatic] = await list({ ids: SHOWCASE_1, language: 'fa' });
    expect(automatic).toMatchObject({ title: null, subtitle: null });

    // No language asked: storefront is asked for none.
    await list({ ids: SHOWCASE_1 });
    expect(definitions.languages.at(-1)).toBeNull();
  });

  it('shows a special with its end; the was price only when the rule allows and the card shows it', async () => {
    documentsFor(1, 2);
    const ENDS = T0.add({ hours: 5 });
    sources.specials_ = [1, 2].map((n) => ({
      offerId: offer(n),
      variantId: variant(1),
      price: { amount: 800n, currency },
      regularPrice: { amount: 1000n, currency },
      taxInclusive: true,
      endsAt: ENDS,
    }));
    wasEligible.add(variant(1));
    definitions.live_ = [live(SHOWCASE_1, config({ source: { kind: 'specials' } }))];

    const [view] = await list({ ids: SHOWCASE_1 });
    expect(view!.items[0]).toMatchObject({
      price: { amount: 800n, currency },
      cartVariantId: variant(1),
      special: { variantId: variant(1), regularPrice: { amount: 1000n, currency }, endsAt: ENDS },
    });

    const noWas = config({
      source: { kind: 'specials' },
      card: { ...config().card!, wasPrice: false, discountBadge: false },
    });
    definitions.live_ = [live(SHOWCASE_1, noWas, {}, { stateCounter: 2 })];
    const [plain] = await list({ ids: SHOWCASE_1 });
    expect(plain!.items[0]!.special).toMatchObject({ regularPrice: null, endsAt: ENDS });
  });

  it('puts pins first, leaves out excluded products, caps each seller and orders by price', async () => {
    shelves.documents = [
      hit(1),
      hit(2),
      hit(3, { seller: SELLER_B }),
      hit(4, { seller: SELLER_B }),
      hit(5),
    ];
    [500n, 100n, 300n, 200n, 400n].forEach((amount, index) =>
      sellUnits.units.set(offer(index + 1), price(amount)),
    );
    definitions.live_ = [
      live(SHOWCASE_1, config({ order: 'cheapest', perSellerLimit: 2, limit: 4 }), {
        pinned: [product(5)],
        excluded: [product(2)],
      }),
    ];

    const [view] = await list({ ids: SHOWCASE_1 });

    // Pin 5 (seller A) first; then cheapest: 4 (B), 3 (B), 1 (A); 2 is left out.
    expect(offersOf(view)).toEqual([offer(5), offer(4), offer(3), offer(1)]);
    expect(view!.items[0]!.pinned).toBe(true);
  });

  it('orders and filters by what a product costs now, and ends its answer with the sale', async () => {
    documentsFor(1, 2, 3);
    [500n, 400n, 900n].forEach((amount, index) =>
      sellUnits.units.set(offer(index + 1), price(amount)),
    );
    const [unitOfFirst] = sellUnits.units.get(offer(1))!.variants;
    const ends = clock.now().add({ minutes: 5 });
    sales.set(
      { offerId: offer(1), variantId: unitOfFirst!.variantId },
      { amount: 300n, currency },
      ends,
    );
    wasEligible.add(unitOfFirst!.variantId);
    definitions.live_ = [
      live(
        SHOWCASE_1,
        config({ order: 'cheapest', filters: { ...config().filters!, priceMax: 450 } }),
      ),
    ];

    const [view] = await list({ ids: SHOWCASE_1 });

    expect(offersOf(view)).toEqual([offer(1), offer(2)]);
    expect(view!.items.map((item) => [item.price?.amount, item.sale])).toEqual([
      [
        500n,
        {
          from: { amount: 300n, currency },
          varies: false,
          was: { amount: 500n, currency },
          endsAt: ends,
          packDate: null,
        },
      ],
      [400n, null],
    ]);
  });

  it('keeps hand-picked products in the admin order, without the filters', async () => {
    documentsFor(1, 2, 3);
    definitions.live_ = [
      live(
        SHOWCASE_1,
        config({
          source: { kind: 'chosen' },
          filters: { ...config().filters!, categoryId: OTHER_CATEGORY },
        }),
        { chosen: [product(3), product(1)] },
      ),
    ];
    expect(offersOf((await list({ ids: SHOWCASE_1 }))[0])).toEqual([offer(3), offer(1)]);
  });

  it('shows "this page" products only with the page category', async () => {
    shelves.documents = [hit(1), hit(2), hit(3, { categories: [OTHER_CATEGORY] })];
    for (const n of [1, 2, 3]) sellUnits.units.set(offer(n), price(100n));
    definitions.live_ = [live(SHOWCASE_1, config({ source: { kind: 'page-context' } }))];
    expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
    const [view] = await list({ ids: SHOWCASE_1, category: CATEGORY });
    expect(offersOf(view)).toEqual([offer(1), offer(2)]);
  });

  it('reads a brand source by the brand id, through catalog', async () => {
    documentsFor(1, 2, 3);
    brandProducts = [product(2), product(3)];
    definitions.live_ = [
      live(SHOWCASE_1, config({ source: { kind: 'brand', brandId: id<'Brand'>(0xb1) } })),
    ];
    expect(offersOf((await list({ ids: SHOWCASE_1 }))[0])).toEqual([offer(2), offer(3)]);
  });

  it('leaves out of a lower showcase what an upper one shows, unless that takes it under its minimum', async () => {
    documentsFor(1, 2, 3, 4, 5, 6, 7, 8);
    definitions.live_ = [
      live(SHOWCASE_1, config({ limit: 4 })),
      live(SHOWCASE_2, config({ limit: 4 })),
    ];
    const [upper, lower] = await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}` });
    expect(offersOf(upper)).toEqual([offer(1), offer(2), offer(3), offer(4)]);
    expect(offersOf(lower)).toEqual([offer(5), offer(6), offer(7), offer(8)]);

    // The other order of the same ids de-duplicates the other way, from the same cached answers.
    const [first, second] = await list({ ids: `${SHOWCASE_2},${SHOWCASE_1}` });
    expect(first!.id).toBe(SHOWCASE_2);
    expect(offersOf(second)).toEqual([offer(5), offer(6), offer(7), offer(8)]);
  });

  it('keeps duplicates rather than fall under the minimum; ranked lists keep theirs', () => {
    const item = (n: number, pinned = false) =>
      ({ productId: product(n), pinned }) as unknown as BuiltProductShowcase['items'][number];
    const built = (
      numbers: number[],
      extra: Partial<BuiltProductShowcase> = {},
    ): BuiltProductShowcase => ({
      from: 'source',
      items: numbers.map((n) => item(n)),
      limit: 3,
      minimum: 2,
      ranked: false,
      chosen: false,
      expiresAt: null,
      ...extra,
    });
    const [, short, ranked] = dedupeShowcases([
      built([1, 2, 3]),
      built([1, 2, 9]),
      built([3, 1, 2], { ranked: true }),
    ]);
    expect(short!.items.map((i) => i.productId)).toEqual([product(1), product(2), product(9)]);
    expect(ranked!.items.map((i) => i.productId)).toEqual([product(3), product(1), product(2)]);
  });

  it('caches each answer 30 s under its version and state counter, never past a special end', async () => {
    documentsFor(1, 2);
    definitions.live_ = [live(SHOWCASE_1, config())];
    await list({ ids: SHOWCASE_1 });
    const reads = shelves.reads.length + (deps.reader as RecordingReader).requests.length;
    shelves.documents = [];
    expect(offersOf((await list({ ids: SHOWCASE_1 }))[0])).toEqual([offer(1), offer(2)]);

    // A pause and resume (a new state counter) is a new key at once.
    definitions.live_ = [live(SHOWCASE_1, config(), {}, { stateCounter: 2 })];
    expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
    expect(shelves.reads.length + (deps.reader as RecordingReader).requests.length).toBe(reads);

    documentsFor(1, 2);
    definitions.live_ = [live(SHOWCASE_1, config(), {}, { stateCounter: 3 })];
    await list({ ids: SHOWCASE_1 });
    clock.set(T0.add({ milliseconds: SHOWCASE_CACHE_MS }));
    shelves.documents = [];
    expect(await list({ ids: SHOWCASE_1 })).toEqual([]);

    // A special ending in 5 s keeps the answer 5 s, not 30.
    clock.set(T0);
    documentsFor(1, 2);
    sources.specials_ = [1, 2].map((n) => ({
      offerId: offer(n),
      variantId: variant(1),
      price: { amount: 800n, currency },
      regularPrice: { amount: 1000n, currency },
      taxInclusive: true,
      endsAt: T0.add({ seconds: 5 }),
    }));
    definitions.live_ = [
      live(SHOWCASE_1, config({ source: { kind: 'specials' } }), {}, { stateCounter: 4 }),
    ];
    await list({ ids: SHOWCASE_1 });
    clock.set(T0.add({ seconds: 5 }));
    sources.specials_ = [];
    expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
  });

  it('keeps answers that depend on the page category apart, so made-up categories evict only those', async () => {
    documentsFor(1, 2);
    const small = new ShowcaseCache(10, 2);
    deps = { ...deps, cache: small };
    definitions.live_ = [
      live(SHOWCASE_1, config()),
      live(SHOWCASE_2, config({ source: { kind: 'page-context' } })),
    ];
    await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}`, category: CATEGORY });
    for (const n of [1, 2, 3]) {
      await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}`, category: id<'Category'>(0xf00 + n) });
    }
    expect(small.size('showcase')).toBe(1);
    expect(small.size('page')).toBe(2);
    // The shared answer is still served from the cache.
    shelves.documents = [];
    expect((await list({ ids: SHOWCASE_1 })).map((view) => view.id)).toEqual([SHOWCASE_1]);
  });

  it('logs a read that throws, with no message or value, and leaves the showcase out', async () => {
    documentsFor(1, 2);
    deps = {
      ...deps,
      reader: { search: () => Promise.reject(new RangeError('secret detail')) },
    };
    definitions.live_ = [
      live(
        SHOWCASE_1,
        config({ source: { kind: 'category', categoryId: CATEGORY, includeSubcategories: true } }),
      ),
    ];
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
      expect(warn.mock.calls).toEqual([
        [
          {
            msg: 'search.showcase-read.failed',
            error: 'RangeError',
            marketId: code,
            correlationId: 'showcase-anon-abcd',
          },
        ],
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it('leaves out a showcase whose source cannot be read, and does not cache it', async () => {
    documentsFor(1, 2);
    ranks.failing = true;
    definitions.live_ = [
      live(SHOWCASE_1, config({ source: { kind: 'bestsellers', window: '30d' } })),
      live(SHOWCASE_2, config()),
    ];
    const views = await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}` });
    expect(views.map((view) => view.id)).toEqual([SHOWCASE_2]);
    ranks.failing = false;
    ranks.ranked.set('30d', [offer(1), offer(2)]);
    expect((await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}` })).map((view) => view.id)).toEqual([
      SHOWCASE_1,
      SHOWCASE_2,
    ]);
  });

  it('previews an unsaved draft with the save schema, never cached', async () => {
    documentsFor(1, 2, 3);
    const preview = new PreviewShowcase(gate, deps);
    const bad = await preview.execute(editor, { content: 'product', config: { layout: 'nope' } });
    expect(bad.ok).toBe(false);
    expect(await preview.execute(editor, { content: 'shop', config: {} })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'content', code: 'value' }] },
    });
    const result = await preview.execute(editor, {
      content: 'product',
      config: { ...config({ source: { kind: 'new-arrivals' } }), filters: null },
    });
    expect(result.ok && result.value.from).toBe('source');
    expect(result.ok && result.value.showcase?.items.map((item) => item.offerId)).toEqual([
      offer(1),
      offer(2),
      offer(3),
    ]);
    expect(deps.cache.size()).toBe(0);
  });

  it('previews as if a product were open: that product leaves the row, a bad id is refused', async () => {
    documentsFor(1, 2, 3, 4, 5);
    const preview = new PreviewShowcase(gate, deps);
    const draft = {
      content: 'product',
      config: { ...config({ source: { kind: 'new-arrivals' } }), filters: null },
    };
    const bad = await preview.execute(editor, { ...draft, product: 'nope' });
    expect(bad).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'product', code: 'format' }] },
    });
    const open = await preview.execute(editor, { ...draft, product: product(2) });
    expect(open.ok && open.value.showcase?.items.map((item) => item.offerId)).toEqual([
      offer(1),
      offer(3),
      offer(4),
      offer(5),
    ]);
  });
  const brand = (n: number) => id<'Brand'>(0xb00 + n);
  const brandCard = (n: number): ShowcaseBrandCard => ({
    id: brand(n),
    slug: `brand-${n}`,
    name: `Brand ${n}`,
    logoImageId: n % 2 === 0 ? null : `logo-${n}`,
    logoAlt: n % 2 === 0 ? null : `Brand ${n} logo`,
  });
  const category = (n: number, extra: Partial<ShowcaseCategory> = {}): ShowcaseCategory => ({
    id: id<'Category'>(0xc00 + n),
    parentId: null,
    slug: `category-${n}`,
    name: `Category ${n}`,
    depth: 0,
    position: n,
    imageUrl: n === 1 ? 'https://cdn.example/c1.webp' : null,
    hasLiveProducts: true,
    inMenu: true,
    ...extra,
  });
  const tileConfig = (
    content: 'brand' | 'category',
    overrides: Partial<ShowcaseConfig> = {},
  ): ShowcaseConfig =>
    config({
      source: { kind: 'chosen' },
      filters: null,
      layout: 'tile-row',
      card: null,
      limit: content === 'category' ? 8 : 12,
      minimum: 2,
      ...overrides,
    });
  const tileIds = (view: ShowcaseView | undefined) => view?.tiles.map((tile) => tile.id);

  it('shows chosen brands in the admin order, only active ones with a live product, as logo tiles', async () => {
    [1, 2, 3].forEach((n) => tiles.brands.set(brand(n), brandCard(n)));
    definitions.live_ = [
      live(
        SHOWCASE_1,
        tileConfig('brand', { title: 'Brands we love' }),
        {
          chosen: [brand(3), brand(9), brand(1), brand(2)],
        },
        { content: 'brand' },
      ),
    ];

    const [view] = await list({ ids: SHOWCASE_1 });

    expect(view?.content).toBe('brand');
    expect(view?.card).toBeNull();
    expect(view?.items).toEqual([]);
    expect(view?.source).toEqual({ kind: 'chosen' });
    expect(tileIds(view)).toEqual([brand(3), brand(1), brand(2)]);
    expect(view?.tiles[1]).toEqual({
      id: brand(1),
      slug: 'brand-1',
      name: 'Brand 1',
      logoImageId: 'logo-1',
      logoAlt: 'Brand 1 logo',
      imageUrl: null,
    });
  });

  it('ranks best-selling brands by their products in the first 100 ranks, a tie by the best rank', async () => {
    documentsFor(1, 2, 3, 4, 5, 6);
    hidden.add(offer(6));
    // Brand 1: products 3 and 5; brand 2: products 1 and 4 (best rank 0); brand 3: product 2;
    // product 6 (brand 4) is not visible, so brand 4 is not counted.
    tiles.brandOf.set(product(1), brand(2));
    tiles.brandOf.set(product(2), brand(3));
    tiles.brandOf.set(product(3), brand(1));
    tiles.brandOf.set(product(4), brand(2));
    tiles.brandOf.set(product(5), brand(1));
    tiles.brandOf.set(product(6), brand(4));
    [1, 2, 3, 4].forEach((n) => tiles.brands.set(brand(n), brandCard(n)));
    ranks.ranked.set('7d', [offer(1), offer(6), offer(2), offer(3), offer(4), offer(5)]);
    definitions.live_ = [
      live(
        SHOWCASE_1,
        tileConfig('brand', { source: { kind: 'bestselling', window: '7d' } }),
        {},
        { content: 'brand' },
      ),
    ];

    const [view] = await list({ ids: SHOWCASE_1 });

    expect(tileIds(view)).toEqual([brand(2), brand(1), brand(3)]);
    expect(ranks.pages).toEqual([{ period: '7d', afterRank: 0, limit: 100 }]);
    expect(view?.ranked).toBe(false);
  });

  it('hides a brand or category showcase under its minimum, with no fallback', async () => {
    tiles.brands.set(brand(1), brandCard(1));
    tiles.tree = [category(1), category(2, { hasLiveProducts: false })];
    definitions.live_ = [
      live(SHOWCASE_1, tileConfig('brand'), { chosen: [brand(1), brand(2)] }, { content: 'brand' }),
      live(
        SHOWCASE_2,
        tileConfig('category'),
        { chosen: [category(1).id, category(2).id] },
        { content: 'category' },
      ),
    ];

    expect(await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}` })).toEqual([]);
  });

  it('shows chosen categories with live products, and subcategories in the tree order', async () => {
    const parent = category(1);
    tiles.tree = [
      parent,
      category(2),
      category(3, { parentId: parent.id, position: 2 }),
      category(4, { parentId: parent.id, position: 1 }),
      category(5, { parentId: parent.id, position: 0, hasLiveProducts: false }),
      category(6, { parentId: parent.id, position: 3 }),
    ];
    definitions.live_ = [
      live(
        SHOWCASE_1,
        tileConfig('category'),
        { chosen: [category(2).id, category(5).id, parent.id] },
        { content: 'category' },
      ),
      live(
        SHOWCASE_2,
        tileConfig('category', {
          source: { kind: 'subcategories', categoryId: parent.id },
          layout: 'grid',
          limit: 2,
        }),
        {},
        { content: 'category' },
      ),
    ];

    const [chosen, subcategories] = await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}` });

    expect(tileIds(chosen)).toEqual([category(2).id, parent.id]);
    expect(chosen?.tiles[1]).toEqual({
      id: parent.id,
      slug: 'category-1',
      name: 'Category 1',
      logoImageId: null,
      logoAlt: null,
      imageUrl: 'https://cdn.example/c1.webp',
    });
    expect(tileIds(subcategories)).toEqual([category(4).id, category(3).id]);
  });

  it("names category tiles in the buyer's language, each language kept apart in the cache", async () => {
    tiles.tree = [category(1), category(2)];
    tiles.namesIn.set('fa', new Map([[category(1).id, 'گوشت']]));
    definitions.live_ = [
      live(
        SHOWCASE_1,
        tileConfig('category'),
        { chosen: [category(1).id, category(2).id] },
        { content: 'category' },
      ),
    ];
    const names = async (language?: string) =>
      (
        await list({ ids: SHOWCASE_1, ...(language === undefined ? {} : { language }) })
      )[0]?.tiles.map((tile) => tile.name);

    expect(await names()).toEqual(['Category 1', 'Category 2']);
    // A category with no name in the language keeps the default one.
    expect(await names('fa')).toEqual(['گوشت', 'Category 2']);
    expect(await names('fa')).toEqual(['گوشت', 'Category 2']);
    expect(await names()).toEqual(['Category 1', 'Category 2']);
    expect(tiles.treeLanguages).toEqual([null, 'fa']);
    // The language is the caller's word: its answers take none of the shared part's places.
    expect([deps.cache.size('showcase'), deps.cache.size('page')]).toEqual([1, 1]);
  });

  it('ranks best-selling categories by their products in the window, never filled', async () => {
    const [c1, c2, c3] = [category(1), category(2), category(3)];
    tiles.tree = [c1, c2, c3, category(4)];
    shelves.documents = [
      hit(1, { categories: [c2.id] }),
      hit(2, { categories: [c1.id, c2.id] }),
      hit(3, { categories: [c3.id] }),
    ];
    ranks.ranked.set('30d', [offer(3), offer(1), offer(2)]);
    definitions.live_ = [
      live(
        SHOWCASE_1,
        tileConfig('category', { source: { kind: 'bestselling', window: '30d' } }),
        {},
        { content: 'category' },
      ),
    ];

    const [view] = await list({ ids: SHOWCASE_1 });

    expect(tileIds(view)).toEqual([c2.id, c3.id, c1.id]);
  });

  it('leaves out a tile showcase whose catalog read fails, and previews brand content', async () => {
    tiles.brands.set(brand(1), brandCard(1));
    tiles.brands.set(brand(2), brandCard(2));
    tiles.failing = true;
    definitions.live_ = [
      live(SHOWCASE_1, tileConfig('brand'), { chosen: [brand(1), brand(2)] }, { content: 'brand' }),
    ];
    expect(await list({ ids: SHOWCASE_1 })).toEqual([]);
    expect(deps.cache.size()).toBe(0);

    tiles.failing = false;
    const preview = new PreviewShowcase(gate, deps);
    const result = await preview.execute(editor, {
      content: 'brand',
      config: { source: { kind: 'chosen' }, layout: 'tile-row', minimum: 2 },
      chosen: [brand(2), brand(1)],
    });
    expect(result.ok && result.value.from).toBe('source');
    expect(result.ok && tileIds(result.value.showcase ?? undefined)).toEqual([brand(2), brand(1)]);
    expect(deps.cache.size()).toBe(0);
  });
  it('checks every live showcase under the system actor and records source, fallback or hidden', async () => {
    const system = testCallContext(market, 'system', 'showcase-health-abcd');
    documentsFor(1, 2, 3);
    tiles.brands.set(brand(1), brandCard(1));
    tiles.brands.set(brand(2), brandCard(2));
    ranks.ranked.set('7d', [offer(1)]);
    const S = (n: number) => id<'StorefrontShowcase'>(0x5e0 + n);
    definitions.live_ = [
      live(S(1), config()),
      live(
        S(2),
        config({
          source: { kind: 'bestsellers', window: '7d' },
          layout: 'ranked-list',
          fallback: { source: { kind: 'new-arrivals' }, title: null },
        }),
      ),
      live(S(3), config({ source: { kind: 'bestsellers', window: '30d' } })),
      live(S(4), config({ source: { kind: 'page-context' } })),
      live(S(5), tileConfig('brand'), { chosen: [brand(1), brand(2)] }, { content: 'brand' }),
      live(
        S(6),
        config({ source: { kind: 'category', categoryId: CATEGORY, includeSubcategories: true } }),
      ),
    ];
    deps = {
      ...deps,
      categories: {
        subtreeOf: (_context: CallContext, categoryId: Id<'Category'>) =>
          Promise.resolve(categoryId === CATEGORY ? null : [categoryId]),
      },
    };

    expect(await new CheckShowcaseHealth(gate, deps).execute(anonymous, {})).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    const result = await new CheckShowcaseHealth(gate, deps).execute(system, {});

    expect(result).toEqual({
      ok: true,
      value: { checked: 5, skipped: 1, fallback: 1, hidden: 2, recorded: 5 },
    });
    const report = (n: number) => definitions.recorded[0]?.find((row) => row.showcaseId === S(n));
    expect(report(1)).toEqual({
      showcaseId: S(1),
      versionId: id<'StorefrontShowcaseVersion'>(0x7e0),
      stateCounter: 1,
      shown: 'source',
      reason: null,
      itemCount: 3,
    });
    expect(report(2)).toMatchObject({ shown: 'fallback', reason: null, itemCount: 3 });
    expect(report(3)).toMatchObject({ shown: 'hidden', reason: 'too-few', itemCount: 0 });
    expect(report(4)).toBeUndefined();
    expect(report(5)).toMatchObject({ shown: 'source', reason: null, itemCount: 2 });
    expect(report(6)).toMatchObject({
      shown: 'hidden',
      reason: 'source-unavailable',
      itemCount: 0,
    });
    // No cards are read for the check, and nothing is cached.
    expect(deps.cache.size()).toBe(0);

    definitions.failing = true;
    expect(await new CheckShowcaseHealth(gate, deps).execute(system, {})).toEqual({
      ok: false,
      error: { code: 'search.unavailable' },
    });
  });
  describe('personal showcases (phase 5)', () => {
    const CERTIFIED = id<'Category'>(0xcc);
    let views: PersonalViews | null;
    let certified: ReadonlySet<Id<'Category'>> | null;
    let signalCalls: { consent: boolean; guestToken: string | null }[];
    const signals: PersonalSignals = {
      recentViews: (_context, privacy) => {
        signalCalls.push({ consent: privacy.consent, guestToken: privacy.guestToken });
        return Promise.resolve(views);
      },
      certifiedCategoryIds: () => Promise.resolve(certified),
    };
    const privacy = { globalPrivacyControl: false, consent: true, guestToken: 'guest-token' };
    beforeEach(() => {
      views = { productIds: [], categoryIds: [] };
      certified = new Set([CERTIFIED]);
      signalCalls = [];
    });
    const personal = async (showcaseId: string = SHOWCASE_1) => {
      const result = await new ListPersonalShowcaseGuest(gate, { ...deps, signals }).execute(
        anonymous,
        { showcaseId, privacy },
      );
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value.showcase;
    };

    it('answers a personal showcase publicly with its look and no products, never built', async () => {
      documentsFor(1, 2, 3, 4);
      definitions.live_ = [
        live(SHOWCASE_1, config({ source: { kind: 'recently-viewed' } })),
        live(SHOWCASE_2, config()),
      ];
      shelves.reads.length = 0;
      const [first, second] = await list({ ids: `${SHOWCASE_1},${SHOWCASE_2}` });
      expect(first).toMatchObject({ id: SHOWCASE_1, personal: true, items: [], ranked: false });
      expect(first?.source).toEqual({ kind: 'recently-viewed' });
      // The other showcase is built as before and not de-duplicated against the personal one.
      expect(second?.personal).toBe(false);
      expect(offersOf(second)).toEqual([offer(1), offer(2), offer(3), offer(4)]);
      expect(signalCalls).toEqual([]);
    });

    it('fills "recently viewed" for the shopper, newest view first, re-checked', async () => {
      documentsFor(1, 2, 3, 4, 5);
      hidden.add(offer(2));
      definitions.live_ = [live(SHOWCASE_1, config({ source: { kind: 'recently-viewed' } }))];
      views = { productIds: [product(4), product(2), product(1), product(3)], categoryIds: [] };
      const shown = await personal();
      expect(shown).toMatchObject({ id: SHOWCASE_1, personal: true, from: 'source' });
      expect(offersOf(shown ?? undefined)).toEqual([offer(4), offer(1), offer(3)]);
      expect(shown?.items[0]?.price).toEqual({ amount: 400n, currency });
      expect(signalCalls).toEqual([{ consent: true, guestToken: 'guest-token' }]);
      // Nothing personal is ever kept in the shared answer cache.
      expect(deps.cache.size()).toBe(0);
    });

    it('fills "for you" only from the categories viewed, a certified category never a signal', async () => {
      shelves.documents = [
        hit(1, { categories: [OTHER_CATEGORY] }),
        hit(2, { categories: [CATEGORY] }),
        hit(3, { categories: [CERTIFIED] }),
        hit(4, { categories: [CATEGORY] }),
      ];
      for (const n of [1, 2, 3, 4]) sellUnits.units.set(offer(n), price(100n));
      shelves.browseAll = () => Promise.resolve(shelves.documents);
      sources.bestSellingOfferIds = () => Promise.resolve([offer(4), offer(1), offer(3)]);
      definitions.live_ = [live(SHOWCASE_1, config({ source: { kind: 'for-you' } }))];
      views = { productIds: [], categoryIds: [CATEGORY, CERTIFIED] };
      expect(offersOf((await personal()) ?? undefined)).toEqual([offer(4), offer(2)]);
      // Without the list of certified categories no category is safe: nothing is shown.
      certified = null;
      expect(await personal()).toBeNull();
    });

    it('shows nothing without views (no consent, Global Privacy Control, switch off), alike', async () => {
      documentsFor(1, 2, 3);
      definitions.live_ = [
        live(SHOWCASE_1, config({ source: { kind: 'for-you' } })),
        live(SHOWCASE_2, config({ source: { kind: 'recently-viewed' } })),
      ];
      sources.bestSellingOfferIds = () => Promise.resolve([offer(1), offer(2), offer(3)]);
      expect(await personal(SHOWCASE_1)).toBeNull();
      expect(await personal(SHOWCASE_2)).toBeNull();
      // Under the minimum it is hidden too, never filled with other products.
      views = { productIds: [product(1)], categoryIds: [] };
      expect(await personal(SHOWCASE_2)).toBeNull();
    });

    it('fills only a live personal showcase; any other id is null, a bad id 400', async () => {
      documentsFor(1, 2, 3);
      definitions.live_ = [live(SHOWCASE_1, config())];
      views = { productIds: [product(1), product(2)], categoryIds: [] };
      expect(await personal(SHOWCASE_1)).toBeNull();
      expect(await personal(SHOWCASE_2)).toBeNull();
      expect(signalCalls).toEqual([]);
      const bad = await new ListPersonalShowcaseGuest(gate, { ...deps, signals }).execute(
        anonymous,
        { showcaseId: 'x', privacy },
      );
      expect(bad).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'id', code: 'format' }] },
      });
    });

    it('is unavailable when the views or the showcase cannot be read', async () => {
      definitions.live_ = [live(SHOWCASE_1, config({ source: { kind: 'recently-viewed' } }))];
      views = null;
      const run = () =>
        new ListPersonalShowcaseGuest(gate, { ...deps, signals }).execute(anonymous, {
          showcaseId: SHOWCASE_1,
          privacy,
        });
      expect(await run()).toEqual({ ok: false, error: { code: 'search.unavailable' } });
      views = { productIds: [], categoryIds: [] };
      definitions.failing = true;
      expect(await run()).toEqual({ ok: false, error: { code: 'search.unavailable' } });
    });

    it("is the customer's own read; the guest read is anonymous", () => {
      expect(ListPersonalShowcase.access).toEqual({
        name: 'search.list-personal-showcase',
        rule: { kind: 'own-resources' },
        whenSellerNotApproved: 'deny',
      });
      expect(ListPersonalShowcaseGuest.access).toEqual({
        name: 'search.list-personal-showcase-guest',
        rule: { kind: 'anonymous' },
      });
    });

    it('previews a personal draft with its look only, and the health check skips it', async () => {
      const preview = await new PreviewShowcase(gate, deps).execute(editor, {
        content: 'product',
        // A personal source keeps the default filters (in stock only); anything else is refused.
        config: {
          ...config({ source: { kind: 'for-you' } }),
          filters: { ...config().filters!, inStockOnly: true },
        },
      });
      expect(preview.ok && preview.value.from).toBe('personal');
      expect(preview.ok && preview.value.showcase?.items).toEqual([]);
      definitions.live_ = [live(SHOWCASE_1, config({ source: { kind: 'for-you' } }))];
      const system = testCallContext(market, 'system', 'showcase-health-personal');
      expect(await new CheckShowcaseHealth(gate, deps).execute(system, {})).toEqual({
        ok: true,
        value: { checked: 0, skipped: 1, fallback: 0, hidden: 0, recorded: 0 },
      });
    });
  });

  describe('the page preview (page editor PR 1.1)', () => {
    it('is rate limited per client, though anonymous and spending a token', () => {
      const handler = Object.getOwnPropertyDescriptor(PagePreviewController.prototype, 'read')
        ?.value as () => unknown;
      expect(new Reflector().get(RATE_LIMIT_CLASS, handler)).toBe('public-showcases');
    });

    const PAGE = {
      kind: 'dynamic' as const,
      key: null,
      slug: 'eid-gifts',
      templateKey: 'campaign-landing',
      title: 'Eid gifts',
      seo: {},
      linked: null,
      versionNo: 2,
      publishedAt: null,
      slots: [],
      layout: null,
      sliders: [],
      programs: [],
    };
    const SLIDER_NOTES = [
      {
        id: '01990000-0000-7000-8000-0000000000e1' as Id<'StorefrontSlider'>,
        name: 'Home top',
        status: 'draft' as const,
        shown: true,
      },
    ];
    const NOTES = [
      { id: SHOWCASE_2, name: 'Iftar favourites', status: 'draft' as const, shown: true },
    ];

    it('is anonymous, refuses an unusable link and says when storefront cannot answer', async () => {
      expect(ViewPagePreview.access).toEqual({
        name: 'search.view-page-preview',
        rule: { kind: 'anonymous' },
      });
      const answers: ('invalid' | null)[] = ['invalid', null];
      for (const answer of answers) {
        const view = new ViewPagePreview(gate, {
          ...deps,
          previews: { redeem: () => Promise.resolve(answer) },
        });
        expect(await view.execute(anonymous, { token: 'mpp1_x' })).toEqual({
          ok: false,
          error: { code: answer === null ? 'search.unavailable' : 'search.preview-invalid' },
        });
      }
    });

    it('builds every showcase of the page in page order, de-duplicated, and never caches', async () => {
      documentsFor(1, 2, 3, 4, 5, 6);
      const asked: unknown[] = [];
      const view = new ViewPagePreview(gate, {
        ...deps,
        previews: {
          redeem: (_context, token) => {
            asked.push(token);
            return Promise.resolve({
              version: 'draft',
              page: PAGE,
              showcases: [live(SHOWCASE_1, config({ limit: 4 })), live(SHOWCASE_2, config())],
              notes: NOTES,
              sliderNotes: SLIDER_NOTES,
            });
          },
        },
      });
      const result = await view.execute(anonymous, { token: 'mpp1_token' });
      if (!result.ok) throw new Error(result.error.code);
      expect(asked).toEqual(['mpp1_token']);
      expect(result.value).toMatchObject({
        version: 'draft',
        page: PAGE,
        notes: NOTES,
        sliderNotes: SLIDER_NOTES,
      });
      expect(result.value.showcases.now).toEqual(T0);
      const [first, second] = result.value.showcases.showcases;
      expect(offersOf(first)).toEqual([offer(1), offer(2), offer(3), offer(4)]);
      // The lower showcase leaves out what the upper one shows, as on the buyer page.
      expect(offersOf(second)).toEqual([offer(5), offer(6)]);
      // Nothing was kept: the public read builds its own answer.
      documentsFor(7, 8, 9, 10);
      definitions.live_ = [live(SHOWCASE_1, config({ limit: 4 }))];
      expect(offersOf((await list({ ids: SHOWCASE_1 }))[0])).toEqual([
        offer(7),
        offer(8),
        offer(9),
        offer(10),
      ]);
    });
  });
});
