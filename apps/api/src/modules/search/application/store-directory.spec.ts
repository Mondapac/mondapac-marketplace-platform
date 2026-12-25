import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Money } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  minimumBucketsOf,
  type DirectoryDeliveryMethod,
  type DirectoryOpenTime,
  type DirectoryRating,
  type DirectoryStore,
} from '../domain/store-directory';
import type {
  DirectorySourceStore,
  DirectoryStoreOffer,
  StoreDirectorySources,
} from './ports/store-directory-sources';
import type { StoreDocumentRepository } from './ports/store-document.repository';
import {
  STORE_DIRECTORY_DEGRADED_TTL_MS,
  STORE_DIRECTORY_TTL_MS,
  StoreDirectoryReader,
} from './store-directory-reader';
import type { FollowedStores } from './ports/followed-stores';
import type { SearchPolicy } from './ports/search-policy';
import { ListMyStoreDirectory } from './use-cases/my-store-directory.use-case';
import { ListStoreDirectory } from './use-cases/store-directory.use-case';

// The buyer site's store directory (storefront sellers page filters, phases 1 and 3) in memory, on both
// Market fixtures (AU in AUD, the synthetic ZZ in JPY).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-22T10:00:00Z');
const DAY = 86_400_000;

const idOf = <K extends string>(prefix: string, n: number): Id<K> => {
  const parsed = parseId<K>(`${prefix}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const sellerId = (n: number) => idOf<'Seller'>('01990000', n);
const activityId = (n: number) => idOf<'BusinessActivity'>('01990001', n);

const offerId = (n: number) => idOf<'Offer'>('01990002', n);
const productId = (n: number) => idOf<'Product'>('01990003', n);

const GROCERY = activityId(1);
const BUTCHER = activityId(2);
const ARCHIVED = activityId(3);

class FakeSources implements StoreDirectorySources {
  stores_: DirectorySourceStore[] | null = [];
  activityNamesAnswer: 'ok' | 'fail' = 'ok';
  certs: Map<Id<'Seller'>, { code: string; name: string }[]> | null = new Map();
  deliveryMap: Map<Id<'Seller'>, DirectoryDeliveryMethod[]> | null = new Map();
  ratingMap: Map<Id<'Seller'>, DirectoryRating> | 'off' | null = new Map();
  popularityMap: Map<Id<'Seller'>, number> | null = new Map();
  freeMap: Map<Id<'Seller'>, Money> | 'off' | null = new Map();
  specials: Set<Id<'Offer'>> | null = new Set();
  discounts: DirectoryStoreOffer[] | null = [];
  open: Map<Id<'Seller'>, DirectoryOpenTime[]> | 'off' | null = 'off';
  storeCalls = 0;
  contexts: CallContext[] = [];

  stores(context: CallContext) {
    this.storeCalls += 1;
    this.contexts.push(context);
    return Promise.resolve(this.stores_);
  }
  activityNames(context: CallContext, ids: readonly Id<'BusinessActivity'>[]) {
    this.contexts.push(context);
    if (this.activityNamesAnswer === 'fail') return Promise.resolve(null);
    const all = new Map([
      [GROCERY, { code: 'grocery', name: 'Grocery' }],
      [BUTCHER, { code: 'butcher', name: 'Butcher' }],
    ]);
    return Promise.resolve(new Map(ids.flatMap((id) => (all.has(id) ? [[id, all.get(id)!]] : []))));
  }
  certifications(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.certs);
  }
  delivery(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.deliveryMap);
  }
  ratings(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.ratingMap);
  }
  popularity(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.popularityMap);
  }
  freeDelivery(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.freeMap);
  }
  offersOnSpecial(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.specials);
  }
  storeOffers(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.discounts);
  }
  openTimes(context: CallContext) {
    this.contexts.push(context);
    return Promise.resolve(this.open);
  }
}

class FakeStoreDocuments {
  counts = new Map<Id<'Seller'>, number>();
  offerCounts(_market: MarketContext, ids: readonly Id<'Seller'>[]) {
    return Promise.resolve(new Map(ids.map((id) => [id, this.counts.get(id) ?? 0])));
  }
  /** The indexed (sellable) Offers: who sells which product. */
  indexed: { offer: Id<'Offer'>; seller: Id<'Seller'>; product: Id<'Product'> }[] = [];
  sellersOfOffers(_market: MarketContext, ids: readonly Id<'Offer'>[]) {
    return Promise.resolve(
      new Set(this.indexed.filter((row) => ids.includes(row.offer)).map((row) => row.seller)),
    );
  }
  productsOfSellers(
    _market: MarketContext,
    sellers: readonly Id<'Seller'>[],
    products: readonly Id<'Product'>[],
  ) {
    const found = new Map<Id<'Seller'>, Set<Id<'Product'>>>();
    for (const row of this.indexed) {
      if (!sellers.includes(row.seller) || !products.includes(row.product)) continue;
      found.set(row.seller, (found.get(row.seller) ?? new Set()).add(row.product));
    }
    return Promise.resolve(found);
  }
}

class FakeStoreIndex {
  hits: Id<'Seller'>[] | 'fail' = [];
  texts: string[] = [];
  searchStores(_market: MarketContext, request: { readonly text: string }) {
    this.texts.push(request.text);
    if (this.hits === 'fail') return Promise.reject(new Error('index down'));
    return Promise.resolve(
      this.hits.map((id) => ({ sellerId: id, slug: 's', name: 'n', rank: 1 })),
    );
  }
}

class FakeFollows implements FollowedStores {
  follows: Map<string, Id<'Seller'>[]> | null = new Map();
  calls: { context: CallContext; accountId: string }[] = [];
  followedAmong(context: CallContext, accountId: string, sellerIds: readonly Id<'Seller'>[]) {
    this.calls.push({ context, accountId });
    if (this.follows === null) return Promise.resolve(null);
    const mine = this.follows.get(accountId) ?? [];
    return Promise.resolve(new Set(sellerIds.filter((id) => mine.includes(id))));
  }
}

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('store directory in market %s', (code, currency) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'directory-anon-abcdef');
  const signedIn = (population: 'customer' | 'seller', n: number) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: idOf<'Account'>('01990004', n),
        sessionId: idOf<'Session'>('01990005', n),
        sellerId: population === 'seller' ? sellerId(1) : null,
      }),
      `directory-${population}-${n}-abcdef`,
    );
  const money = (amount: number) => ({ amount: BigInt(amount), currency });

  let sources: FakeSources;
  let documents: FakeStoreDocuments;
  let clock: FixedClock;
  let useCase: ListStoreDirectory;
  let mine: ListMyStoreDirectory;
  let index: FakeStoreIndex;
  let follows: FakeFollows;

  const store = (n: number, over: Partial<DirectorySourceStore> = {}): DirectorySourceStore => ({
    sellerId: sellerId(n),
    slug: `store-${n}`,
    name: `Store ${n}`,
    serviceAreaCode: 'area-1',
    serviceAreaName: 'Area one',
    sellingSince: 2026,
    firstApprovedAt: NOW.subtract({ hours: 24 * 365 }),
    minimumOrder: null,
    logo: null,
    activityIds: [GROCERY],
    ...over,
  });

  beforeEach(() => {
    sources = new FakeSources();
    documents = new FakeStoreDocuments();
    clock = new FixedClock(NOW);
    index = new FakeStoreIndex();
    follows = new FakeFollows();
    const reader = new StoreDirectoryReader({
      unitOfWork: new FakeUnitOfWork(),
      clock,
      storeDocuments: documents as unknown as StoreDocumentRepository,
      directorySources: sources,
      index: index,
      policy: { settings: () => ({ textSearchConfig: 'simple' }) } as unknown as SearchPolicy,
    });
    useCase = new ListStoreDirectory(gate, reader);
    mine = new ListMyStoreDirectory(gate, reader, follows);
    sources.stores_ = [
      store(1, { name: 'Bravo', activityIds: [GROCERY, BUTCHER], minimumOrder: money(3000) }),
      store(2, {
        name: 'alpha',
        activityIds: [BUTCHER, ARCHIVED],
        firstApprovedAt: NOW.subtract({ hours: 24 * 10 }),
      }),
      store(3, { name: 'Charlie', minimumOrder: money(5000) }),
      store(4, { name: 'Delta', minimumOrder: undefined }),
    ];
    sources.certs = new Map([
      [sellerId(1), [{ code: 'halal', name: 'Halal' }]],
      [
        sellerId(3),
        [
          { code: 'halal', name: 'Halal' },
          { code: 'vegan', name: 'Vegan' },
        ],
      ],
    ]);
    sources.deliveryMap = new Map([
      [sellerId(1), ['pickup', 'same-day']],
      [sellerId(2), ['scheduled']],
      [sellerId(3), ['pickup']],
      [sellerId(4), []],
    ]);
    sources.ratingMap = new Map([
      [sellerId(1), { averageTimes100: 420, satisfiedPercent: 90, count: 12 }],
      [sellerId(3), { averageTimes100: 480, satisfiedPercent: 97, count: 40 }],
    ]);
    documents.counts = new Map([
      [sellerId(1), 120],
      [sellerId(3), 7],
    ]);
  });

  it('lists every store by name with the composed facts, under the caller context', async () => {
    const result = await useCase.execute(anonymous, { sort: 'name' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const page = result.value;
    expect(page.items.map((s) => s.slug)).toEqual(['store-2', 'store-1', 'store-3', 'store-4']);
    expect(page.total).toBe(4);
    expect(page.all).toBe(4);
    const bravo = page.items.find((s) => s.slug === 'store-1')!;
    expect(bravo.activities).toEqual([
      { code: 'grocery', name: 'Grocery' },
      { code: 'butcher', name: 'Butcher' },
    ]);
    expect(bravo.certifications).toEqual([{ code: 'halal', name: 'Halal' }]);
    expect(bravo.delivery).toEqual(['pickup', 'same-day']);
    expect(bravo.rating).toEqual({ averageTimes100: 420, satisfiedPercent: 90, count: 12 });
    expect(bravo.productCount).toBe(120);
    expect(bravo.minimumOrder).toEqual(money(3000));
    // An archived activity has no name from catalog and is left out.
    expect(page.items.find((s) => s.slug === 'store-2')!.activities).toEqual([
      { code: 'butcher', name: 'Butcher' },
    ]);
    expect(page.items.find((s) => s.slug === 'store-2')!.newStore).toBe(true);
    expect(page.items.find((s) => s.slug === 'store-4')!.minimumOrder).toBeUndefined();
    expect(page.sorts).toEqual([
      'recommended',
      'popular',
      'top-rated',
      'lowest-minimum',
      'newest',
      'name',
    ]);
    for (const context of sources.contexts) expect(context).toBe(anonymous);
  });

  it('filters: any of types, all of certifications, any of delivery, minimum buckets, new', async () => {
    const run = async (input: Record<string, string>) => {
      const result = await useCase.execute(anonymous, input);
      if (!result.ok) throw new Error(result.error.code);
      return result.value.items.map((s) => s.slug).sort();
    };
    expect(await run({ type: 'butcher' })).toEqual(['store-1', 'store-2']);
    expect(await run({ type: 'butcher,grocery' })).toEqual([
      'store-1',
      'store-2',
      'store-3',
      'store-4',
    ]);
    expect(await run({ cert: 'halal' })).toEqual(['store-1', 'store-3']);
    expect(await run({ cert: 'halal,vegan' })).toEqual(['store-3']);
    expect(await run({ delivery: 'pickup,scheduled' })).toEqual(['store-1', 'store-2', 'store-3']);
    expect(await run({ min: 'none' })).toEqual(['store-2']);
    expect(await run({ min: 'le-3000' })).toEqual(['store-1', 'store-2']);
    expect(await run({ new: '1' })).toEqual(['store-2']);
    expect(await run({ rating: '4' })).toEqual(['store-1', 'store-3']);
    expect(await run({ type: 'grocery', cert: 'halal', delivery: 'same-day' })).toEqual([
      'store-1',
    ]);
  });

  it("counts every option under the other groups' filters, zero counts included", async () => {
    const result = await useCase.execute(anonymous, { type: 'butcher', cert: 'halal' });
    if (!result.ok) throw new Error(result.error.code);
    const { facets, total } = result.value;
    expect(total).toBe(1);
    // Types ignore the type filter: halal stores are 1 (grocery, butcher) and 3 (grocery).
    expect(facets.types).toEqual([
      { code: 'grocery', name: 'Grocery', count: 2 },
      { code: 'butcher', name: 'Butcher', count: 1 },
    ]);
    // Certifications ignore the cert filter: butchers are 1 (halal) and 2 (none).
    expect(facets.certifications).toEqual([
      { code: 'halal', name: 'Halal', count: 1 },
      { code: 'vegan', name: 'Vegan', count: 0 },
    ]);
    expect(facets.delivery).toEqual([
      { method: 'pickup', count: 1 },
      { method: 'instant', count: 0 },
      { method: 'same-day', count: 1 },
      { method: 'scheduled', count: 0 },
    ]);
    expect(facets.newStores).toBe(0);
    expect(facets.rating).toEqual({ min: 4, count: 1 });
    expect(facets.minimums.map((m) => m.id)).toEqual(['none', 'le-3000', 'le-5000']);
    expect(facets.minimums[1]!.max).toEqual(money(3000));
  });

  it('orders by newest, top rated and lowest minimum, ties by address', async () => {
    const order = async (sort: string) => {
      const result = await useCase.execute(anonymous, { sort });
      if (!result.ok) throw new Error(result.error.code);
      return result.value.items.map((s) => s.slug);
    };
    expect(await order('newest')).toEqual(['store-2', 'store-1', 'store-3', 'store-4']);
    expect(await order('top-rated')).toEqual(['store-3', 'store-1', 'store-2', 'store-4']);
    expect(await order('lowest-minimum')).toEqual(['store-2', 'store-1', 'store-3', 'store-4']);
  });

  it('recommends by rating, popularity tier and a small boost for a new store; ties by name', async () => {
    const order = async (sort?: string) => {
      const result = await useCase.execute(anonymous, sort === undefined ? {} : { sort });
      if (!result.ok) throw new Error(result.error.code);
      return result.value.items.map((s) => s.slug);
    };
    // Charlie 4.80 is 3 points, alpha unrated and new 1 + 1, Bravo 4.20 is 2, Delta unrated is 1.
    expect(await order()).toEqual(['store-3', 'store-2', 'store-1', 'store-4']);
    expect(await order('recommended')).toEqual(await order());

    sources.popularityMap = new Map([
      [sellerId(4), 4],
      [sellerId(1), 2],
    ]);
    clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_TTL_MS }));
    // Delta 1 + 4, Bravo 2 + 2, Charlie 3, alpha 2.
    expect(await order()).toEqual(['store-4', 'store-1', 'store-3', 'store-2']);
    // Most popular: the tier only, stores of one tier by name.
    expect(await order('popular')).toEqual(['store-4', 'store-1', 'store-2', 'store-3']);
  });

  it('never answers how popular a store is, nor why it has an offer', async () => {
    sources.popularityMap = new Map([[sellerId(1), 4]]);
    const result = await useCase.execute(anonymous, { sort: 'popular' });
    if (!result.ok) throw new Error(result.error.code);
    for (const item of result.value.items) {
      expect(item).not.toHaveProperty('popularity');
      expect(item).not.toHaveProperty('hasOffers');
    }
  });

  it('filters and counts stores with free delivery, never one that only does pickup', async () => {
    sources.freeMap = new Map([
      [sellerId(1), money(5000)],
      [sellerId(2), money(0)],
      [sellerId(3), money(5000)], // pickup only
      [sellerId(4), money(5000)], // no method
    ]);
    const all = await useCase.execute(anonymous, { sort: 'name', type: 'butcher' });
    const free = await useCase.execute(anonymous, { sort: 'name', free: '1' });
    if (!all.ok || !free.ok) throw new Error('refused');
    expect(free.value.items.map((s) => [s.slug, s.freeDeliveryOver])).toEqual([
      ['store-2', money(0)],
      ['store-1', money(5000)],
    ]);
    expect(all.value.facets.freeDelivery).toBe(2);
    // Disjunctive: its own filter does not change its count, the others' do.
    expect(free.value.facets.freeDelivery).toBe(2);
    expect(free.value.facets.delivery[0]).toEqual({ method: 'pickup', count: 1 });
  });

  it('hides the free delivery count while the Market gives none; a failed read counts 0', async () => {
    sources.freeMap = 'off';
    const off = await useCase.execute(anonymous, { free: '1' });
    if (!off.ok) throw new Error(off.error.code);
    expect(off.value.facets.freeDelivery).toBeNull();
    expect(off.value.total).toBe(0);
    sources.freeMap = null;
    clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_TTL_MS }));
    const failed = await useCase.execute(anonymous, {});
    if (!failed.ok) throw new Error(failed.error.code);
    expect(failed.value.facets.freeDelivery).toBe(0);
    expect(failed.value.items.every((s) => s.freeDeliveryOver === null)).toBe(true);
  });

  it('has offers: a sellable Offer on special, or a discount whose products the store sells', async () => {
    documents.indexed = [
      { offer: offerId(1), seller: sellerId(1), product: productId(1) },
      { offer: offerId(3), seller: sellerId(3), product: productId(3) },
      { offer: offerId(4), seller: sellerId(4), product: productId(4) },
    ];
    const withOffers = async () => {
      const result = await useCase.execute(anonymous, { sort: 'name', offers: '1' });
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.facets.offers).toBe(result.value.total);
      clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_TTL_MS }));
      return result.value.items.map((s) => s.slug);
    };
    expect(await withOffers()).toEqual([]);
    // Offer 99 is on special but not sellable; it brings no store.
    sources.specials = new Set([offerId(1), offerId(99)]);
    expect(await withOffers()).toEqual(['store-1']);
    sources.specials = new Set();
    sources.discounts = [
      { sellerId: sellerId(2), productIds: [], needsEveryProduct: false, terms: null },
      {
        sellerId: sellerId(3),
        productIds: [productId(3), productId(9)],
        needsEveryProduct: false,
        terms: null,
      },
      {
        sellerId: sellerId(4),
        productIds: [productId(4), productId(9)],
        needsEveryProduct: true,
        terms: null,
      },
      { sellerId: sellerId(77), productIds: [], needsEveryProduct: false, terms: null },
    ];
    expect(await withOffers()).toEqual(['store-2', 'store-3']);
  });

  it.each(['popularityMap', 'freeMap', 'specials', 'discounts'] as const)(
    'still lists every store when %s cannot be read, and reads again after 5 seconds',
    async (source) => {
      sources[source] = null;
      const result = await useCase.execute(anonymous, {});
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.total).toBe(4);
      clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_DEGRADED_TTL_MS }));
      await useCase.execute(anonymous, {});
      expect(sources.storeCalls).toBe(2);
    },
  );

  it('filters and counts the stores open at the instant of the request, not of the composition', async () => {
    const minutes = (from: number, to: number) => ({
      from: NOW.epochMilliseconds + from * 60_000,
      to: NOW.epochMilliseconds + to * 60_000,
    });
    sources.open = new Map([
      [sellerId(1), [minutes(-60, 0.5)]],
      [sellerId(2), [minutes(-600, -60), minutes(0.5, 60)]],
      [sellerId(3), [minutes(-60, 60)]],
    ]);
    const names = async () => {
      const answer = await useCase.execute(anonymous, { open: '1', sort: 'name' });
      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value.facets.openNow).toBe(answer.value.total);
      return answer.value.items.map((item) => item.name);
    };
    expect(await names()).toEqual(['Bravo', 'Charlie']);
    clock.advance(Temporal.Duration.from({ seconds: 30 }));
    expect(await names()).toEqual(['alpha', 'Charlie']);
    expect(sources.storeCalls).toBe(1);
    const all = await useCase.execute(anonymous, { delivery: 'pickup' });
    if (!all.ok) throw new Error(all.error.code);
    expect(all.value.facets.openNow).toBe(1);
    expect(all.value.items[0]).not.toHaveProperty('openTimes');
  });

  it('has no open filter while store hours are off or cannot be read: it hides no store', async () => {
    for (const open of ['off', null] as const) {
      sources.open = open;
      const answer = await useCase.execute(anonymous, { open: '1' });
      expect(answer).toMatchObject({ value: { total: 4, facets: { openNow: null } } });
      clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_TTL_MS }));
    }
    expect(await useCase.execute(anonymous, { open: 'yes' })).toMatchObject({
      error: { fields: [{ path: 'open', code: 'one-of' }] },
    });
  });

  it('pages with a stable order', async () => {
    const first = await useCase.execute(anonymous, { sort: 'name', pageSize: 3 });
    const second = await useCase.execute(anonymous, { sort: 'name', pageSize: 3, page: 2 });
    if (!first.ok || !second.ok) throw new Error('refused');
    expect(first.value.items.map((s) => s.slug)).toEqual(['store-2', 'store-1', 'store-3']);
    expect(second.value.items.map((s) => s.slug)).toEqual(['store-4']);
    expect(second.value.total).toBe(4);
  });

  it('refuses malformed input before any read', async () => {
    const result = await useCase.execute(anonymous, {
      type: 'a b',
      delivery: 'drone',
      min: 'le-x',
      new: 'yes',
      free: '0',
      offers: 'true',
      sort: 'price',
      page: 0,
      pageSize: 49,
      cert: Array.from({ length: 21 }, (_, i) => `c${i}`).join(','),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({
      code: 'validation.failed',
      fields: [
        { path: 'type', code: 'format' },
        { path: 'cert', code: 'too-many' },
        { path: 'delivery', code: 'format' },
        { path: 'min', code: 'format' },
        { path: 'new', code: 'one-of' },
        { path: 'free', code: 'one-of' },
        { path: 'offers', code: 'one-of' },
        { path: 'sort', code: 'one-of' },
        { path: 'page', code: 'range' },
        { path: 'pageSize', code: 'range' },
      ],
    });
    expect(sources.storeCalls).toBe(0);
  });

  it('with ratings off: no rating anywhere, no Top rated, and a rating filter is refused', async () => {
    sources.ratingMap = 'off';
    const result = await useCase.execute(anonymous, {});
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.items.every((s) => s.rating === null)).toBe(true);
    expect(result.value.facets.rating).toBeNull();
    expect(result.value.sorts).toEqual([
      'recommended',
      'popular',
      'lowest-minimum',
      'newest',
      'name',
    ]);
    const refused = await useCase.execute(anonymous, { rating: '4' });
    expect(refused).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'rating', code: 'ratings-off' }] },
    });
    const sorted = await useCase.execute(anonymous, { sort: 'top-rated' });
    expect(sorted.ok).toBe(false);
  });

  it('degrades a failed source to empty facts; only sellers failing fails the read', async () => {
    sources.activityNamesAnswer = 'fail';
    sources.certs = null;
    sources.deliveryMap = null;
    const result = await useCase.execute(anonymous, { delivery: 'pickup' });
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.total).toBe(0);
    expect(result.value.all).toBe(4);
    expect(result.value.facets.types).toEqual([]);
    expect(result.value.facets.certifications).toEqual([]);
    const all = await useCase.execute(anonymous, {});
    if (!all.ok) throw new Error(all.error.code);
    expect(all.value.items.every((s) => s.delivery === null && s.activities.length === 0)).toBe(
      true,
    );

    const other = new ListStoreDirectory(
      gate,
      new StoreDirectoryReader({
        unitOfWork: new FakeUnitOfWork(),
        clock,
        storeDocuments: documents as unknown as StoreDocumentRepository,
        directorySources: Object.assign(new FakeSources(), { stores_: null }),
        index: index,
        policy: { settings: () => ({ textSearchConfig: 'simple' }) } as unknown as SearchPolicy,
      }),
    );
    expect(await other.execute(anonymous, {})).toEqual({
      ok: false,
      error: { code: 'search.unavailable' },
    });
  });

  it('keeps ratings on when reviews fail, and reuses that degraded set only for 5 seconds', async () => {
    sources.ratingMap = null;
    const result = await useCase.execute(anonymous, { rating: '4' });
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.total).toBe(0);
    expect(result.value.sorts).toContain('top-rated');
    clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_DEGRADED_TTL_MS }));
    await useCase.execute(anonymous, {});
    expect(sources.storeCalls).toBe(2);
  });

  it('shares one composition between concurrent cold requests', async () => {
    await Promise.all([useCase.execute(anonymous, {}), useCase.execute(anonymous, {})]);
    expect(sources.storeCalls).toBe(1);
  });

  it('reuses the composed set for a minute, then reads again', async () => {
    await useCase.execute(anonymous, {});
    await useCase.execute(anonymous, { type: 'grocery' });
    expect(sources.storeCalls).toBe(1);
    clock.advance(Temporal.Duration.from({ milliseconds: STORE_DIRECTORY_TTL_MS }));
    await useCase.execute(anonymous, {});
    expect(sources.storeCalls).toBe(2);
  });

  it('answers an empty Market as no stores and no buckets beyond none', async () => {
    sources.stores_ = [];
    const result = await useCase.execute(anonymous, {});
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.all).toBe(0);
    expect(result.value.items).toEqual([]);
    expect(result.value.facets.minimums).toEqual([{ id: 'none', count: 0 }]);
  });

  it('takes the 25th, 50th and 75th percentile minimums when there are more than three', () => {
    const stores = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000].map(
      (amount, i) =>
        ({ ...store(i + 1), minimumOrder: money(amount) }) as unknown as DirectoryStore,
    );
    expect(minimumBucketsOf(stores).map((b) => b.id)).toEqual([
      'none',
      'le-3000',
      'le-5000',
      'le-7000',
    ]);
  });

  it('counts a store as new for 60 days after its first approval', async () => {
    sources.stores_ = [
      store(1, {
        firstApprovedAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 59 * DAY),
      }),
      store(2, {
        firstApprovedAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 60 * DAY),
      }),
    ];
    const result = await useCase.execute(anonymous, { new: '1' });
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.items.map((s) => s.slug)).toEqual(['store-1']);
  });

  describe('search by name', () => {
    const run = async (input: Record<string, string>) => {
      const result = await useCase.execute(anonymous, { sort: 'name', ...input });
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };

    it('finds a name still being typed, whatever its case, accents and apostrophes', async () => {
      sources.stores_ = [
        store(1, { name: "Ali's Café Butcher" }),
        store(2, { name: 'AFG hypermarket' }),
        store(3, { name: 'قصابی رضا' }),
      ];
      const slugs = async (q: string) => (await run({ q })).items.map((s) => s.slug);
      expect(await slugs('afg hyper')).toEqual(['store-2']);
      expect(await slugs('HYP')).toEqual(['store-2']);
      expect(await slugs('alis cafe')).toEqual(['store-1']);
      expect(await slugs('قصاب')).toEqual(['store-3']);
      // The middle of a word is no match, and every typed word must match.
      expect(await slugs('market')).toEqual([]);
      expect(await slugs('afg butcher')).toEqual([]);
      expect(await slugs('!!!')).toEqual([]);
    });

    it('adds the hits of the store search index, only among the public stores', async () => {
      index.hits = [sellerId(3), sellerId(99)];
      const page = await run({ q: ' bravo ' });
      expect(page.items.map((s) => s.slug)).toEqual(['store-1', 'store-3']);
      expect(index.texts).toEqual(['bravo']);
    });

    it('narrows the total and every count, not the number of all stores', async () => {
      const page = await run({ q: 'bravo' });
      expect(page.total).toBe(1);
      expect(page.all).toBe(4);
      expect(page.facets.types.map((f) => [f.code, f.count])).toEqual([
        ['butcher', 1],
        ['grocery', 1],
      ]);
      expect(page.facets.newStores).toBe(0);
    });

    it('counts 0 for every option when no store matches', async () => {
      const page = await run({ q: 'zanzibar' });
      expect(page.total).toBe(0);
      const { facets } = page;
      const counts = [
        ...facets.types,
        ...facets.certifications,
        ...facets.delivery,
        ...facets.minimums,
      ].map((option) => option.count);
      expect(counts.length).toBeGreaterThan(0);
      expect(new Set(counts)).toEqual(new Set([0]));
      expect([facets.newStores, facets.offers, facets.rating?.count]).toEqual([0, 0, 0]);
    });

    it('answers from the names alone when the index fails', async () => {
      index.hits = 'fail';
      expect((await run({ q: 'char' })).items.map((s) => s.slug)).toEqual(['store-3']);
    });

    it('takes a blank text as none, and refuses one letter or more than 100 before any read', async () => {
      expect((await run({ q: '   ' })).total).toBe(4);
      expect(index.texts).toEqual([]);
      sources.storeCalls = 0;
      for (const q of ['a', 'a'.repeat(101)]) {
        const refused = await useCase.execute(anonymous, { q });
        expect(refused.ok).toBe(false);
        if (refused.ok || refused.error.code !== 'validation.failed') throw new Error('expected');
        expect(refused.error.fields[0]!.path).toBe('q');
      }
      expect(sources.storeCalls).toBe(0);
    });
  });

  describe("the signed-in customer's own directory", () => {
    const ann = signedIn('customer', 1);
    const ben = signedIn('customer', 2);
    beforeEach(() => {
      follows.follows = new Map([
        [idOf<'Account'>('01990004', 1), [sellerId(1), sellerId(3)]],
        [idOf<'Account'>('01990004', 2), [sellerId(4)]],
      ]);
    });
    const page = async (context: CallContext, input: Record<string, string> = {}) => {
      const result = await mine.execute(context, { sort: 'name', ...input });
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };

    it('counts and filters the stores the customer follows, together with the other filters', async () => {
      const all = await page(ann);
      expect(all.total).toBe(4);
      expect(all.facets.following).toBe(2);
      const followed = await page(ann, { following: '1' });
      expect(followed.items.map((s) => s.slug)).toEqual(['store-1', 'store-3']);
      expect(followed.total).toBe(2);
      // The other counts are under the filter; its own count is not.
      expect(followed.facets.certifications.map((f) => [f.code, f.count])).toEqual([
        ['halal', 2],
        ['vegan', 1],
      ]);
      expect((await page(ann, { following: '1', type: 'butcher' })).facets.following).toBe(1);
    });

    it('never lets one customer, or the public list, see what another follows', async () => {
      const slugs = async (context: CallContext) =>
        (await page(context, { following: '1' })).items.map((s) => s.slug);
      expect(await slugs(ann)).toEqual(['store-1', 'store-3']);
      expect(await slugs(ben)).toEqual(['store-4']);
      expect(await slugs(ann)).toEqual(['store-1', 'store-3']);
      // One shared composition: the follows are read apart from it, for each request.
      expect(sources.storeCalls).toBe(1);
      expect(follows.calls).toHaveLength(3);

      const open = await useCase.execute(anonymous, {});
      if (!open.ok) throw new Error(open.error.code);
      expect(open.value.facets).not.toHaveProperty('following');
      expect(open.value.total).toBe(4);
      expect(follows.calls).toHaveLength(3);
    });

    it('the public use case drops a following flag handed to it', async () => {
      const open = await useCase.execute(ann, { following: '1' } as never);
      if (!open.ok) throw new Error(open.error.code);
      expect(open.value.total).toBe(4);
      expect(follows.calls).toEqual([]);
    });

    it('refuses a visitor and a seller, and reads nothing', async () => {
      expect(await mine.execute(anonymous, {})).toMatchObject({
        ok: false,
        error: { code: 'access.unauthenticated' },
      });
      expect(await mine.execute(signedIn('seller', 3), {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(sources.storeCalls).toBe(0);
      expect(follows.calls).toEqual([]);
    });

    it('still lists the stores when the follows cannot be told, but not the followed ones', async () => {
      follows.follows = null;
      const all = await page(ann);
      expect(all.total).toBe(4);
      expect(all.facets).not.toHaveProperty('following');
      expect(await mine.execute(ann, { following: '1' })).toEqual({
        ok: false,
        error: { code: 'search.unavailable' },
      });
    });

    it('refuses a following flag other than 1', async () => {
      expect(await mine.execute(ann, { following: 'yes' })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'following', code: 'one-of' }] },
      });
    });
  });
});
