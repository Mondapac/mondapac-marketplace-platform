import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeCommissionCategories,
  MemoryOfferCategories,
  MemorySellerSettings,
  MemoryRewards,
} from '../../../../test/support/commission-payouts-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import {
  MemoryCategoryDifferences,
  MemoryCommissionVersions,
} from '../../../../test/support/market-commission-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CategoryPath } from '../domain/category-difference';
import type { DatedValue } from '../domain/market-commission';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { followCategoryMoves, type CategoryMoveDependencies } from './category-move-flow';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import { dueAnnouncements, type AnnouncementDependencies } from './market-commission-announcements';
import { MarketCommissionReader } from './market-commission-reader';
import { readCommissionRates } from './rate-flow';

// Products that come into other categories (ADR-0077; owner decision 30 Dec 2026), on both Market fixtures:
// a higher commission starts 30 days after its seller is told, a lower one at once.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [SELLER, OTHER] = [id<'Seller'>(1), id<'Seller'>(2)];
const [ROOT, CHEAP, DEAR, DEARER, LEAF] = [1, 2, 3, 4, 5].map((n) => id<'Category'>(0xc0 + n)) as [
  Id<'Category'>,
  Id<'Category'>,
  Id<'Category'>,
  Id<'Category'>,
  Id<'Category'>,
];
const always = (value: number | null): DatedValue<number | null>[] => [{ startsAt: null, value }];

