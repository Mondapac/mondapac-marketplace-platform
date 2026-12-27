import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  type MemoryCoupons,
  FakeBatchCodeCrypto,
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeProductNames,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeSellerCommission,
  FakeStepUp,
  MemoryCouponList,
  MemoryFirstOrder,
  MemoryFreeShipping,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryRedemptions,
  MemoryReviewQueue,
  MemoryThresholds,
  phase3Fakes,
  withRoomyGiftLimits,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ExceljsSheetWriter } from '../../../platform/list-export/exceljs-sheet-writer';
import type { PromotionRecord } from '../domain/promotion';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { giveApology } from './apology-flow';
import { cancelCoupon } from './coupon-flow';
import { giveGiftCoupon } from './gift-coupon-flow';
import { countCouponList, exportCouponList, listCouponPage } from './coupon-list-flow';
import type { CouponListDependencies } from './promotions-dependencies';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// The admin list of coupons in both Market fixtures: what a row is, the tabs and filters over both
// halves (promotions and personal coupons), the pages where they meet, and who sees what. The
// queries of the personal half are in the database test.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const DAY = { hours: 24 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const OWNER = id<'Account'>(0xc1);
const OTHER = id<'Account'>(0xc2);
const PROMOTION = id<'Promotion'>(0x901);
const PUBLIC = id<'Promotion'>(0x902);
const GROUP = id<'Promotion'>(0x903);

