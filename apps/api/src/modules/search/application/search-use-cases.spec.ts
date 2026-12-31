import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OfferDocument, OfferHit } from '../domain/offer-document';
import { ConfigSearchPolicy } from '../infrastructure/config-search-policy';
import type { OfferDocumentRepository } from './ports/offer-document.repository';
import type { FeedFacts, OfferFeed } from './ports/offer-feed';
import type { OfferDietIndexFacts } from './ports/offer-diet-facts';
import type { OfferSearchReader, OfferSearchRequest } from './ports/offer-search.reader';
import type { OfferFacetReader } from './ports/offer-facet.reader';
import type { OfferSearchIndex } from './ports/offer-search-index';
import {
  StoreRowConflictError,
  type StoreDocumentRepository,
} from './ports/store-document.repository';
import type { StoreDocument, StoreHit } from '../domain/store-document';
import type { StoreSearchRequest } from './ports/store-search.reader';
import { SearchStores } from './use-cases/search-stores.use-case';
import type { NamedCategory, ScopeRow } from '../domain/scope-counts';
import type { ProductImages, PublicImage } from './ports/product-images';
import type { PublicVisibility } from './ports/public-visibility';
import type { SellerEligibility } from './ports/seller-eligibility';
import {
  sellUnitRefKey,
  type SellUnitRef,
  type SellUnitState,
  type SellUnitStates,
} from './ports/sell-unit-states';
import type { OfferVariantReader } from './ports/offer-variant.reader';
import type { ShelfDocumentsReader } from './ports/shelf-documents.reader';
import type { CategorySubtreeSource } from './ports/category-subtree';
import type { StoreResolver } from './ports/store-resolver';
import type { BrandProducts } from './ports/brand-products';
import type { SearchDependencies } from './search-dependencies';
import { SYNC_BATCH, WRITE_BATCH } from './sync-offers';
import { RebuildOfferIndex } from './use-cases/rebuild-offer-index.use-case';
import { SearchProducts } from './use-cases/search-products.use-case';
import { MemoryZeroResultLog } from './testing/memory-zero-result-log';
import {
  CATEGORY_DIRECT_PAGES,
  SyncOfferDocuments,
} from './use-cases/sync-offer-documents.use-case';
import { StubCardFacts } from './testing/stub-card-facts';
import { NO_WAS_PRICE, StubSalePrices } from './testing/stub-sale-prices';

// The three search use cases in memory on both Market fixtures (AU: english, en; ZZ: simple,
// ja): the index follows catalog, a rebuild repairs it, a query is checked against catalog and
// sellers before it is shown, and only the right caller may run each.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-15T10:00:00Z');
const T_OLD = Temporal.Instant.from('2026-10-14T10:00:00Z');

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const offer = (n: number): Id<'Offer'> => id<'Offer'>(0x1000 + n);
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const SUSPENDED = id<'Seller'>(0x52);
const PRODUCT = id<'Product'>(0x91);
const CATEGORY = id<'Category'>(0xca);
const SUBCATEGORY = id<'Category'>(0xcb);

/** Stock and price per `offerId/variantId`; an unlisted unit is out of stock and unpriced. */
class StubSellUnits implements SellUnitStates {
  readonly states_ = new Map<string, SellUnitState>();
  readonly asked: SellUnitRef[][] = [];
  failing = false;
  states(_context: CallContext, units: readonly SellUnitRef[]) {
    this.asked.push([...units]);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(
      new Map(
        units.flatMap((unit) => {
          const state = this.states_.get(sellUnitRefKey(unit));
          return state === undefined ? [] : [[sellUnitRefKey(unit), state] as const];
        }),
      ),
    );
  }
}

/** The variant reads over the memory documents (the hits' sell units and the GTIN lookup). */
class MemoryVariants implements OfferVariantReader {
  constructor(private readonly documents: MemoryDocuments) {}
  private docs(market: MarketContext): OfferDocument[] {
    return [...this.documents.rows.entries()]
      .filter(([key]) => key.startsWith(`${market.marketId}:`))
      .map(([, row]) => row.document);
  }
  sellUnitsOf(market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    const wanted = new Set(offerIds);
    return Promise.resolve(
      new Map(
        this.docs(market)
          .filter((doc) => wanted.has(doc.offerId))
          .map((doc) => [doc.offerId, { facetCodes: doc.facetCodes, variants: doc.variants }]),
      ),
    );
  }
  unitsWithGtin(market: MarketContext, gtin: string) {
    return Promise.resolve(
      this.docs(market).flatMap((doc) =>
        doc.variants
          .filter((variant) => variant.gtin === gtin)
          .map((variant) => ({ offerId: doc.offerId, variantId: variant.variantId })),
      ),
    );
  }
  hitsOf(market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    const wanted = new Set(offerIds);
    return Promise.resolve(
      this.docs(market)
        .filter((doc) => wanted.has(doc.offerId))
        .map((doc) => ({
          offerId: doc.offerId,
          productId: doc.productId,
          sellerId: doc.sellerId,
          name: doc.name,
          shortText: doc.shortText,
          categoryIds: doc.categoryIds,
          rank: 0,
        })),
    );
  }
}