describe.each(TEST_MARKETS)('the commission of moved products in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const general = policy.firstValues(market)!.generalRateBps;
  const { timeZone } = policy.settings(market)!;
  const system = testCallContext(market, 'system', 'category-moves-sys');
  const customer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: id<'Account'>(0xcc),
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'category-moves-buy',
  );

  let clock: FixedClock;
  let versions: MemoryCommissionVersions;
  let categories: FakeCommissionCategories;
  let offerCategories: MemoryOfferCategories;
  let sellerSettings: MemorySellerSettings;
  let deps: CategoryMoveDependencies & AnnouncementDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    versions = new MemoryCommissionVersions();
    versions.differences = new Map([
      [CHEAP, always(-200)],
      [DEAR, always(300)],
      [DEARER, always(500)],
    ]);
    categories = new FakeCommissionCategories();
    categories.nodes = [
      { id: ROOT, path: [ROOT], name: 'Pantry' },
      { id: CHEAP, path: [CHEAP, ROOT], name: 'Dates' },
      { id: DEAR, path: [DEAR, ROOT], name: 'Sweets' },
      { id: DEARER, path: [DEARER, ROOT], name: null },
      { id: LEAF, path: [LEAF, CHEAP, ROOT], name: 'Medjool' },
    ];
    offerCategories = new MemoryOfferCategories();
    sellerSettings = new MemorySellerSettings();
    deps = {
      ...{ versions, categories, offerCategories, sellerSettings, policy, clock },
      unitOfWork: new FakeUnitOfWork(),
      marketCommission: new MarketCommissionReader(policy, versions),
      differences: new MemoryCategoryDifferences(),
      ids: new SequenceIdGenerator(clock),
    } as unknown as CategoryMoveDependencies & AnnouncementDependencies;
  });

  /** Puts an Offer into a category, as catalog answers from now on. */
  const put = (n: number, path: CategoryPath, over: object = {}) => {
    const offerId = id<'Offer'>(0x100 + n);
    categories.paths.set(offerId, path);
    categories.offers = [
      ...categories.offers.filter((offer) => offer.offerId !== offerId),
      {
        ...{ offerId, path, productId: id<'Product'>(0x200 + n), sellerId: SELLER },
        categorySince: id<'ProductRevision'>(0x300 + n),
        ...{ chosenBySeller: false, ...over },
      },
    ];
    return offerId;
  };
  const follow = async () => {
    const result = await followCategoryMoves(deps, system);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  /** The points a buyer's order counts for an Offer now, and until when. */
  const paid = async (offerId: Id<'Offer'>, sellerId = SELLER) => {
    const answer = await readCommissionRates(
      {
        ...deps,
        policy: Object.assign(Object.create(policy) as typeof policy, {
          rewardsOpen: () => Promise.resolve(false),
        }),
        rewards: new MemoryRewards(),
      } as unknown as CommissionPayoutsDependencies,
      customer,
      { sellers: [{ sellerId, offerIds: [offerId] }] },
    );
    if (!answer.ok) throw new Error(answer.error.code);
    const rate = answer.value.get(sellerId)!;
    const { rateBps, categoryDifferenceBps } = rate.offers.get(offerId)!;
    return { points: categoryDifferenceBps, rateBps, until: rate.validUntil ?? null };
  };
  const told = async () => {
    const due = await dueAnnouncements(deps, system);
    if (!due.ok) throw new Error(due.error.code);
    return due.value;
  };

  it('lets a higher commission start 30 days after the seller is told, at a midnight', async () => {
    const offer = put(1, [CHEAP, ROOT]);
    expect(await follow()).toEqual({ offers: 1, scheduled: 0, cancelled: 0 });
    put(1, [DEAR, ROOT]);
    // From the move on, also before the job ran.
    expect(await paid(offer)).toMatchObject({ points: -200, rateBps: general - 200 });
    expect(await follow()).toEqual({ offers: 1, scheduled: 1, cancelled: 0 });

    const [change] = await told();
    const { startsAt } = change!;
    expect(change).toMatchObject({
      ...{ setting: 'category-move', moment: 'scheduled', sellerId: SELLER },
      ...{ before: { rateBps: general - 200 }, after: { rateBps: general + 300 } },
      moved: { from: 'Pantry > Dates', to: 'Pantry > Sweets', products: 1 },
    });
    expect(startsAt.since(T0).total('hours')).toBeGreaterThanOrEqual(720);
    expect(startsAt.since(T0).total('hours')).toBeLessThan(746);
    expect(startsAt.toZonedDateTimeISO(timeZone).toPlainTime().toString()).toBe('00:00:00');
    // The next runs say nothing new.
    expect(await follow()).toEqual({ offers: 1, scheduled: 0, cancelled: 0 });
    expect(await paid(offer)).toEqual({
      ...{ points: -200, rateBps: general - 200 },
      until: startsAt,
    });

    clock.set(startsAt);
    expect(await paid(offer)).toMatchObject({ points: 300, until: null });
    expect(await told()).toEqual([]);
    expect(await follow()).toEqual({ offers: 1, scheduled: 0, cancelled: 0 });
    expect(offerCategories.rows.get(offer)).toMatchObject({ path: [DEAR, ROOT], move: null });
    expect(await paid(offer)).toMatchObject({ points: 300, until: null });
  });

  it('takes a lower commission at once, and tells nobody', async () => {
    const offer = put(1, [DEAR, ROOT]);
    await follow();
    put(1, [CHEAP, ROOT]);
    expect(await paid(offer)).toMatchObject({ points: -200 });
    expect(await follow()).toMatchObject({ scheduled: 0 });
    expect(await told()).toEqual([]);
    expect(offerCategories.rows.get(offer)).toMatchObject({ path: [CHEAP, ROOT], move: null });
  });

  it('counts a category without points of its own as the general rate', async () => {
    const offer = put(1, [CHEAP, ROOT]);
    await follow();
    put(1, [ROOT]);
    await follow();
    expect(await told()).toMatchObject([
      { after: { rateBps: general }, moved: { from: 'Pantry > Dates', to: 'Pantry' } },
    ]);
    expect(await paid(offer)).toMatchObject({ points: -200 });
  });

  it('tells a seller once of a category that moved with everything in it', async () => {
    put(1, [LEAF, CHEAP, ROOT]);
    put(2, [CHEAP, ROOT]);
    put(3, [LEAF, CHEAP, ROOT], { sellerId: OTHER });
    // Two Offers of one product.
    put(4, [CHEAP, ROOT], { productId: id<'Product'>(0x202) });
    categories.pageSize = 1;
    await follow();
    versions.differences = new Map([
      [ROOT, always(-200)],
      [DEAR, always(300)],
    ]);
    // "Dates" now sits in "Sweets"; nothing else changed.
    put(1, [LEAF, CHEAP, DEAR, ROOT]);
    put(2, [CHEAP, DEAR, ROOT]);
    put(3, [LEAF, CHEAP, DEAR, ROOT], { sellerId: OTHER });
    put(4, [CHEAP, DEAR, ROOT], { productId: id<'Product'>(0x202) });
    expect(await follow()).toEqual({ offers: 4, scheduled: 2, cancelled: 0 });
    const moved = { from: 'Pantry > Dates', to: 'Pantry > Sweets > Dates' };
    expect(await told()).toMatchObject([
      { sellerId: SELLER, moved: { ...moved, products: 2 } },
      { sellerId: OTHER, moved: { ...moved, products: 1 } },
    ]);
  });

  it('says that it is cancelled when the products go back in time', async () => {
    const offer = put(1, [CHEAP, ROOT]);
    put(2, [CHEAP, ROOT]);
    await follow();
    put(1, [DEAR, ROOT]);
    put(2, [DEAR, ROOT]);
    await follow();
    const [change] = await told();
    put(1, [CHEAP, ROOT]);
    put(2, [CHEAP, ROOT]);
    expect(await follow()).toMatchObject({ scheduled: 0, cancelled: 1 });
    expect(await told()).toEqual([{ ...change, moment: 'cancelled' }]);
    expect(await paid(offer)).toEqual({ points: -200, rateBps: general - 200, until: null });
  });

  it('gives a still higher commission its own 30 days, and says nothing of the one it replaces', async () => {
    const offer = put(1, [CHEAP, ROOT]);
    await follow();
    put(1, [DEAR, ROOT]);
    await follow();
    const [first] = await told();
    clock.advance(Temporal.Duration.from({ hours: 240 }));
    put(1, [DEARER, ROOT]);
    expect(await follow()).toMatchObject({ scheduled: 1, cancelled: 1 });
    const due = await told();
    expect(due).toMatchObject([
      {
        moment: 'scheduled',
        moved: { from: 'Pantry > Dates', to: 'Pantry > Hidden category' },
        after: { rateBps: general + 500 },
      },
    ]);
    expect(Temporal.Instant.compare(due[0]!.startsAt, first!.startsAt)).toBe(1);
    clock.set(first!.startsAt);
    expect(await paid(offer)).toMatchObject({ points: -200 });
  });

  it('keeps the start it told when the next category costs no more than that one', async () => {
    const offer = put(1, [CHEAP, ROOT]);
    await follow();
    put(1, [DEARER, ROOT]);
    await follow();
    const [first] = await told();
    clock.advance(Temporal.Duration.from({ hours: 240 }));
    put(1, [DEAR, ROOT]);
    expect(await follow()).toMatchObject({ scheduled: 0, cancelled: 0 });
    clock.set(first!.startsAt);
    expect(await paid(offer)).toMatchObject({ points: 300 });
  });

  it('protects an Offer that moves again before the job wrote down the start', async () => {
    const offer = put(1, [CHEAP, ROOT]);
    await follow();
    put(1, [DEAR, ROOT]);
    await follow();
    clock.set((await told())[0]!.startsAt);
    put(1, [DEARER, ROOT]);
    expect(await paid(offer)).toMatchObject({ points: 300 });
    expect(await follow()).toMatchObject({ scheduled: 1 });
    expect(await told()).toMatchObject([
      { moved: { from: 'Pantry > Sweets', to: 'Pantry > Hidden category' } },
    ]);
  });

  it('asks nothing of a seller with a rate of its own, or that chose the category itself', async () => {
    sellerSettings.put(market, OTHER, { 'commission-rate': 900 });
    put(1, [CHEAP, ROOT], { sellerId: OTHER });
    const chosen = put(2, [CHEAP, ROOT]);
    await follow();
    put(1, [DEAR, ROOT], { sellerId: OTHER });
    const byItself = { chosenBySeller: true, categorySince: id<'ProductRevision'>(0x400) };
    put(2, [DEAR, ROOT], byItself);
    expect(await follow()).toMatchObject({ scheduled: 0 });
    expect(await paid(chosen)).toMatchObject({ points: 300 });
    // Its category itself moves later: that was not the seller.
    put(2, [DEAR, DEARER, ROOT], byItself);
    versions.differences = new Map([
      [CHEAP, always(-200)],
      [DEARER, always(500)],
    ]);
    expect(await follow()).toMatchObject({ scheduled: 1 });
  });

  it('does not take a merge, or a merge undone, for the choice the seller made before', async () => {
    const byItself = { chosenBySeller: true, categorySince: id<'ProductRevision'>(0x400) };
    const offer = put(1, [ROOT]);
    await follow();
    put(1, [CHEAP, ROOT], byItself);
    await follow();
    // The admin merges "Dates" into "Sweets": the product still names "Dates".
    put(1, [DEAR, ROOT], { ...byItself, chosenBySeller: false });
    expect(await follow()).toMatchObject({ scheduled: 1 });
    expect(await paid(offer)).toMatchObject({ points: -200 });

    // The other way round: a merge into a cheaper category counts at once; undone, the seller is told.
    const second = put(2, [ROOT]);
    await follow();
    const dear = { chosenBySeller: true, categorySince: id<'ProductRevision'>(0x401) };
    put(2, [DEAR, ROOT], dear);
    await follow();
    put(2, [CHEAP, ROOT], { ...dear, chosenBySeller: false });
    expect(await follow()).toMatchObject({ scheduled: 0 });
    put(2, [DEAR, ROOT], dear);
    expect(await follow()).toMatchObject({ scheduled: 1 });
    expect(await paid(second)).toMatchObject({ points: -200 });
  });

  it('does not take an older choice, back because of a merge, for a new one', async () => {
    const [older, newer] = [0x3f0, 0x3f1].map((n) => id<'ProductRevision'>(n));
    put(1, [CHEAP, ROOT], { chosenBySeller: true, categorySince: newer });
    await follow();
    // "Dates" is merged into "Sweets", where the product was before, and its seller saves it again.
    put(1, [DEAR, ROOT], { chosenBySeller: true, categorySince: older });
    expect(await follow()).toMatchObject({ scheduled: 1 });
  });

  it('goes on with the other sellers when one change cannot be written', async () => {
    put(1, [CHEAP, ROOT]);
    put(2, [CHEAP, ROOT], { sellerId: OTHER });
    await follow();
    put(1, [DEAR, ROOT]);
    put(2, [DEAR, ROOT], { sellerId: OTHER });
    const add = jest.spyOn(offerCategories, 'addMove').mockRejectedValueOnce(new Error('too slow'));
    await expect(follow()).rejects.toThrow('category moves not written');
    expect(await told()).toMatchObject([{ sellerId: OTHER }]);
    add.mockRestore();
    expect(await follow()).toMatchObject({ scheduled: 1 });
    expect(await told()).toHaveLength(2);
  });

  it('tells a seller once when two runs overlap', async () => {
    const offers = [put(1, [CHEAP, ROOT]), put(2, [CHEAP, ROOT])];
    await follow();
    for (const n of [1, 2]) put(n, [DEAR, ROOT]);
    // One unit after the other, as the lock of the Market has it.
    const units = deps.unitOfWork;
    let last: Promise<unknown> = Promise.resolve();
    const run = (...args: Parameters<typeof units.run>) =>
      (last = last.then(() => units.run(...args)));
    deps = { ...deps, unitOfWork: { run } as typeof units };
    const runs = await Promise.all([follow(), follow()]);
    expect(runs.map(({ scheduled }) => scheduled).sort()).toEqual([0, 1]);
    expect(runs.every(({ cancelled }) => cancelled === 0)).toBe(true);
    expect(await told()).toHaveLength(1);
    // The same for a change that takes the place of another one: that one is not told as cancelled.
    for (const n of [1, 2]) put(n, [DEARER, ROOT]);
    await Promise.all([follow(), follow()]);
    expect(await told()).toMatchObject([
      { moment: 'scheduled', moved: { to: 'Pantry > Hidden category', products: 2 } },
    ]);
    expect(await paid(offers[0]!)).toMatchObject({ points: -200 });
  });

  it('does not say that the commission stays when that is not so', async () => {
    const start = async () => {
      offerCategories.rows.clear();
      offerCategories.moves = [];
      put(1, [CHEAP, ROOT]);
      put(2, [CHEAP, ROOT]);
      await follow();
      put(1, [DEAR, ROOT]);
      put(2, [DEAR, ROOT]);
      expect(await follow()).toMatchObject({ scheduled: 1 });
    };
    // One goes back, the other one is put in a dearer category by its seller.
    await start();
    put(1, [CHEAP, ROOT]);
    put(2, [DEARER, ROOT], { chosenBySeller: true, categorySince: id<'ProductRevision'>(0x400) });
    expect(await follow()).toMatchObject({ scheduled: 0, cancelled: 1 });
    expect(await told()).toEqual([]);
    // They go back one run after the other: known limit, no notice rather than a wrong one.
    await start();
    put(1, [CHEAP, ROOT]);
    expect(await follow()).toMatchObject({ cancelled: 0 });
    put(2, [CHEAP, ROOT]);
    expect(await follow()).toMatchObject({ cancelled: 1 });
    expect(await told()).toEqual([]);
    // One goes back, the other one is deleted.
    await start();
    put(1, [CHEAP, ROOT]);
    categories.offers = categories.offers.slice(1);
    expect(await follow()).toMatchObject({ cancelled: 1 });
    expect(await told()).toEqual([]);
    // Both go to a category that costs less than the first one.
    versions.differences = new Map([...versions.differences, [LEAF, always(-300)]]);
    await start();
    put(1, [LEAF, CHEAP, ROOT]);
    put(2, [LEAF, CHEAP, ROOT]);
    expect(await follow()).toMatchObject({ cancelled: 1 });
    expect(await told()).toEqual([]);
  });

  it('shortens the name of a place that is very deep', async () => {
    const deep = Array.from({ length: 9 }, (_, n) => id<'Category'>(0xe0 + n));
    categories.nodes = [
      ...categories.nodes,
      ...deep.map((node, n) => ({ id: node, path: deep.slice(n), name: `${n}`.repeat(120) })),
    ];
    versions.differences = new Map([[deep[0]!, always(300)]]);
    put(1, [CHEAP, ROOT]);
    await follow();
    put(1, deep);
    await follow();
    const to = (await told())[0]!.moved!.to;
    expect(to).toBe(`… > ${'1'.repeat(120)} > ${'0'.repeat(120)}`);
  });

  it('looks ahead: a category that gets dearer within the 30 days is told, too', async () => {
    const soon = T0.add({ hours: 100 });
    versions.differences = new Map([
      [CHEAP, always(300)],
      [DEAR, [...always(300), { startsAt: soon, value: 500 }]],
    ]);
    const offer = put(1, [CHEAP, ROOT]);
    await follow();
    put(1, [DEAR, ROOT]);
    expect(await follow()).toMatchObject({ scheduled: 1 });
    clock.set(soon);
    expect(await paid(offer)).toMatchObject({ points: 300 });
  });

  it('forgets everything while no category has a difference, and cancels what waited', async () => {
    put(1, [CHEAP, ROOT]);
    await follow();
    put(1, [DEAR, ROOT]);
    await follow();
    versions.differences = new Map();
    expect(await follow()).toEqual({ offers: 0, scheduled: 0, cancelled: 1 });
    expect(offerCategories.rows.size).toBe(0);
    // The end of a difference has a notice of its own.
    expect(await told()).toEqual([]);
  });

  it('forgets an Offer that is deleted, and keeps one that is in no category for now', async () => {
    categories.pageSize = 1;
    const [first, second, third] = [1, 2, 3].map((n) => put(n, [CHEAP, ROOT])) as [
      Id<'Offer'>,
      Id<'Offer'>,
      Id<'Offer'>,
    ];
    await follow();
    categories.offers = categories.offers.filter(({ offerId }) => offerId === first);
    put(1, []);
    await follow();
    expect([...offerCategories.rows.keys()]).toEqual([first]);
    expect(offerCategories.rows.get(first)).toMatchObject({ path: [CHEAP, ROOT] });
    expect([second, third].some((offerId) => offerCategories.rows.has(offerId))).toBe(false);
  });

  it('is run by the system only, and stops when catalog cannot answer', async () => {
    expect(await followCategoryMoves(deps, customer)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    categories.down = true;
    await expect(followCategoryMoves(deps, system)).rejects.toThrow('catalog down');
  });
});