describe.each([['AU'], ['ZZ']] as const)('the list of coupons in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const settings = policy.settings(market)!;
  const { currency } = settings;
  const as = (population: 'admin' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x64),
        sellerId: null,
      }),
      'coupon-list-abcdef',
    );
  const admin = as('admin', ADMIN);

  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let coupons: MemoryCoupons;
  let couponList: MemoryCouponList;
  let setting: MemoryPromotionsSetting;
  let stepUp: FakeStepUp;
  let phase3: ReturnType<typeof phase3Fakes>;
  let holds: { manage: boolean; customers: boolean };
  let deps: CouponListDependencies;

  beforeEach(async () => {
    clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    stepUp = new FakeStepUp(() => clock.now());
    phase3 = phase3Fakes();
    coupons = phase3.coupons;
    couponList = new MemoryCouponList(promotions, coupons);
    holds = { manage: true, customers: true };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      promotions,
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: setting,
      firstOrder: new MemoryFirstOrder(),
      thresholds: new MemoryThresholds(),
      freeShipping: new MemoryFreeShipping(),
      policy,
      batchCodes: coupons.codes,
      codeCrypto: new FakeBatchCodeCrypto(),
      flashSales: new FakeFlashSales(),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3,
      redemptions: new MemoryRedemptions(promotions, coupons.codes),
      stepUp,
      audit: { record: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
      couponList,
      manageProbe: { execute: () => Promise.resolve({ ok: holds.manage }) },
      customerDataProbe: { execute: () => Promise.resolve({ ok: holds.customers }) },
      sheetWriter: new ExceljsSheetWriter(),
    };
    await stored();
    await stored({ id: PUBLIC, type: 'CART_CODE', code: 'SPRING10', name: 'Spring' });
    await stored({
      id: GROUP,
      name: 'Teachers',
      segmentKind: 'MANUAL_GROUP',
      segmentGroupId: id<'CustomerGroup'>(0x99),
    });
    promotions.usage.set(PUBLIC, {
      usesCount: 7,
      spentMinor: 3500n,
      sellerShareMinor: 0n,
      platformShareMinor: 3500n,
    });
    await coupons.codes.insertMany(
      market,
      PROMOTION,
      id<'PromotionBatch'>(1),
      ['a'.repeat(64), 'b'.repeat(64)],
      T0,
      { maxUses: 3, maxUsesPerAccount: 1 },
    );
  });
  /** The promotion the coupons are of: 20.00 off, the platform's money, a budget of 1,000.00. */
  const stored = async (extra: Partial<PromotionRecord> = {}) => {
    const record: PromotionRecord = {
      id: PROMOTION,
      status: 'ACTIVE',
      ownerSellerId: null,
      currency,
      hours: null,
      giftProductId: null,
      packDate: null,
      priorApproved: true,
      pausedBy: null,
      createdByAccountId: ADMIN,
      createdAt: T0,
      updatedAt: T0,
      type: 'BATCH_CODE',
      name: 'Secret gift plan',
      funding: 'PLATFORM',
      platformSplitBps: null,
      combinable: true,
      code: null,
      startsAt: T0.subtract(DAY),
      endsAt: null,
      testMode: !taxAnswered,
      specialCampaign: false,
      reward: { kind: 'FIXED', amount: 2000n },
      capMinor: null,
      maxPerOrderMinor: null,
      maxTotalUses: null,
      maxUsesPerCustomer: null,
      budgetMinor: 100_000n,
      minSpendMinor: null,
      productIds: [],
      categoryIds: [],
      brandIds: [],
      collectionIds: [],
      sellerIds: [],
      zones: [],
      tiers: [],
      buyQty: null,
      getQty: null,
      groupQty: null,
      bundleItems: [],
      maxRepeatsPerOrder: null,
      flashUnitLimit: null,
      flashTimeZone: null,
      segmentKind: null,
      segmentMinDays: null,
      segmentGroupId: null,
      refereeRewardMinor: null,
      ...extra,
    };
    if (promotions.records.has(record.id)) promotions.records.set(record.id, record);
    else await promotions.insert(market, record);
    return record;
  };
  let keys = 0;
  const gift = async (customerAccountId = OWNER, extra: object = {}) => {
    const result = await giveGiftCoupon(deps, admin, {
      promotionId: PROMOTION,
      customerAccountId,
      issueKey: `gift-${String(++keys).padStart(4, '0')}`,
      ...extra,
    });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.coupon!.coupon;
  };
  const page = async (query: object = {}) => {
    const result = await listCouponPage(deps, admin, { query });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const idsOf = async (query: object = {}) => (await page(query)).items.map((row) => row.id);
  const counts = async (query: object = {}) => {
    const result = await countCouponList(deps, admin, { query });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.counts;
  };

  it('shows each kind of code as what it is', async () => {
    const coupon = await gift(OWNER, { amountMinor: '700' });
    couponList.costs.set(coupon.codeHash, 0n);
    const { items, total } = await page();
    expect(total).toBe(4);
    const byId = new Map(items.map((row) => [row.id, row]));
    expect(byId.get(PUBLIC)).toMatchObject({
      kind: 'CODE',
      code: 'SPRING10',
      uses: 7,
      maxUses: null,
      costMinor: 3500n,
      codes: null,
    });
    expect(byId.get(PROMOTION)).toMatchObject({
      kind: 'CODES',
      code: null,
      uses: 0,
      maxUses: 6,
      codes: { codes: 2, minUsesPerCode: 3, maxUsesPerCode: 3 },
    });
    expect(byId.get(GROUP)).toMatchObject({ kind: 'GROUP', groupId: id<'CustomerGroup'>(0x99) });
    expect(byId.get(coupon.id)).toMatchObject({
      kind: 'PERSONAL',
      name: 'Secret gift plan',
      status: 'ACTIVE',
      reward: { kind: 'FIXED', amount: 700n },
      personal: { customerAccountId: OWNER, source: 'GIFT', state: 'ready', apologyReason: null },
      currency,
      testMode: !taxAnswered,
    });
  });

  it("never holds a seller's code or a promotion without a code", async () => {
    await stored({
      id: id<'Promotion'>(0x904),
      type: 'CART_CODE',
      code: 'SHOP',
      ownerSellerId: id<'Seller'>(0x5e1),
      funding: 'SELLER',
    });
    await stored({ id: id<'Promotion'>(0x905), type: 'FREE_SHIPPING' });
    expect((await page()).total).toBe(3);
  });

  it('filters both halves, and leaves only personal coupons for a source or a customer', async () => {
    const mine = await gift();
    const theirs = await gift(OTHER);
    phase3.apologyOrders.orders.set(id<'Order'>(1), { customerAccountId: OWNER, paid: true });
    const sorry = await giveApology(deps, admin, {
      customerAccountId: OWNER,
      orderId: id<'Order'>(1),
      promotionId: PROMOTION,
      amountMinor: '500',
      reason: 'WRONG_ITEM',
      issueKey: 'sorry-0001',
    });
    if (!sorry.ok) throw new Error(JSON.stringify(sorry.error));
    const apology = sorry.value.coupon!.coupon.id;
    expect(await idsOf({ kind: 'PERSONAL' })).toEqual([apology, theirs.id, mine.id]);
    expect(await idsOf({ kind: 'CODE,GROUP' })).toHaveLength(2);
    expect(await idsOf({ source: 'APOLOGY' })).toEqual([apology]);
    expect((await page({ source: 'APOLOGY' })).items[0]?.personal?.apologyReason).toBe(
      'WRONG_ITEM',
    );
    expect(await idsOf({ customer: OTHER })).toEqual([theirs.id]);
    expect(await idsOf({ customer: OTHER, kind: 'CODE' })).toEqual([]);
    expect(await idsOf({ q: 'spring' })).toEqual([PUBLIC]);
    expect(await idsOf({ q: 'secret gift' })).toHaveLength(4);
    const mode = taxAnswered ? 'real' : 'test';
    expect(await idsOf({ mode })).toHaveLength(6);
    expect(await idsOf({ mode: mode === 'test' ? 'real' : 'test' })).toEqual([]);
  });

  it('puts every row in the tab of its state, a personal one by its promotion too', async () => {
    const used = await gift();
    coupons.codes.markUsed(used.codeHash);
    const ended = await gift(OWNER, { endsAt: T0.add({ hours: 1 }).toString() });
    const cancelled = await gift();
    await cancelCoupon(deps, admin, { couponId: cancelled.id });
    const open = await gift();
    clock.advance(Temporal.Duration.from({ hours: 2 }));
    await stored({ id: PUBLIC, type: 'CART_CODE', code: 'SPRING10', maxTotalUses: 7 });
    expect(await counts()).toEqual({ all: 7, active: 3, 'used-up': 2, expired: 1 });
    expect(await idsOf({ view: 'used-up' })).toEqual(expect.arrayContaining([PUBLIC, used.id]));
    expect(await idsOf({ view: 'expired' })).toEqual([ended.id]);
    expect(await idsOf({ status: 'CANCELLED' })).toEqual([cancelled.id]);
    expect(await idsOf({ view: 'active', status: 'EXPIRED' })).toEqual([]);
    // An open coupon of a paused promotion cannot be used now.
    await stored({ status: 'PAUSED' });
    expect(await idsOf({ view: 'active' })).toEqual([GROUP]);
    expect(await idsOf({ status: 'PAUSED' })).toEqual(expect.arrayContaining([PROMOTION, open.id]));
    await stored({ startsAt: T0.add(DAY) });
    expect(await idsOf({ status: 'SCHEDULED' })).toHaveLength(2);
  });

  it.each([
    ['created', 'desc'],
    ['created', 'asc'],
    ['uses', 'desc'],
    ['uses', 'asc'],
  ])('gives every row once over the pages, by %s %s', async (sort, direction) => {
    for (let n = 0; n < 9; n++) {
      const one = await gift(OWNER, { maxUses: 1 + (n % 3) });
      if (n % 2 === 0) coupons.codes.markUsed(one.codeHash);
    }
    const whole = await idsOf({ sort, direction, pageSize: '100' });
    expect(whole).toHaveLength(12);
    const uses = (await page({ sort, direction, pageSize: '100' })).items.map((row) => row.uses);
    if (sort === 'uses') {
      expect(uses).toEqual([...uses].sort((a, b) => (direction === 'asc' ? a - b : b - a)));
    }
    const paged: string[] = [];
    for (const n of [1, 2, 3, 4, 5]) {
      paged.push(...(await idsOf({ sort, direction, pageSize: '3', page: String(n) })));
    }
    expect(paged).toEqual(whole);
    const last = await page({ sort, direction, pageSize: '4', page: '3', paging: 'prev-next' });
    expect(last).toMatchObject({ total: null, hasNext: false });
    // Only what can be on the page is read: three promotions can stand before it at most.
    expect(couponList.windows.at(-1)).toMatchObject({ offset: 5, limit: 8 });
  });

  it('shows no cost to a viewer, and no customer to who may not see customers', async () => {
    const coupon = await gift();
    holds = { manage: false, customers: false };
    const { items } = await page();
    expect(items.map((row) => row.costMinor)).toEqual(items.map(() => null));
    expect(items.find((row) => row.id === coupon.id)?.personal?.customerAccountId).toBeNull();
    const denied = { ok: false, error: { code: 'access.denied' } };
    const query = { customer: OWNER };
    expect(await listCouponPage(deps, admin, { query })).toEqual(denied);
    expect(await countCouponList(deps, admin, { query })).toEqual(denied);
    expect(await exportCouponList(deps, admin, { query })).toEqual(denied);
    expect(await exportCouponList(deps, admin, { query: { columns: 'cost' } })).toEqual(denied);
    expect(await listCouponPage(deps, as('customer', OWNER), {})).toEqual(denied);
  });

  it.each([
    [{ kind: 'X' }, 'kind'],
    [{ source: 'X' }, 'source'],
    [{ status: 'X' }, 'status'],
    [{ mode: 'X' }, 'mode'],
    [{ customer: 'x' }, 'customer'],
    [{ view: 'x' }, 'view'],
    [{ sort: 'ends' }, 'sort'],
    [{ stray: '1' }, 'stray'],
  ])('refuses %j', async (query, path) => {
    expect(await listCouponPage(deps, admin, { query })).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path }] },
    });
  });

  it('exports the chosen rows or the filter, and refuses a file with an unknown id', async () => {
    const coupon = await gift();
    const text = async (query: object) => {
      const result = await exportCouponList(deps, admin, { query });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      const chunks: Uint8Array[] = [];
      for await (const chunk of result.value.chunks) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks).toString('utf8');
    };
    const chosen = await text({ ids: `${coupon.id},${PUBLIC}`, columns: 'kind,who,cost' });
    expect(chosen).toContain('SPRING10');
    expect(chosen).toContain('Personal coupon');
    expect(chosen).toContain(OWNER);
    expect(chosen).not.toContain('Teachers');
    expect(chosen).not.toContain(coupon.codeHash);
    expect((await text({ kind: 'GROUP' })).trim().split('\n')).toHaveLength(2);
    const stray = `${coupon.id},${id<'Coupon'>(0xdead)}`;
    expect(await exportCouponList(deps, admin, { query: { ids: stray } })).toMatchObject({
      error: { code: 'promotions.not-found' },
    });
  });
});