class MemoryDocuments implements OfferDocumentRepository {
  readonly rows = new Map<string, { document: OfferDocument; indexedAt: Temporal.Instant }>();
  readonly markets = new Set<string>();
  private key(market: MarketContext, offerId: string): string {
    return `${market.marketId}:${offerId}`;
  }
  upsert(market: MarketContext, document: OfferDocument, indexedAt: Temporal.Instant) {
    this.markets.add(market.marketId);
    this.rows.set(this.key(market, document.offerId), { document, indexedAt });
    return Promise.resolve();
  }
  deleteMany(market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    let count = 0;
    for (const offerId of offerIds) {
      if (this.rows.delete(this.key(market, offerId))) count += 1;
    }
    return Promise.resolve(count);
  }
  offerIdsOfProduct(market: MarketContext, productId: Id<'Product'>) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${market.marketId}:`))
        .filter(([, row]) => row.document.productId === productId)
        .map(([, row]) => row.document.offerId),
    );
  }
  offerIdsInCategories(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
    limit: number,
    after?: Id<'Offer'>,
  ) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${market.marketId}:`))
        .filter(([, row]) => row.document.categoryIds.some((c) => categoryIds.includes(c)))
        .map(([, row]) => row.document.offerId)
        .sort()
        .filter((id) => after === undefined || id > after)
        .slice(0, limit),
    );
  }
  offerIdsOfSeller(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${market.marketId}:`))
        .filter(([, row]) => row.document.sellerId === sellerId)
        .map(([, row]) => row.document.offerId),
    );
  }
  offerIdsWithCultureCode(market: MarketContext, code: string, limit: number, after?: Id<'Offer'>) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${market.marketId}:`))
        .filter(([, row]) => row.document.cultureCodes.includes(code))
        .map(([, row]) => row.document.offerId)
        .sort()
        .filter((id) => after === undefined || id > after)
        .slice(0, limit),
    );
  }
  deleteIndexedBefore(market: MarketContext, before: Temporal.Instant, limit: number) {
    let count = 0;
    for (const [key, row] of this.rows) {
      if (count >= limit) break;
      if (
        key.startsWith(`${market.marketId}:`) &&
        Temporal.Instant.compare(row.indexedAt, before) < 0
      ) {
        this.rows.delete(key);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
}

class StubFeed implements OfferFeed {
  facts_ = new Map<Id<'Offer'>, FeedFacts>();
  published: Id<'Offer'>[] = [];
  /** The Offers of products with each tag. */
  byTopic = new Map<Id<'Topic'>, readonly Id<'Offer'>[]>();
  failing = false;
  readonly locales: string[] = [];
  facts(_context: CallContext, offerIds: readonly Id<'Offer'>[], locale: string) {
    this.locales.push(locale);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(
      new Map(
        offerIds.flatMap((o) => (this.facts_.has(o) ? [[o, this.facts_.get(o)!] as const] : [])),
      ),
    );
  }
  publishedIds(
    _context: CallContext,
    input: {
      productId?: Id<'Product'>;
      sellerId?: Id<'Seller'>;
      topicId?: Id<'Topic'>;
      after?: Id<'Offer'>;
      limit: number;
    },
  ) {
    if (this.failing) return Promise.resolve(null);
    const ids = this.published
      .filter(
        (o) => input.productId === undefined || this.facts_.get(o)?.productId === input.productId,
      )
      .filter(
        (o) => input.sellerId === undefined || this.facts_.get(o)?.sellerId === input.sellerId,
      )
      .filter(
        (o) => input.topicId === undefined || (this.byTopic.get(input.topicId) ?? []).includes(o),
      )
      .filter((o) => input.after === undefined || o > input.after)
      .sort()
      .slice(0, input.limit);
    return Promise.resolve(ids);
  }
}

/** The may-sell contract: every seller may sell except the suspended ones. */
class StubSellers implements SellerEligibility {
  suspended = new Set<Id<'Seller'>>();
  failing = false;
  readonly asked: Id<'Seller'>[][] = [];
  eligible(_context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    this.asked.push([...sellerIds]);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(new Set(sellerIds.filter((s) => !this.suspended.has(s))));
  }
}

class StubReader implements OfferSearchReader {
  hits: OfferHit[] = [];
  readonly requests: { market: string; request: OfferSearchRequest }[] = [];
  search(market: MarketContext, request: OfferSearchRequest) {
    this.requests.push({ market: market.marketId, request });
    return Promise.resolve(this.hits.slice(0, request.limit));
  }
}

/** The scope rows the stub index answers (reset by each test's setup). */
const scopeRowsOf: { rows: readonly ScopeRow[] } = { rows: [] };

/** What the stub store query answers and was asked (reset by each test's setup). */
const storeSearch: {
  hits: StoreHit[];
  counts: Map<Id<'Seller'>, number>;
  requests: StoreSearchRequest[];
} = { hits: [], counts: new Map(), requests: [] };

/** The public stores the stub directory answers (reset by each test's setup). */
const storeNames = new Map<Id<'Seller'>, { slug: string; name: string }>();

/** The admin's category keywords the stub catalog answers; null: they cannot be read. */
const keywordsOf: { byCategory: ReadonlyMap<Id<'Category'>, readonly string[]> | null } = {
  byCategory: new Map(),
};
const treeOf: { nodes: readonly NamedCategory[] | null } = { nodes: [] };

const noFacets: OfferFacetReader = {
  searchFiltered: () => Promise.resolve([]),
  facetRows: () => Promise.resolve([]),
  numberRows: () => Promise.resolve([]),
};

/** The index port over the stub reader and the given facet reader (no scope rows). */
const indexOf = (
  reader: OfferSearchReader,
  facets: OfferFacetReader = noFacets,
): OfferSearchIndex => ({
  search: (market, request) => reader.search(market, request),
  searchFiltered: (market, request) => facets.searchFiltered(market, request),
  facetRows: (market, scope) => facets.facetRows(market, scope),
  numberRows: (market, scope, attrs) => facets.numberRows(market, scope, attrs),
  scopeRows: () => Promise.resolve(scopeRowsOf.rows),
  searchStores: (_market, request) => {
    storeSearch.requests.push(request);
    return Promise.resolve(storeSearch.hits.slice(0, request.limit));
  },
  suggestOffers: () => Promise.resolve([]),
  suggestScopeRows: () => Promise.resolve([]),
  suggestStores: () => Promise.resolve([]),
});

class MemoryStores implements StoreDocumentRepository {
  readonly rows = new Map<Id<'Seller'>, StoreDocument>();
  /** Writes that meet a concurrent sync (a handed-over address) before one goes through. */
  conflicts = 0;
  writes = 0;
  onConflict: () => void = () => undefined;
  upsertMany(_market: MarketContext, documents: readonly StoreDocument[]) {
    this.writes += 1;
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      this.onConflict();
      return Promise.reject(new StoreRowConflictError());
    }
    for (const document of documents) this.rows.set(document.sellerId, document);
    return Promise.resolve();
  }
  deleteMany(_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    let count = 0;
    for (const sellerId of sellerIds) if (this.rows.delete(sellerId)) count += 1;
    return Promise.resolve(count);
  }
  deleteIndexedBefore() {
    return Promise.resolve(0);
  }
  sellersOfOffers() {
    return Promise.resolve(new Set<Id<'Seller'>>());
  }
  productsOfSellers() {
    return Promise.resolve(new Map<Id<'Seller'>, ReadonlySet<Id<'Product'>>>());
  }
  offerCounts() {
    return Promise.resolve(storeSearch.counts);
  }
}

class StubVisibility implements PublicVisibility {
  hidden = new Set<Id<'Offer'>>();
  failing = false;
  visible(
    _context: CallContext,
    offers: readonly { offerId: Id<'Offer'>; sellerId: Id<'Seller'> }[],
  ) {
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(
      new Set(offers.filter((o) => !this.hidden.has(o.offerId)).map((o) => o.offerId)),
    );
  }
}

class StubImages implements ProductImages {
  images_ = new Map<Id<'Product'>, PublicImage[]>();
  failing = false;
  readonly asked: Id<'Product'>[][] = [];
  of(_context: CallContext, productIds: readonly Id<'Product'>[]) {
    this.asked.push([...productIds]);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(new Map(this.images_));
  }
}

class StubStores implements StoreResolver {
  stores = new Map<string, Id<'Seller'>>();
  failing = false;
  readonly asked: string[] = [];
  sellerIdOf(_context: CallContext, slug: string) {
    this.asked.push(slug);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve({ sellerId: this.stores.get(slug) ?? null });
  }
}

class StubBrands implements BrandProducts {
  productIdsOfBrand() {
    return Promise.resolve(null);
  }
  brands = new Map<string, { productIds: Id<'Product'>[]; truncated: boolean }>();
  failing = false;
  readonly asked: string[] = [];
  productIdsOf(_context: CallContext, slug: string) {
    this.asked.push(slug);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve(this.brands.get(slug) ?? { productIds: [], truncated: false });
  }
}

class StubCategories implements CategorySubtreeSource {
  children = new Map<Id<'Category'>, Id<'Category'>[]>();
  failing = false;
  readonly asked: Id<'Category'>[] = [];
  subtreeOf(_context: CallContext, categoryId: Id<'Category'>) {
    this.asked.push(categoryId);
    if (this.failing) return Promise.resolve(null);
    return Promise.resolve([categoryId, ...(this.children.get(categoryId) ?? [])]);
  }
}

class StubShelves implements ShelfDocumentsReader {
  hits: OfferHit[] = [];
  readonly browsed: {
    market: string;
    sellerId: Id<'Seller'>;
    categoryIds: readonly Id<'Category'>[] | null;
    limit: number;
    offset: number;
  }[] = [];
  byOfferIds() {
    return Promise.resolve([]);
  }
  byProductId() {
    return Promise.resolve([]);
  }
  byProductIds() {
    return Promise.resolve([]);
  }
  browseAll() {
    return Promise.resolve([]);
  }
  readonly browsedProducts: {
    market: string;
    productIds: readonly Id<'Product'>[];
    categoryIds: readonly Id<'Category'>[] | null;
    limit: number;
    offset: number;
  }[] = [];
  browseByProducts(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
    categoryIds: readonly Id<'Category'>[] | null,
    limit: number,
    offset: number,
  ) {
    this.browsedProducts.push({ market: market.marketId, productIds, categoryIds, limit, offset });
    return Promise.resolve(
      this.hits.filter((h) => productIds.includes(h.productId)).slice(offset, offset + limit),
    );
  }
  browseBySeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    categoryIds: readonly Id<'Category'>[] | null,
    limit: number,
    offset: number,
  ) {
    this.browsed.push({ market: market.marketId, sellerId, categoryIds, limit, offset });
    return Promise.resolve(
      this.hits.filter((h) => h.sellerId === sellerId).slice(offset, offset + limit),
    );
  }
}

const sellable = (overrides: Partial<FeedFacts> = {}): FeedFacts => ({
  sellerId: SELLER,
  productId: PRODUCT,
  sellable: true,
  name: 'Halal beef sausages',
  shortText: 'Twelve sausages',
  categoryIds: [CATEGORY],
  attributes: { searchText: '', facets: [], numbers: {} },
  variants: [],
  topicWords: [],
  ...overrides,
});

const hit = (n: number): OfferHit => ({
  offerId: offer(n),
  productId: PRODUCT,
  sellerId: SELLER,
  name: `Product ${n}`,
  shortText: null,
  categoryIds: [CATEGORY],
  rank: 1 / n,
});

