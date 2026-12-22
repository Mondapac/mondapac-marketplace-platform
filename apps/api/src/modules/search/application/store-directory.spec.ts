import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  minimumBucketsOf,
  type DirectoryDeliveryMethod,
  type DirectoryRating,
  type DirectoryStore,
} from '../domain/store-directory';
import type { DirectorySourceStore, StoreDirectorySources } from './ports/store-directory-sources';
import type { StoreDocumentRepository } from './ports/store-document.repository';
import {
  ListStoreDirectory,
  STORE_DIRECTORY_DEGRADED_TTL_MS,
  STORE_DIRECTORY_TTL_MS,
} from './use-cases/list-store-directory.use-case';

// The buyer site's store directory (storefront sellers page filters, phase 1) in memory, on both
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

const GROCERY = activityId(1);
const BUTCHER = activityId(2);
const ARCHIVED = activityId(3);

class FakeSources implements StoreDirectorySources {
  stores_: DirectorySourceStore[] | null = [];
  activityNamesAnswer: 'ok' | 'fail' = 'ok';
  certs: Map<Id<'Seller'>, { code: string; name: string }[]> | null = new Map();
  deliveryMap: Map<Id<'Seller'>, DirectoryDeliveryMethod[]> | null = new Map();
  ratingMap: Map<Id<'Seller'>, DirectoryRating> | 'off' | null = new Map();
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
}

class FakeStoreDocuments {
  counts = new Map<Id<'Seller'>, number>();
  offerCounts(_market: MarketContext, ids: readonly Id<'Seller'>[]) {
    return Promise.resolve(new Map(ids.map((id) => [id, this.counts.get(id) ?? 0])));
  }
}

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('store directory in market %s', (code, currency) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'directory-anon-abcdef');
  const money = (amount: number) => ({ amount: BigInt(amount), currency });

  let sources: FakeSources;
  let documents: FakeStoreDocuments;
  let clock: FixedClock;
  let useCase: ListStoreDirectory;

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
    useCase = new ListStoreDirectory(gate, {
      unitOfWork: new FakeUnitOfWork(),
      clock,
      storeDocuments: documents as unknown as StoreDocumentRepository,
      directorySources: sources,
    });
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
    const result = await useCase.execute(anonymous, {});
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
    expect(page.sorts).toEqual(['name', 'newest', 'top-rated', 'lowest-minimum']);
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

  it('pages with a stable order', async () => {
    const first = await useCase.execute(anonymous, { pageSize: 3 });
    const second = await useCase.execute(anonymous, { pageSize: 3, page: 2 });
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
    expect(result.value.sorts).toEqual(['name', 'newest', 'lowest-minimum']);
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

    const other = new ListStoreDirectory(gate, {
      unitOfWork: new FakeUnitOfWork(),
      clock,
      storeDocuments: documents as unknown as StoreDocumentRepository,
      directorySources: Object.assign(new FakeSources(), { stores_: null }),
    });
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
});