describe.each([
  ['AU', 'en', 'english', 'AUD', 'Australia/Brisbane'],
  ['ZZ', 'ja', 'simple', 'JPY', 'Asia/Tokyo'],
] as const)('product search in market %s', (code, locale, config, currency, timeZone) => {
  const market = testMarketContext(code, 'default');
  // The rating boost is off in AU (the default) and on in the synthetic Market.
  const boostOf = code === 'ZZ' ? { weightBps: 500, priorCount: 5, priorMeanTimes100: 300 } : null;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'search-system-abcd');
  const anonymous = testCallContext(market, 'anonymous', 'search-anon-abcdef');

  let documents: MemoryDocuments;
  let storeRows: MemoryStores;
  let feed: StubFeed;
  let reader: StubReader;
  let visibility: StubVisibility;
  let sellers: StubSellers;
  let images: StubImages;
  let stores: StubStores;
  let brands: StubBrands;
  let shelves: StubShelves;
  let categories: StubCategories;
  let sellUnits: StubSellUnits;
  let zeroResults: MemoryZeroResultLog;
  let deps: SearchDependencies;
  let cards: StubCardFacts;
  let sales: StubSalePrices;
  // The cultures catalog's facade answers per Offer (multi-culture package 3a); `down` fails it.
  const cultureSource = {
    codes: new Map<Id<'Offer'>, readonly string[]>(),
    down: false,
    asked: [] as Id<'Offer'>[][],
    visibleCodes(_c: CallContext, offerIds: readonly Id<'Offer'>[]) {
      this.asked.push([...offerIds]);
      if (this.down) return Promise.resolve(null);
      return Promise.resolve(
        new Map(offerIds.flatMap((id) => (this.codes.has(id) ? [[id, this.codes.get(id)!]] : []))),
      );
    },
  };

  // The diet facts catalog's `dietFacts` answers per Offer (DA2 part 3); `down` fails it.
  // An Offer not in `facts` is "not recorded" (null); one in `missing` is left out of the answer.
  const dietSource = {
    facts: new Map<Id<'Offer'>, OfferDietIndexFacts>(),
    missing: new Set<Id<'Offer'>>(),
    down: false,
    asked: [] as Id<'Offer'>[][],
    dietFacts(_c: CallContext, offerIds: readonly Id<'Offer'>[]) {
      this.asked.push([...offerIds]);
      if (this.down) return Promise.resolve(null);
      return Promise.resolve(
        new Map<Id<'Offer'>, OfferDietIndexFacts | null>(
          offerIds
            .filter((id) => !this.missing.has(id))
            .map((id) => [id, this.facts.get(id) ?? null]),
        ),
      );
    },
  };

  beforeEach(() => {
    documents = new MemoryDocuments();
    storeRows = new MemoryStores();
    feed = new StubFeed();
    reader = new StubReader();
    visibility = new StubVisibility();
    sellers = new StubSellers();
    images = new StubImages();
    stores = new StubStores();
    brands = new StubBrands();
    shelves = new StubShelves();
    categories = new StubCategories();
    sellUnits = new StubSellUnits();
    zeroResults = new MemoryZeroResultLog();
    scopeRowsOf.rows = [];
    treeOf.nodes = [];
    keywordsOf.byCategory = new Map();
    storeNames.clear();
    storeSearch.hits = [];
    storeSearch.counts = new Map();
    storeSearch.requests = [];
    cultureSource.codes.clear();
    cultureSource.down = false;
    cultureSource.asked = [];
    dietSource.facts.clear();
    dietSource.missing.clear();
    dietSource.down = false;
    dietSource.asked = [];
    cards = new StubCardFacts();
    sales = new StubSalePrices();
    deps = {
      cards,
      sales,
      wasPrice: NO_WAS_PRICE,
      unitOfWork: new FakeUnitOfWork(),
      documents,
      storeDocuments: storeRows,
      index: indexOf(reader),
      categoryTree: { tree: () => Promise.resolve(treeOf.nodes) },
      categoryKeywords: { keywords: () => Promise.resolve(keywordsOf.byCategory) },
      cultures: cultureSource,
      diets: dietSource,
      foodFilters: { foodFilters: () => Promise.resolve({ state: 'off' as const }) },
      storeDirectory: { publicStores: () => Promise.resolve(new Map(storeNames.entries())) },
      filterSource: { filters: () => Promise.resolve([]) },
      policy: new ConfigSearchPolicy(markets),
      feed,
      visibility,
      sellers,
      clock: new FixedClock(T0),
      shelves,
      stores,
      brands,
      images,
      categories,
      sellUnits,
      variants: new MemoryVariants(documents),
      zeroResults,
    };
  });

  describe('the Market settings', () => {
    it('come from the Market file, never from a default Market', () => {
      expect(deps.policy.settings(market)).toEqual({
        textSearchConfig: config,
        locale,
        currency,
        timeZone,
        ratingBoost: boostOf,
      });
    });
  });

  describe('SyncOfferDocuments', () => {
    it('indexes a sellable Offer in the Market locale with its Market configuration', async () => {
      feed.facts_.set(offer(1), sellable({ categoryIds: [CATEGORY, CATEGORY] }));
      const result = await new SyncOfferDocuments(gate, deps).execute(system, {
        offerIds: [offer(1)],
      });

      expect(result).toEqual({ ok: true, value: { upserted: 1, deleted: 0 } });
      expect(feed.locales).toEqual([locale]);
      expect([...documents.rows.values()].map((row) => row.document)).toEqual([
        {
          offerId: offer(1),
          productId: PRODUCT,
          sellerId: SELLER,
          locale,
          name: 'Halal beef sausages',
          shortText: 'Twelve sausages',
          categoryIds: [CATEGORY],
          textSearchConfig: config,
          searchText: null,
          cultureCodes: [],
          facetCodes: [],
          numbers: {},
          variants: [],
        },
      ]);
      expect(documents.markets).toEqual(new Set([code]));
    });

    describe('product tags (panel-site links PR 7)', () => {
      const TOPIC = '01990000-0000-7000-8000-0000000000d1' as Id<'Topic'>;
      const sync = (input: Parameters<SyncOfferDocuments['execute']>[1]) =>
        new SyncOfferDocuments(gate, deps).execute(system, input);
      const textOf = (id: Id<'Offer'>) =>
        [...documents.rows.values()].find((row) => row.document.offerId === id)?.document
          .searchText;

      it('re-reads the words of the published Offers with the changed tag only', async () => {
        feed.published = [offer(1), offer(2)];
        feed.byTopic.set(TOPIC, [offer(1)]);
        feed.facts_.set(offer(1), sellable({ topicWords: ['BBQ', 'barbecue'] }));
        feed.facts_.set(offer(2), sellable());

        expect(await sync({ topicId: TOPIC })).toEqual({
          ok: true,
          value: { upserted: 1, deleted: 0 },
        });
        expect(textOf(offer(1))).toBe('BBQ barbecue');

        // The tag is archived: catalog answers no words, and they leave the document.
        feed.facts_.set(offer(1), sellable());
        await sync({ topicId: TOPIC });
        expect(textOf(offer(1))).toBeNull();
      });

      it('hands a tag on too many Offers to the reindex after the direct pages', async () => {
        const many = Array.from({ length: CATEGORY_DIRECT_PAGES * SYNC_BATCH + 1 }, (_, n) =>
          offer(n + 1),
        );
        for (const id of many) feed.facts_.set(id, sellable());
        feed.published = many;
        feed.byTopic.set(TOPIC, many);

        expect(await sync({ topicId: TOPIC })).toEqual({
          ok: true,
          value: { upserted: CATEGORY_DIRECT_PAGES * SYNC_BATCH, deleted: 0, handedOff: true },
        });
      });

      it('throws when catalog cannot name the Offers, so the delivery is retried', async () => {
        feed.failing = true;
        await expect(sync({ topicId: TOPIC })).rejects.toThrow('catalog ids unavailable');
      });
    });

    describe('culture codes (multi-culture package 3a; ADR-0047 decision 8)', () => {
      const certified = code === 'AU' ? 'muslim' : 'jewish';
      const sync = (input: Parameters<SyncOfferDocuments['execute']>[1]) =>
        new SyncOfferDocuments(gate, deps).execute(system, input);
      const stored = (id: Id<'Offer'>) =>
        [...documents.rows.values()].find((row) => row.document.offerId === id)?.document;

      it("writes the codes catalog's facade answers, asked only for the Offers that get a document", async () => {
        feed.facts_.set(offer(1), sellable());
        feed.facts_.set(offer(2), sellable({ sellable: false }));
        cultureSource.codes.set(offer(1), ['general', certified]);

        expect(await sync({ offerIds: [offer(1), offer(2)] })).toEqual({
          ok: true,
          value: { upserted: 1, deleted: 0 },
        });
        expect(stored(offer(1))?.cultureCodes).toEqual(['general', certified]);
        expect(cultureSource.asked).toEqual([[offer(1)]]);
      });

      it('an Offer the facade does not name is visible in no culture', async () => {
        feed.facts_.set(offer(1), sellable());
        await sync({ offerIds: [offer(1)] });
        expect(stored(offer(1))?.cultureCodes).toEqual([]);
      });

      it('throws when the facade cannot answer, so the delivery is retried (never indexed as none)', async () => {
        feed.facts_.set(offer(1), sellable());
        cultureSource.codes.set(offer(1), [certified]);
        await sync({ offerIds: [offer(1)] });
        cultureSource.down = true;
        cultureSource.codes.set(offer(1), []);

        await expect(sync({ offerIds: [offer(1)] })).rejects.toThrow('culture visibility');
        expect(stored(offer(1))?.cultureCodes).toEqual([certified]);
      });

      it('a culture mark change re-syncs the subtree directly up to the threshold, then hands off', async () => {
        const many = CATEGORY_DIRECT_PAGES * SYNC_BATCH + 1;
        for (let n = 1; n <= many; n += 1) {
          feed.facts_.set(offer(n), sellable());
          cultureSource.codes.set(offer(n), [certified]);
        }
        await sync({ offerIds: Array.from({ length: many }, (_, n) => offer(n + 1)) });
        for (let n = 1; n <= many; n += 1) cultureSource.codes.set(offer(n), []);

        const small = await sync({ categoryId: CATEGORY });
        expect(small).toEqual({ ok: true, value: { upserted: many, deleted: 0 } });
        const handed = await sync({ categoryId: CATEGORY, handOffAbove: true });
        expect(handed).toEqual({
          ok: true,
          value: { upserted: CATEGORY_DIRECT_PAGES * SYNC_BATCH, deleted: 0, handedOff: true },
        });
      });

      it('a small subtree is synced in full and never handed off', async () => {
        feed.facts_.set(offer(1), sellable());
        cultureSource.codes.set(offer(1), [certified]);
        await sync({ offerIds: [offer(1)] });
        cultureSource.codes.set(offer(1), []);
        expect(await sync({ categoryId: CATEGORY, handOffAbove: true })).toEqual({
          ok: true,
          value: { upserted: 1, deleted: 0 },
        });
        expect(stored(offer(1))?.cultureCodes).toEqual([]);
      });
    });

    describe('diet and allergen facets (diet and allergen plan, DA2 part 3)', () => {
      const sync = (input: Parameters<SyncOfferDocuments['execute']>[1]) =>
        new SyncOfferDocuments(gate, deps).execute(system, input);
      const stored = (id: Id<'Offer'>) =>
        [...documents.rows.values()].find((row) => row.document.offerId === id)?.document;
      const reviewed: OfferDietIndexFacts = {
        contains: ['milk', 'soy'],
        mayContain: ['peanut'],
        statementComplete: true,
        freeFrom: ['egg', 'sesame'],
        diets: ['vegetarian', 'low-sugar'],
      };

      it("indexes catalog's buyer-facing facts as facets, asked only for the Offers that get a document", async () => {
        feed.facts_.set(offer(1), sellable());
        feed.facts_.set(offer(2), sellable({ sellable: false }));
        dietSource.facts.set(offer(1), reviewed);

        await sync({ offerIds: [offer(1), offer(2)] });
        expect(stored(offer(1))?.facetCodes).toEqual([
          'food-contains=milk',
          'food-contains=soy',
          'food-may-contain=peanut',
          'food-free-from=egg',
          'food-free-from=sesame',
          'food-diet=vegetarian',
          'food-diet=low-sugar',
          'food-statement=complete',
        ]);
        expect(dietSource.asked).toEqual([[offer(1)]]);
      });

      it('never keeps a raw Food facts facet: a claim under review is not findable', async () => {
        feed.facts_.set(
          offer(1),
          sellable({
            attributes: {
              searchText: '',
              facets: [
                'brand=acme',
                'food-diet=gluten-free',
                'food-allergen-statement-complete=true',
                'food-free-from=milk',
                'food-statement=complete',
              ],
              numbers: {},
            },
          }),
        );
        // Under review: catalog answers the restrictive facts only.
        dietSource.facts.set(offer(1), {
          contains: ['wheat'],
          mayContain: [],
          statementComplete: false,
          freeFrom: [],
          diets: [],
        });

        await sync({ offerIds: [offer(1)] });
        expect(stored(offer(1))?.facetCodes).toEqual(['food-contains=wheat', 'brand=acme']);
      });

      it('an Offer with no food facts carries no food facet', async () => {
        feed.facts_.set(offer(1), sellable());
        await sync({ offerIds: [offer(1)] });
        expect(stored(offer(1))?.facetCodes).toEqual([]);
      });

      it('the facet limit never cuts an allergen: diet facets come first', async () => {
        const many = Array.from({ length: 120 }, (_, n) => `colour=c${n}`);
        feed.facts_.set(
          offer(1),
          sellable({ attributes: { searchText: '', facets: many, numbers: {} } }),
        );
        dietSource.facts.set(offer(1), reviewed);

        await sync({ offerIds: [offer(1)] });
        const facets = stored(offer(1))?.facetCodes ?? [];
        expect(facets).toHaveLength(100);
        expect(facets.slice(0, 3)).toEqual([
          'food-contains=milk',
          'food-contains=soy',
          'food-may-contain=peanut',
        ]);
      });

      it('throws when the facts cannot be read, so the delivery is retried (never indexed without allergens)', async () => {
        feed.facts_.set(offer(1), sellable());
        dietSource.facts.set(offer(1), reviewed);
        await sync({ offerIds: [offer(1)] });
        dietSource.down = true;

        await expect(sync({ offerIds: [offer(1)] })).rejects.toThrow('diet facts unavailable');
        expect(stored(offer(1))?.facetCodes).toContain('food-contains=milk');
      });

      it('throws when the answer leaves out an Offer that gets a document (never indexed without allergens)', async () => {
        feed.facts_.set(offer(1), sellable());
        feed.facts_.set(offer(2), sellable());
        dietSource.missing.add(offer(2));

        await expect(sync({ offerIds: [offer(1), offer(2)] })).rejects.toThrow(
          'diet facts unavailable',
        );
        expect(stored(offer(1))).toBeUndefined();
      });

      it('a decided review re-reads every Offer of the product', async () => {
        feed.facts_.set(offer(1), sellable());
        await sync({ offerIds: [offer(1)] });
        expect(stored(offer(1))?.facetCodes).toEqual([]);
        dietSource.facts.set(offer(1), reviewed);

        await sync({ productId: PRODUCT });
        expect(stored(offer(1))?.facetCodes).toContain('food-free-from=egg');
      });
    });

    describe('names in the searchable text (search 1a)', () => {
      const parent = '00000000-0000-7000-8000-0000000000c1' as Id<'Category'>;
      const run = () =>
        new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(1)] });

      it("adds the seller's public store name and the category names of every level", async () => {
        treeOf.nodes = [
          { id: parent, parentId: null, name: 'Meat' },
          { id: CATEGORY, parentId: parent, name: 'Sausages' },
        ];
        storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });
        feed.facts_.set(offer(1), sellable({ categoryIds: [CATEGORY] }));

        await run();

        const [row] = [...documents.rows.values()];
        expect(row?.document.searchText).toBe("Ali's Butcher Sausages Meat");
      });

      it("adds the category keywords after the names, and drops one the admin took off at the category's next sync", async () => {
        treeOf.nodes = [
          { id: parent, parentId: null, name: 'Meat' },
          { id: CATEGORY, parentId: parent, name: 'Sausages' },
        ];
        keywordsOf.byCategory = new Map([
          [parent, ['گوشت']],
          [CATEGORY, ['snags', 'barbecue']],
        ]);
        feed.facts_.set(offer(1), sellable({ categoryIds: [CATEGORY] }));
        await run();
        expect([...documents.rows.values()][0]?.document.searchText).toBe(
          'Sausages Meat snags barbecue گوشت',
        );

        keywordsOf.byCategory = new Map([[CATEGORY, ['snags']]]);
        await new SyncOfferDocuments(gate, deps).execute(system, { categoryId: CATEGORY });
        expect([...documents.rows.values()][0]?.document.searchText).toBe('Sausages Meat snags');
      });

      it('throws, so the delivery is retried, when the keywords cannot be read', async () => {
        keywordsOf.byCategory = null;
        feed.facts_.set(offer(1), sellable());
        await expect(run()).rejects.toThrow('category keywords unavailable');
        expect(documents.rows.size).toBe(0);
      });

      it('re-syncs the Offers that name a renamed category, and only those', async () => {
        treeOf.nodes = [{ id: CATEGORY, parentId: null, name: 'Sausages' }];
        feed.facts_.set(offer(1), sellable({ categoryIds: [CATEGORY] }));
        await run();
        treeOf.nodes = [{ id: CATEGORY, parentId: null, name: 'Smallgoods' }];

        const result = await new SyncOfferDocuments(gate, deps).execute(system, {
          categoryId: CATEGORY,
        });

        expect(result).toEqual({ ok: true, value: { upserted: 1, deleted: 0 } });
        const [row] = [...documents.rows.values()];
        expect(row?.document.searchText).toBe('Smallgoods');
      });

      it('indexes without a store name for a seller that has no public store', async () => {
        feed.facts_.set(offer(1), sellable());
        await run();
        const [row] = [...documents.rows.values()];
        expect(row?.document.searchText).toBeNull();
      });

      it('throws, so the delivery is retried, when the category tree cannot be read', async () => {
        treeOf.nodes = null;
        feed.facts_.set(offer(1), sellable());
        await expect(run()).rejects.toThrow('category tree unavailable');
        expect(documents.rows.size).toBe(0);
      });
    });

    it('deletes the document of an Offer that is unlisted, deleted, unknown or has no text', async () => {
      for (const n of [1, 2, 3, 4]) {
        feed.facts_.set(offer(n), sellable());
        await new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(n)] });
      }
      feed.facts_.set(offer(1), sellable({ sellable: false }));
      feed.facts_.set(offer(2), sellable({ name: null }));
      feed.facts_.delete(offer(3));
      feed.facts_.set(offer(4), sellable({ name: '   ' }));

      const result = await new SyncOfferDocuments(gate, deps).execute(system, {
        offerIds: [offer(1), offer(2), offer(3), offer(4)],
      });

      expect(result).toEqual({ ok: true, value: { upserted: 0, deleted: 4 } });
      expect(documents.rows.size).toBe(0);
    });

    it('is idempotent: a repeated delivery leaves one document', async () => {
      feed.facts_.set(offer(1), sellable());
      const sync = new SyncOfferDocuments(gate, deps);
      await sync.execute(system, { offerIds: [offer(1)] });
      await sync.execute(system, { offerIds: [offer(1), offer(1)] });

      expect(documents.rows.size).toBe(1);
    });

    it('re-reads every Offer of a product, including one that only has a document', async () => {
      feed.facts_.set(offer(1), sellable());
      feed.facts_.set(offer(2), sellable());
      feed.published = [offer(1), offer(2)];
      await documents.upsert(market, { ...documentOf(offer(9)), productId: PRODUCT }, T_OLD);

      const result = await new SyncOfferDocuments(gate, deps).execute(system, {
        productId: PRODUCT,
      });

      expect(result).toEqual({ ok: true, value: { upserted: 2, deleted: 1 } });
      expect([...documents.rows.values()].map((row) => row.document.offerId).sort()).toEqual([
        offer(1),
        offer(2),
      ]);
    });

    it('gives no document to an Offer whose seller may not sell, and asks only about sellable ones', async () => {
      feed.facts_.set(offer(1), sellable());
      feed.facts_.set(offer(2), sellable({ sellerId: SUSPENDED }));
      feed.facts_.set(offer(3), sellable({ sellerId: id<'Seller'>(0x53), sellable: false }));
      sellers.suspended.add(SUSPENDED);
      await documents.upsert(market, { ...documentOf(offer(2)), sellerId: SUSPENDED }, T_OLD);

      const result = await new SyncOfferDocuments(gate, deps).execute(system, {
        offerIds: [offer(1), offer(2), offer(3)],
      });

      expect(result).toEqual({ ok: true, value: { upserted: 1, deleted: 1 } });
      expect([...documents.rows.values()].map((row) => row.document.offerId)).toEqual([offer(1)]);
      expect(sellers.asked).toEqual([[SELLER, SUSPENDED]]);
    });

    it("drops a suspended seller's documents and brings them back on reinstatement", async () => {
      for (const n of [1, 2]) {
        feed.facts_.set(offer(n), sellable({ sellerId: SUSPENDED }));
        feed.published.push(offer(n));
      }
      feed.facts_.set(offer(3), sellable());
      feed.published.push(offer(3));
      const sync = new SyncOfferDocuments(gate, deps);
      await sync.execute(system, { offerIds: [offer(1), offer(2), offer(3)] });
      // Unlisted since: catalog no longer lists it as published, but it still has a document.
      feed.published = feed.published.filter((o) => o !== offer(2));
      expect(documents.rows.size).toBe(3);

      sellers.suspended.add(SUSPENDED);
      const suspended = await sync.execute(system, { sellerId: SUSPENDED });

      expect(suspended).toEqual({ ok: true, value: { upserted: 0, deleted: 2 } });
      expect([...documents.rows.values()].map((row) => row.document.offerId)).toEqual([offer(3)]);

      sellers.suspended.delete(SUSPENDED);
      const reinstated = await sync.execute(system, { sellerId: SUSPENDED });

      expect(reinstated).toEqual({ ok: true, value: { upserted: 1, deleted: 0 } });
      expect([...documents.rows.values()].map((row) => row.document.offerId).sort()).toEqual(
        [offer(1), offer(3)].sort(),
      );
    });

    it('waits for the public store of a just-approved seller: throws until sellers shows it', async () => {
      feed.facts_.set(offer(1), sellable());
      feed.published.push(offer(1));
      const sync = new SyncOfferDocuments(gate, deps);

      // Sellers has not recorded the store yet (its unit runs after identity's approval commits).
      await expect(
        sync.execute(system, { sellerId: SELLER, publicStoreRequired: true }),
      ).rejects.toThrow('no public store yet');
      expect(documents.rows.size).toBe(0);

      storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });
      const result = await sync.execute(system, { sellerId: SELLER, publicStoreRequired: true });

      expect(result).toEqual({ ok: true, value: { upserted: 1, deleted: 0 } });
      expect([...documents.rows.values()][0]?.document.searchText).toContain("Ali's Butcher");
    });

    it('throws when the may-sell contract cannot answer, writing nothing', async () => {
      feed.facts_.set(offer(1), sellable());
      sellers.failing = true;
      await documents.upsert(market, documentOf(offer(1)), T_OLD);

      await expect(
        new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(1)] }),
      ).rejects.toThrow('seller eligibility unavailable');
      expect(documents.rows.get(`${code}:${offer(1)}`)?.indexedAt).toEqual(T_OLD);
    });

    it('throws when catalog cannot answer, so the delivery is retried', async () => {
      feed.failing = true;
      await expect(
        new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(1)] }),
      ).rejects.toThrow('catalog facts unavailable');
    });

    it('is for the system only', async () => {
      for (const caller of [anonymous]) {
        const result = await new SyncOfferDocuments(gate, deps).execute(caller, {
          offerIds: [offer(1)],
        });
        expect(result).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      }
      expect(feed.locales).toEqual([]);
    });
  });

  describe('RebuildOfferIndex', () => {
    it('indexes every published Offer page by page and drops what it did not touch', async () => {
      const total = SYNC_BATCH + 50;
      for (let n = 1; n <= total; n += 1) {
        feed.facts_.set(offer(n), sellable({ sellable: n !== 7 }));
        feed.published.push(offer(n));
      }
      await documents.upsert(market, documentOf(offer(7)), T_OLD);
      await documents.upsert(market, documentOf(offer(9999)), T_OLD);

      const result = await new RebuildOfferIndex(gate, deps).execute(system, {});

      expect(result).toEqual({
        ok: true,
        value: { offers: total, upserted: total - 1, deleted: 1, stale: 1 },
      });
      expect(documents.rows.size).toBe(total - 1);
      expect(documents.rows.has(`${code}:${offer(9999)}`)).toBe(false);
    });

    it('writes in small units, so a slow (cold) database stays inside the time of a unit', async () => {
      const total = SYNC_BATCH + 50;
      for (let n = 1; n <= total; n += 1) {
        feed.facts_.set(offer(n), sellable());
        feed.published.push(offer(n));
      }
      const perUnit: number[] = [];
      const run = deps.unitOfWork.run.bind(deps.unitOfWork);
      const upsert = documents.upsert.bind(documents);
      jest.spyOn(deps.unitOfWork, 'run').mockImplementation((...args) => {
        perUnit.push(0);
        return run(...args);
      });
      jest.spyOn(documents, 'upsert').mockImplementation((...args) => {
        perUnit[perUnit.length - 1]! += 1;
        return upsert(...args);
      });

      const result = await new RebuildOfferIndex(gate, deps).execute(system, {});

      expect(result).toMatchObject({ ok: true, value: { upserted: total } });
      expect(documents.rows.size).toBe(total);
      expect(Math.max(...perUnit)).toBe(WRITE_BATCH);
      expect(perUnit.reduce((sum, count) => sum + count, 0)).toBe(total);
    });

    it.each([
      [0, 1],
      [40, 1],
      [41, 2],
      [80, 2],
    ])('writes %i Offers of as many stores in %i document units', async (total, documentUnits) => {
      const offers = Array.from({ length: total }, (_, n) => offer(n + 1));
      offers.forEach((id, n) => {
        const sellerId = offer(5000 + n) as unknown as Id<'Seller'>;
        feed.facts_.set(id, sellable({ sellerId }));
        storeNames.set(sellerId, { slug: `store-${n}`, name: `Store ${n}` });
      });
      const units = jest.spyOn(deps.unitOfWork, 'run');
      const stores = jest.spyOn(storeRows, 'upsertMany');

      const result = await new SyncOfferDocuments(gate, deps).execute(system, {
        offerIds: [...offers, offer(9999)],
      });

      expect(result).toEqual({ ok: true, value: { upserted: total, deleted: 0 } });
      expect(storeRows.rows.size).toBe(total);
      expect(Math.max(...stores.mock.calls.map(([, rows]) => rows.length))).toBeLessThanOrEqual(
        WRITE_BATCH,
      );
      // Each full unit of documents and of store rows, then the last one that takes the rest.
      expect(units).toHaveBeenCalledTimes(2 * documentUnits - 1);
    });

    it('converges on the next run when a unit in the middle fails', async () => {
      for (let n = 1; n <= 100; n += 1) {
        feed.facts_.set(offer(n), sellable());
        feed.published.push(offer(n));
      }
      await documents.upsert(market, documentOf(offer(9999)), T_OLD);
      const run = deps.unitOfWork.run.bind(deps.unitOfWork);
      const units = jest
        .spyOn(deps.unitOfWork, 'run')
        .mockImplementationOnce((...args) => run(...args))
        .mockRejectedValueOnce(new Error('P2028'));

      await expect(new RebuildOfferIndex(gate, deps).execute(system, {})).rejects.toThrow('P2028');
      // The first unit is written; nothing stale was deleted.
      expect(documents.rows.size).toBe(WRITE_BATCH + 1);
      units.mockRestore();

      const again = await new RebuildOfferIndex(gate, deps).execute(system, {});
      expect(again).toMatchObject({ ok: true, value: { upserted: 100, stale: 1 } });
      expect(documents.rows.size).toBe(100);
    });

    it("leaves a suspended seller's Offers out, so a rebuild does not bring them back", async () => {
      feed.facts_.set(offer(1), sellable());
      feed.facts_.set(offer(2), sellable({ sellerId: SUSPENDED }));
      feed.published = [offer(1), offer(2)];
      sellers.suspended.add(SUSPENDED);

      const result = await new RebuildOfferIndex(gate, deps).execute(system, {});

      expect(result).toEqual({
        ok: true,
        value: { offers: 2, upserted: 1, deleted: 0, stale: 0 },
      });
      expect([...documents.rows.values()].map((row) => row.document.offerId)).toEqual([offer(1)]);
    });

    it('deletes nothing when catalog fails midway', async () => {
      feed.facts_.set(offer(1), sellable());
      feed.published = [offer(1)];
      await documents.upsert(market, documentOf(offer(9999)), T_OLD);
      feed.failing = true;

      await expect(new RebuildOfferIndex(gate, deps).execute(system, {})).rejects.toThrow();
      expect(documents.rows.size).toBe(1);
    });

    it('is for the system only', async () => {
      const result = await new RebuildOfferIndex(gate, deps).execute(anonymous, {});
      expect(result).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    });
  });

  describe('store rows (search 1a)', () => {
    const run = (offers = [offer(1)]) =>
      new SyncOfferDocuments(gate, deps).execute(system, { offerIds: offers });

    it('writes a row for the public store of an indexed Offer', async () => {
      storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });
      feed.facts_.set(offer(1), sellable());

      await run();

      expect([...storeRows.rows.values()]).toEqual([
        { sellerId: SELLER, slug: 'alis-butcher', name: "Ali's Butcher", textSearchConfig: config },
      ]);
    });

    it('reads sellers again and writes again when a concurrent sync took the address', async () => {
      storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });
      feed.facts_.set(offer(1), sellable());
      storeRows.conflicts = 1;
      // The address moved on while the first write waited: the second read sees the new one.
      storeRows.onConflict = () =>
        storeNames.set(SELLER, { slug: 'alis-new-butcher', name: "Ali's Butcher" });

      const result = await run();

      expect(result.ok).toBe(true);
      expect(storeRows.writes).toBe(2);
      expect([...storeRows.rows.values()]).toEqual([
        {
          sellerId: SELLER,
          slug: 'alis-new-butcher',
          name: "Ali's Butcher",
          textSearchConfig: config,
        },
      ]);
    });

    it('gives up after three conflicting attempts and throws, so the delivery is retried', async () => {
      storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });
      feed.facts_.set(offer(1), sellable());
      storeRows.conflicts = 3;

      await expect(run()).rejects.toBeInstanceOf(StoreRowConflictError);
      expect(storeRows.writes).toBe(3);
      expect(storeRows.rows.size).toBe(0);
    });

    it('removes the row of a seller that has no public store any more', async () => {
      storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });
      feed.facts_.set(offer(1), sellable());
      await run();
      storeNames.clear();

      await run();

      expect(storeRows.rows.size).toBe(0);
    });
  });

  describe('SearchStores', () => {
    const search = (input: Parameters<SearchStores['execute']>[1]) =>
      new SearchStores(gate, deps).execute(anonymous, input);
    const stored = (seller: Id<'Seller'>, slug: string, name: string): StoreHit => ({
      sellerId: seller,
      slug,
      name,
      rank: 1,
    });

    it("asks the index with the Market's configuration and answers address, name and count", async () => {
      storeSearch.hits = [stored(SELLER, 'alis-butcher', "Ali's Butcher")];
      storeSearch.counts = new Map([[SELLER, 7]]);
      storeNames.set(SELLER, { slug: 'alis-butcher', name: "Ali's Butcher" });

      const result = await search({ q: '  butcher ', pageSize: 10 });

      expect(result).toEqual({
        ok: true,
        value: {
          items: [{ slug: 'alis-butcher', name: "Ali's Butcher", productCount: 7 }],
          page: 1,
          pageSize: 10,
          hasMore: false,
        },
      });
      expect(storeSearch.requests).toEqual([
        { textSearchConfig: config, text: 'butcher', limit: 11, offset: 0 },
      ]);
    });

    it("uses sellers' live name and address, and drops a store that is not public now", async () => {
      storeSearch.hits = [
        stored(SELLER, 'old-address', 'Old name'),
        stored(OTHER_SELLER, 'gone', 'Gone'),
      ];
      storeSearch.counts = new Map([
        [SELLER, 2],
        [OTHER_SELLER, 3],
      ]);
      storeNames.set(SELLER, { slug: 'new-address', name: 'New name' });

      const result = await search({ q: 'name' });

      expect(result.ok && result.value.items).toEqual([
        { slug: 'new-address', name: 'New name', productCount: 2 },
      ]);
    });

    it('says hasMore only when the next store is visible', async () => {
      storeSearch.hits = [
        stored(SELLER, 'one-store', 'One'),
        stored(OTHER_SELLER, 'two-store', 'Two'),
      ];
      storeSearch.counts = new Map([
        [SELLER, 1],
        [OTHER_SELLER, 1],
      ]);
      storeNames.set(SELLER, { slug: 'one-store', name: 'One' });

      const hidden = await search({ q: 'store', pageSize: 1 });
      expect(hidden.ok && hidden.value.hasMore).toBe(false);

      storeNames.set(OTHER_SELLER, { slug: 'two-store', name: 'Two' });
      const shown = await search({ q: 'store', pageSize: 1 });
      expect(shown.ok && shown.value.hasMore).toBe(true);
    });

    it('needs a text and refuses a long OR chain', async () => {
      expect(await search({})).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'q', code: 'required' }] },
      });
      const long = Array.from({ length: 9 }, (_, n) => `t${n}`).join(' or ');
      expect(await search({ q: long })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'q', code: 'too-many-terms' }] },
      });
    });

    it('is search.unavailable, never an unchecked list, when sellers cannot answer', async () => {
      storeSearch.hits = [stored(SELLER, 'one-store', 'One')];
      deps = { ...deps, storeDirectory: { publicStores: () => Promise.resolve(null) } };

      expect(await search({ q: 'one' })).toEqual({
        ok: false,
        error: { code: 'search.unavailable' },
      });
    });
  });

  describe('SearchProducts', () => {
    const search = (input: Parameters<SearchProducts['execute']>[1]) =>
      new SearchProducts(gate, deps).execute(anonymous, input);

    describe('zero-result searches (dashboards v2, phase 2)', () => {
      it('notes, on the server, the folded text of a storefront text search that found nothing', async () => {
        reader.hits = [];
        const result = await search({ q: '  Sangak   BREAD ', noteZeroResult: true });
        expect(result.ok && result.value.items).toEqual([]);
        expect(zeroResults.rows).toEqual([
          {
            marketId: code,
            key: 'sangak bread',
            bucketStart: Temporal.Instant.from('2026-10-15T10:00:00Z'),
          },
        ]);
        // The same text in the same quarter hour is one row.
        await search({ q: 'sangak bread', noteZeroResult: true });
        expect(zeroResults.rows).toHaveLength(1);
      });

      it('counts a page whose every hit is hidden as nothing found', async () => {
        reader.hits = [hit(1)];
        visibility.hidden.add(offer(1));
        await search({ q: 'barberry', noteZeroResult: true });
        expect(zeroResults.rows.map((row) => row.key)).toEqual(['barberry']);
      });

      it('notes nothing for a caller other than the storefront route, nor when something was found', async () => {
        reader.hits = [];
        await search({ q: 'barberry' });
        reader.hits = [hit(1)];
        await search({ q: 'barberry', noteZeroResult: true });
        expect(zeroResults.rows).toEqual([]);
      });

      it('notes nothing for a later page, a browse, a filtered list or text that may name a person', async () => {
        reader.hits = [];
        await search({ q: 'barberry', page: 2, noteZeroResult: true });
        await search({ category: CATEGORY, noteZeroResult: true });
        await search({ q: 'barberry', category: CATEGORY, noteZeroResult: true });
        await search({ q: 'barberry', price: '100..', noteZeroResult: true });
        await search({ q: 'jane@example.com', noteZeroResult: true });
        await search({ q: 'call 0412 345 678', noteZeroResult: true });
        expect(zeroResults.rows).toEqual([]);
      });

      it('skips the store for a text it already noted in the same quarter hour (per process)', async () => {
        reader.hits = [];
        const searchProducts = new SearchProducts(gate, deps);
        await searchProducts.execute(anonymous, { q: 'Barberry', noteZeroResult: true });
        await searchProducts.execute(anonymous, { q: 'barberry ', noteZeroResult: true });
        expect(zeroResults.noteCalls).toBe(1);
        expect(zeroResults.rows).toHaveLength(1);
      });

      it('tries again after a failed note', async () => {
        reader.hits = [];
        zeroResults.failing = true;
        const searchProducts = new SearchProducts(gate, deps);
        await searchProducts.execute(anonymous, { q: 'barberry', noteZeroResult: true });
        zeroResults.failing = false;
        await searchProducts.execute(anonymous, { q: 'barberry', noteZeroResult: true });
        expect(zeroResults.noteCalls).toBe(2);
        expect(zeroResults.rows).toHaveLength(1);
      });

      it('answers the shopper even when the note fails', async () => {
        reader.hits = [];
        zeroResults.failing = true;
        const result = await search({ q: 'barberry', noteZeroResult: true });
        expect(result.ok && result.value.items).toEqual([]);
      });
    });

    describe('counts of the scope (search 1a)', () => {
      const parent = '00000000-0000-7000-8000-0000000000c1' as Id<'Category'>;
      const child = '00000000-0000-7000-8000-0000000000c2' as Id<'Category'>;
      const rows = (): ScopeRow[] => [
        { productId: PRODUCT, sellerId: SELLER, categoryIds: [child] },
        { productId: PRODUCT, sellerId: OTHER_SELLER, categoryIds: [child] },
      ];

      it('counts products once, the stores and the categories right below the asked one', async () => {
        treeOf.nodes = [
          { id: parent, parentId: null, name: 'Meat' },
          { id: child, parentId: parent, name: 'Beef' },
        ];
        scopeRowsOf.rows = rows();
        reader.hits = [hit(1)];

        const result = await search({ q: 'beef' });

        expect(result.ok && result.value.counts).toEqual({
          total: 1,
          totalIsCapped: false,
          categories: [{ categoryId: parent, name: 'Meat', count: 1 }],
          storeCount: 2,
        });
      });

      it('leaves the counts out, not the list, when the tree cannot be read', async () => {
        treeOf.nodes = null;
        scopeRowsOf.rows = rows();
        reader.hits = [hit(1)];

        const result = await search({ q: 'beef' });

        expect(result.ok && result.value.items).toHaveLength(1);
        expect(result.ok && result.value.counts).toBeNull();
      });
    });

    it('adds the card facts to each result: store name and live seals; no count without a cart unit', async () => {
      reader.hits = [hit(1)];
      cards.sellerNames.set(SELLER, { storeName: 'Kedron Farms' });
      cards.offerBadges.set(offer(1), [
        {
          typeCode: 'kosher',
          typeName: 'Kosher',
          artworkKey: 'kosher',
          basis: 'SELLER',
          sellerClaim: false,
          issuerName: null,
          validUntilLocalDate: null,
          verifiedWithIssuer: false,
        },
      ]);

      const result = await search({ q: 'sausages' });

      expect(result.ok && result.value.items).toEqual([
        expect.objectContaining({
          sellerName: 'Kedron Farms',
          badges: [{ typeCode: 'kosher', typeName: 'Kosher', artworkKey: 'kosher' }],
          onlyLeft: null,
        }),
      ]);
      expect(cards.stockCalls).toEqual([]);
    });

    it("asks the index with the Market's configuration and returns ids, text and categories", async () => {
      reader.hits = [hit(1), hit(2)];

      const result = await search({ q: '  sausages   beef ', pageSize: 10 });

      expect(result).toEqual({
        ok: true,
        value: {
          items: [
            {
              offerId: offer(1),
              productId: PRODUCT,
              sellerId: SELLER,
              name: 'Product 1',
              shortText: null,
              categoryIds: [CATEGORY],
              primaryImage: null,
              images: [],
              variantId: null,
              cartVariantId: null,
              price: null,
              sale: null,
              sellerName: null,
              badges: [],
              onlyLeft: null,
            },
            {
              offerId: offer(2),
              productId: PRODUCT,
              sellerId: SELLER,
              name: 'Product 2',
              shortText: null,
              categoryIds: [CATEGORY],
              primaryImage: null,
              images: [],
              variantId: null,
              cartVariantId: null,
              price: null,
              sale: null,
              sellerName: null,
              badges: [],
              onlyLeft: null,
            },
          ],
          page: 1,
          pageSize: 10,
          hasMore: false,
          filters: [],
          filtered: false,
          countsComplete: true,
          counts: { total: 0, totalIsCapped: false, categories: [], storeCount: 0 },
          exactMatch: null,
        },
      });
      expect(reader.requests).toEqual([
        {
          market: code,
          request: {
            textSearchConfig: config,
            text: 'sausages beef',
            categoryIds: null,
            limit: 11,
            offset: 0,
            ...(boostOf === null ? {} : { ratingBoost: boostOf }),
          },
        },
      ]);
    });

    describe('the rating boost and the Top rated sort', () => {
      it('asks for the Top rated order only while the Market has the boost on', async () => {
        reader.hits = [hit(1)];
        const result = await search({ q: 'sausages', sort: 'top-rated' });
        if (boostOf === null) {
          expect(result).toEqual({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path: 'sort', code: 'unavailable' }] },
          });
          expect(reader.requests).toEqual([]);
        } else {
          expect(result).toMatchObject({ ok: true });
          expect(reader.requests[0]?.request).toMatchObject({
            sort: 'top-rated',
            ratingBoost: boostOf,
          });
        }
      });

      it('leaves the default order alone: relevance names no sort, and never a boost while off', async () => {
        reader.hits = [hit(1)];
        await search({ q: 'sausages', sort: 'relevance' });
        const request = reader.requests[0]!.request;
        expect(request.sort).toBeUndefined();
        expect(request.ratingBoost).toEqual(boostOf ?? undefined);
      });

      it('takes Top rated for a category browse too', async () => {
        reader.hits = [hit(1)];
        const result = await search({ category: CATEGORY, sort: 'top-rated' });
        if (boostOf === null) expect(result).toMatchObject({ ok: false });
        else {
          expect(result).toMatchObject({ ok: true });
          expect(reader.requests[0]?.request).toMatchObject({ text: null, sort: 'top-rated' });
        }
      });

      it.each([
        [{ q: 'sausages', sort: 'popular' }, 'value'],
        [{ sort: 'top-rated', store: 'halal-shop' }, 'with-store'],
        [{ sort: 'top-rated', brand: 'acme' }, 'with-brand'],
      ])('refuses %j before any read', async (input, code_) => {
        const result = await search(input);
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'sort', code: code_ }] },
        });
        expect(reader.requests).toEqual([]);
      });
    });

    it('browses a category without text, and pages by offset', async () => {
      reader.hits = [hit(1)];

      await search({ category: CATEGORY, page: 3, pageSize: 20 });

      expect(reader.requests[0]?.request).toMatchObject({
        text: null,
        categoryIds: [CATEGORY],
        limit: 21,
        offset: 40,
      });
    });

    it('covers the subcategories of the asked category, with or without text', async () => {
      categories.children.set(CATEGORY, [SUBCATEGORY]);
      reader.hits = [hit(1)];

      await search({ category: CATEGORY });
      await search({ q: 'sausages', category: CATEGORY });

      expect(categories.asked).toEqual([CATEGORY, CATEGORY]);
      expect(reader.requests.map(({ request }) => request.categoryIds)).toEqual([
        [CATEGORY, SUBCATEGORY],
        [CATEGORY, SUBCATEGORY],
      ]);
    });

    it('is unavailable when the category tree cannot be read, and never reads the index', async () => {
      categories.failing = true;
      reader.hits = [hit(1)];

      const result = await search({ category: CATEGORY });

      expect(result).toEqual({ ok: false, error: { code: 'search.unavailable' } });
      expect(reader.requests).toEqual([]);
    });

    it('lists only the category itself with direct (Other {name}), without reading the tree', async () => {
      categories.children.set(CATEGORY, [SUBCATEGORY]);
      reader.hits = [hit(1)];

      await search({ category: CATEGORY, direct: 'true' });

      expect(categories.asked).toEqual([]);
      expect(reader.requests.map(({ request }) => request.categoryIds)).toEqual([[CATEGORY]]);
    });

    it('refuses direct without a category or with another value, before any read', async () => {
      const without = await search({ q: 'sausages', direct: 'true' });
      const other = await search({ category: CATEGORY, direct: '1' });

      expect(without).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'direct', code: 'without-category' }],
        },
      });
      expect(other).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'direct', code: 'value' }] },
      });
      expect(categories.asked).toEqual([]);
      expect(reader.requests).toEqual([]);
    });

    it('does not read the category tree for a text query without a category', async () => {
      await search({ q: 'sausages' });

      expect(categories.asked).toEqual([]);
    });

    it('says hasMore when the index holds one more than the page, and drops the extra hit', async () => {
      reader.hits = [hit(1), hit(2), hit(3)];

      const result = await search({ q: 'product', pageSize: 2 });

      expect(result).toMatchObject({ ok: true, value: { hasMore: true } });
      expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual([
        offer(1),
        offer(2),
      ]);
    });

    it('drops a hit that is no longer sellable or whose seller may not sell', async () => {
      reader.hits = [hit(1), hit(2), hit(3)];
      visibility.hidden = new Set([offer(2)]);

      const result = await search({ q: 'product' });

      expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual([
        offer(1),
        offer(3),
      ]);
    });

    it('does not let hasMore reveal a hidden match: only a visible extra row sets it', async () => {
      reader.hits = [hit(1), hit(2), hit(3)];
      visibility.hidden = new Set([offer(3)]);
      const hiddenExtra = await search({ q: 'product', pageSize: 2 });
      visibility.hidden = new Set();
      const visibleExtra = await search({ q: 'product', pageSize: 2 });

      expect(hiddenExtra.ok && hiddenExtra.value.hasMore).toBe(false);
      expect(visibleExtra.ok && visibleExtra.value.hasMore).toBe(true);
    });

    describe('photos', () => {
      const PHOTO = id<'ProductImage'>(0x701);

      it('gives each item the first public photo of its product, with the name as alt text', async () => {
        reader.hits = [hit(1), hit(2)];
        images.images_.set(PRODUCT, [
          { imageId: PHOTO, width: 1600, height: 1200 },
          { imageId: id<'ProductImage'>(0x702), width: 800, height: 800 },
        ]);

        const result = await search({ q: 'product' });

        expect(result.ok && result.value.items.map((item) => item.primaryImage)).toEqual([
          { imageId: PHOTO, width: 1600, height: 1200, alt: 'Product 1' },
          { imageId: PHOTO, width: 1600, height: 1200, alt: 'Product 2' },
        ]);
        expect(images.asked).toEqual([[PRODUCT]]);
      });

      it('lists every public photo of the product in `images`, main one first, alt = the name', async () => {
        reader.hits = [hit(1)];
        const second = id<'ProductImage'>(0x702);
        images.images_.set(PRODUCT, [
          { imageId: PHOTO, width: 1600, height: 1200 },
          { imageId: second, width: 800, height: 800 },
        ]);

        const result = await search({ q: 'product' });

        const item = result.ok ? result.value.items[0] : undefined;
        expect(item?.images).toEqual([
          { imageId: PHOTO, width: 1600, height: 1200, alt: 'Product 1' },
          { imageId: second, width: 800, height: 800, alt: 'Product 1' },
        ]);
        expect(item?.primaryImage).toEqual(item?.images[0]);
      });

      it('lists at most 8 photos', async () => {
        reader.hits = [hit(1)];
        images.images_.set(
          PRODUCT,
          Array.from({ length: 10 }, (_, n) => ({
            imageId: id<'ProductImage'>(0x710 + n),
            width: 100,
            height: 100,
          })),
        );

        const result = await search({ q: 'product' });

        expect(result.ok && result.value.items[0]?.images).toHaveLength(8);
      });

      it('asks for the photos of the shown items only, never of a hidden or extra hit', async () => {
        reader.hits = [hit(1), hit(2), hit(3)];
        visibility.hidden = new Set([offer(2)]);

        await search({ q: 'product', pageSize: 2 });

        expect(images.asked).toEqual([[PRODUCT]]);
        reader.hits = [];
        images.asked.length = 0;
        await search({ q: 'product' });
        expect(images.asked).toEqual([]);
      });

      it('answers with no photo, not an error, when the photo source cannot answer', async () => {
        reader.hits = [hit(1)];
        images.failing = true;

        const result = await search({ q: 'product' });

        expect(result.ok && result.value.items.map((item) => item.primaryImage)).toEqual([null]);
        expect(result.ok && result.value.items[0]?.images).toEqual([]);
      });
    });

    describe('a store', () => {
      const OTHER = id<'Seller'>(0x52);
      const storeHit = (n: number, sellerId: Id<'Seller'> = SELLER): OfferHit => ({
        ...hit(n),
        sellerId,
      });

      it("lists the store's Offers by name through its seller, never through the text index", async () => {
        stores.stores.set('halal-shop', SELLER);
        shelves.hits = [storeHit(1), storeHit(2, OTHER), storeHit(3)];

        const result = await search({ store: 'halal-shop', page: 1, pageSize: 10 });

        expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual([
          offer(1),
          offer(3),
        ]);
        expect(shelves.browsed).toEqual([
          { market: code, sellerId: SELLER, categoryIds: null, limit: 11, offset: 0 },
        ]);
        expect(stores.asked).toEqual(['halal-shop']);
        expect(reader.requests).toEqual([]);
      });

      it('combines with a category and its subcategories', async () => {
        categories.children.set(CATEGORY, [SUBCATEGORY]);
        stores.stores.set('halal-shop', SELLER);
        shelves.hits = [storeHit(1)];

        await search({ store: 'halal-shop', category: CATEGORY });

        expect(shelves.browsed[0]).toMatchObject({
          sellerId: SELLER,
          categoryIds: [CATEGORY, SUBCATEGORY],
        });
      });

      it('still drops an Offer that catalog or sellers no longer show', async () => {
        stores.stores.set('halal-shop', SELLER);
        shelves.hits = [storeHit(1), storeHit(2)];
        visibility.hidden = new Set([offer(1)]);

        const result = await search({ store: 'halal-shop' });

        expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual([offer(2)]);
      });

      it('answers an empty page, not an error, for an address that sellers resolves to no store', async () => {
        shelves.hits = [storeHit(1)];

        const result = await search({ store: 'no-such-shop', page: 3, pageSize: 5 });

        expect(result).toEqual({
          ok: true,
          value: {
            items: [],
            page: 3,
            pageSize: 5,
            hasMore: false,
            filters: [],
            filtered: false,
            countsComplete: true,
            counts: null,
            exactMatch: null,
          },
        });
        expect(shelves.browsed).toEqual([]);
        expect(reader.requests).toEqual([]);
        expect(images.asked).toEqual([]);
      });

      it.each([
        // [hits for the store, page, pageSize, ids shown, hasMore]
        [3, 1, 3, [1, 2, 3], false],
        [4, 1, 3, [1, 2, 3], true],
        [6, 2, 3, [4, 5, 6], false],
        [7, 2, 3, [4, 5, 6], true],
        [3, 2, 3, [], false],
        [3, 5, 3, [], false],
      ])(
        'with %i products, page %i of %i shows %j and hasMore %s',
        async (total, page, pageSize, shown, more) => {
          stores.stores.set('halal-shop', SELLER);
          shelves.hits = Array.from({ length: total }, (_, i) => storeHit(i + 1));

          const result = await search({ store: 'halal-shop', page, pageSize });

          expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual(
            shown.map((n) => offer(n)),
          );
          expect(result.ok && result.value.hasMore).toBe(more);
        },
      );

      it('fails closed when sellers cannot say who holds the address', async () => {
        shelves.hits = [storeHit(1)];
        stores.failing = true;

        expect(await search({ store: 'halal-shop' })).toEqual({
          ok: false,
          error: { code: 'search.unavailable' },
        });
        expect(shelves.browsed).toEqual([]);
      });
    });

    describe('a brand', () => {
      const BRAND_PRODUCT = id<'Product'>(0x92);
      const brandHit = (n: number, productId: Id<'Product'> = BRAND_PRODUCT): OfferHit => ({
        ...hit(n),
        productId,
      });

      it("lists the Offers of the brand's live products through catalog's ids, never the text index", async () => {
        brands.brands.set('saffron-co', { productIds: [BRAND_PRODUCT], truncated: false });
        shelves.hits = [brandHit(1), brandHit(2, PRODUCT), brandHit(3)];

        const result = await search({ brand: 'saffron-co', page: 1, pageSize: 10 });

        expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual([
          offer(1),
          offer(3),
        ]);
        expect(shelves.browsedProducts).toEqual([
          {
            market: code,
            productIds: [BRAND_PRODUCT],
            categoryIds: null,
            limit: 11,
            offset: 0,
          },
        ]);
        expect(brands.asked).toEqual(['saffron-co']);
        expect(reader.requests).toEqual([]);
        expect(shelves.browsed).toEqual([]);
      });

      it('combines with a category and its subcategories', async () => {
        categories.children.set(CATEGORY, [SUBCATEGORY]);
        brands.brands.set('saffron-co', { productIds: [BRAND_PRODUCT], truncated: false });
        shelves.hits = [brandHit(1)];

        await search({ brand: 'saffron-co', category: CATEGORY });

        expect(shelves.browsedProducts[0]).toMatchObject({ categoryIds: [CATEGORY, SUBCATEGORY] });
      });

      it('still drops an Offer that catalog or sellers no longer show', async () => {
        brands.brands.set('saffron-co', { productIds: [BRAND_PRODUCT], truncated: false });
        shelves.hits = [brandHit(1), brandHit(2)];
        visibility.hidden = new Set([offer(1)]);

        const result = await search({ brand: 'saffron-co' });

        expect(result.ok && result.value.items.map((item) => item.offerId)).toEqual([offer(2)]);
      });

      it('pages by offset and says hasMore from the extra row', async () => {
        brands.brands.set('saffron-co', { productIds: [BRAND_PRODUCT], truncated: false });
        shelves.hits = Array.from({ length: 4 }, (_, i) => brandHit(i + 1));

        const first = await search({ brand: 'saffron-co', page: 1, pageSize: 3 });
        const second = await search({ brand: 'saffron-co', page: 2, pageSize: 3 });

        expect(first.ok && first.value.hasMore).toBe(true);
        expect(second.ok && second.value.items.map((item) => item.offerId)).toEqual([offer(4)]);
        expect(second.ok && second.value.hasMore).toBe(false);
      });

      it('answers an empty page, not an error, for a brand with no live product or no such brand', async () => {
        shelves.hits = [brandHit(1)];

        const result = await search({ brand: 'no-such-brand', page: 2, pageSize: 5 });

        expect(result).toEqual({
          ok: true,
          value: {
            items: [],
            page: 2,
            pageSize: 5,
            hasMore: false,
            filters: [],
            filtered: false,
            countsComplete: true,
            counts: null,
            exactMatch: null,
          },
        });
        expect(shelves.browsedProducts).toEqual([]);
        expect(reader.requests).toEqual([]);
        expect(images.asked).toEqual([]);
      });

      it('fails closed when catalog cannot name the products of the brand', async () => {
        shelves.hits = [brandHit(1)];
        brands.failing = true;

        expect(await search({ brand: 'saffron-co' })).toEqual({
          ok: false,
          error: { code: 'search.unavailable' },
        });
        expect(shelves.browsedProducts).toEqual([]);
      });

      it.each([
        ['text', { q: 'saffron' }, 'with-text'],
        ['a store', { store: 'halal-shop' }, 'with-store'],
      ])('is refused together with %s', async (_name, other, code2) => {
        expect(await search({ brand: 'saffron-co', ...other })).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'brand', code: code2 }],
          },
        });
        expect(brands.asked).toEqual([]);
      });

      it.each(['Saffron', 'a_b', '-x', 'x-', 'a--b', 'x'.repeat(81)])(
        'refuses a malformed address %j before any read',
        async (brand) => {
          expect(await search({ brand })).toEqual({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path: 'brand', code: 'format' }] },
          });
          expect(brands.asked).toEqual([]);
        },
      );
    });

    it('fails closed when the visibility check cannot be made', async () => {
      reader.hits = [hit(1)];
      visibility.failing = true;

      expect(await search({ q: 'product' })).toEqual({
        ok: false,
        error: { code: 'search.unavailable' },
      });
    });

    it.each([
      [{}, 'q'],
      [{ q: 'a' }, 'q'],
      [{ q: 'x'.repeat(101) }, 'q'],
      [{ q: 'ok', category: 'not-an-id' }, 'category'],
      [{ q: 'ok', page: 0 }, 'page'],
      [{ q: 'ok', page: 101 }, 'page'],
      [{ q: 'ok', pageSize: 49 }, 'pageSize'],
      [{ q: 'ok', pageSize: 1.5 }, 'pageSize'],
      [{ q: 'ok\u0000x' }, 'q'],
      [{ store: 'ab' }, 'store'],
      [{ store: 'Shop-One' }, 'store'],
      [{ store: 'shop--one' }, 'store'],
      [{ store: 'shop-' }, 'store'],
      [{ store: 'x'.repeat(51) }, 'store'],
      [{ q: 'sausages', store: 'halal-shop' }, 'store'],
    ])('refuses %j before any read', async (input, path) => {
      const result = await search(input);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path }] },
      });
      expect(reader.requests).toEqual([]);
    });
  });

  describe('variants (V8)', () => {
    const V1 = id<'Variant'>(0xa1);
    const V2 = id<'Variant'>(0xa2);
    const V3 = id<'Variant'>(0xa3);
    const money = (amount: bigint) => ({ amount, currency });
    const search = (input: Parameters<SearchProducts['execute']>[1]) =>
      new SearchProducts(gate, deps).execute(anonymous, input);
    const riceFacts = () =>
      sellable({
        variants: [
          { variantId: V1, position: 0, label: '1 kg', gtin: null, facets: ['weight=1kg'] },
          {
            variantId: V2,
            position: 1,
            label: '5 kg',
            gtin: '09300633603366',
            facets: ['weight=5kg'],
          },
          { variantId: V3, position: 2, label: '10 kg', gtin: null, facets: ['weight=10kg'] },
        ],
      });
    const indexRice = async () => {
      feed.facts_.set(offer(1), riceFacts());
      sellUnits.states_.set(`${offer(1)}/${V1}`, { inStock: true, price: money(500n) });
      sellUnits.states_.set(`${offer(1)}/${V2}`, { inStock: false, price: money(2000n) });
      sellUnits.states_.set(`${offer(1)}/${V3}`, { inStock: true, price: money(3500n) });
      const result = await new SyncOfferDocuments(gate, deps).execute(system, {
        offerIds: [offer(1)],
      });
      expect(result.ok).toBe(true);
    };

    it('indexes each published variant with its stock state and buyer price', async () => {
      await indexRice();

      expect(sellUnits.asked).toEqual([
        [
          { offerId: offer(1), variantId: V1 },
          { offerId: offer(1), variantId: V2 },
          { offerId: offer(1), variantId: V3 },
        ],
      ]);
      const stored = [...documents.rows.values()][0]!.document;
      expect(stored.variants).toEqual([
        {
          variantId: V1,
          position: 0,
          facetCodes: ['weight=1kg'],
          gtin: null,
          inStock: true,
          price: money(500n),
        },
        {
          variantId: V2,
          position: 1,
          facetCodes: ['weight=5kg'],
          gtin: '09300633603366',
          inStock: false,
          price: money(2000n),
        },
        {
          variantId: V3,
          position: 2,
          facetCodes: ['weight=10kg'],
          gtin: null,
          inStock: true,
          price: money(3500n),
        },
      ]);
    });

    it('shows the sale of the matching units, and keeps the price filter on the price', async () => {
      await indexRice();
      sales.set({ offerId: offer(1), variantId: V3 }, money(300n));
      reader.hits = [hit(1)];
      const all = await search({ category: CATEGORY });
      expect(all.ok && all.value.items[0]).toMatchObject({
        price: { from: money(500n), varies: true },
        sale: { from: money(300n), varies: true, was: null, endsAt: null },
      });
      expect(sales.asked).toMatchObject([
        { actor: 'anonymous', units: [{ variantId: V1 }, { variantId: V3 }] },
      ]);
      expect(JSON.stringify(Object.keys((all.ok && all.value.items[0]) || {}))).not.toContain(
        'pricedUnits',
      );
    });

    it('a unit stock or price did not answer is out of stock and unpriced', async () => {
      feed.facts_.set(offer(1), riceFacts());
      await new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(1)] });

      const stored = [...documents.rows.values()][0]!.document;
      expect(stored.variants.map((v) => [v.inStock, v.price])).toEqual([
        [false, null],
        [false, null],
        [false, null],
      ]);
    });

    it('asks nothing of a document it will not write, and throws when stock or price fails', async () => {
      feed.facts_.set(offer(1), riceFacts());
      feed.facts_.set(offer(2), sellable({ sellable: false, variants: riceFacts().variants }));
      sellUnits.failing = true;

      await expect(
        new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(1), offer(2)] }),
      ).rejects.toThrow('stock or price unavailable');
      expect(sellUnits.asked).toEqual([
        [
          { offerId: offer(1), variantId: V1 },
          { offerId: offer(1), variantId: V2 },
          { offerId: offer(1), variantId: V3 },
        ],
      ]);
      expect(documents.rows.size).toBe(0);
    });

    it('a plain list shows the lowest in-stock price and opens no variant', async () => {
      await indexRice();
      reader.hits = [{ ...hit(1), productId: PRODUCT }];

      const result = await search({ q: 'rice' });

      expect(result.ok && result.value.items.map((i) => [i.variantId, i.price])).toEqual([
        [null, { from: money(500n), varies: true }],
      ]);
    });

    it('a variant filter opens the matching in-stock variant at its price', async () => {
      await indexRice();
      const narrowed: unknown[] = [];
      deps = {
        ...deps,
        filterSource: {
          filters: () =>
            Promise.resolve([
              {
                code: 'weight',
                name: 'Weight',
                kind: 'choice' as const,
                options: [
                  { code: '1kg', label: '1 kg' },
                  { code: '5kg', label: '5 kg' },
                  { code: '10kg', label: '10 kg' },
                ],
                redirects: {},
              },
            ]),
        },
        index: indexOf(reader, {
          searchFiltered: (_market, request) => {
            narrowed.push(request);
            return Promise.resolve([hit(1)]);
          },
          facetRows: () => Promise.resolve([]),
          numberRows: () => Promise.resolve([]),
        }),
      };

      const result = await search({ category: CATEGORY, filter: 'weight:10kg', price: '1000..' });

      expect(narrowed).toEqual([
        expect.objectContaining({
          choiceGroups: [['weight=10kg']],
          price: { min: 1000n, max: null },
        }),
      ]);
      expect(result.ok && result.value.filtered).toBe(true);
      expect(result.ok && result.value.items.map((i) => [i.variantId, i.price])).toEqual([
        [V3, { from: money(3500n), varies: false }],
      ]);
    });

    it('an exact GTIN goes straight to its variant, even out of stock', async () => {
      await indexRice();

      const result = await search({ q: '9300633603366' });

      expect(result).toMatchObject({
        ok: true,
        value: {
          exactMatch: { productId: PRODUCT, variantId: V2 },
          items: [{ offerId: offer(1), variantId: V2, price: null }],
        },
      });
      expect(reader.requests).toEqual([]);
    });

    it('stores a unit price in another currency than the Market currency as no price', async () => {
      feed.facts_.set(offer(1), riceFacts());
      const other = currency === 'AUD' ? 'NZD' : 'AUD';
      sellUnits.states_.set(`${offer(1)}/${V1}`, { inStock: true, price: money(500n) });
      sellUnits.states_.set(`${offer(1)}/${V2}`, {
        inStock: true,
        price: { amount: 700n, currency: other },
      });
      await new SyncOfferDocuments(gate, deps).execute(system, { offerIds: [offer(1)] });

      const stored = [...documents.rows.values()][0]!.document;
      expect(stored.variants.map((v) => v.price)).toEqual([money(500n), null, null]);
    });

    it('an exact GTIN has items and the exact match on page 1 only', async () => {
      await indexRice();

      const second = await search({ q: '9300633603366', page: 2 });

      expect(second).toMatchObject({ ok: true, value: { items: [], exactMatch: null } });
    });

    it('a GTIN no visible document has is searched as text', async () => {
      await indexRice();
      visibility.hidden.add(offer(1));

      const unknown = await search({ q: '96385074' });
      const hidden = await search({ q: '9300633603366' });

      expect(unknown.ok && unknown.value.exactMatch).toBe(null);
      expect(hidden.ok && hidden.value.exactMatch).toBe(null);
      expect(reader.requests).toHaveLength(2);
    });
  });

  function documentOf(offerId: Id<'Offer'>): OfferDocument {
    return {
      offerId,
      productId: id<'Product'>(0x92),
      sellerId: SELLER,
      locale,
      name: 'Old document',
      shortText: null,
      categoryIds: [],
      textSearchConfig: config,
      searchText: null,
      facetCodes: [],
      numbers: {},
      variants: [],
      cultureCodes: [],
    };
  }
});
