import { money, parseId, Temporal } from '@mondapac/shared-kernel';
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
  FakeBatchCodeCrypto,
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeStepUp,
  MemoryBatchCodes,
  MemoryFirstOrder,
  MemoryFreeShipping,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryReviewQueue,
  MemoryThresholds,
  phase3Fakes,
  withGifts,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { QuoteRequest } from '../contracts/promotions.facade';
import type { PromotionRecord } from '../domain/promotion';
import type { RedemptionRecord } from '../domain/redemption';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { quote } from './quote-flow';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// What the quote tells a buyer about their code and names their discounts, on both Market fixtures
// (AU: tax ruling open; ZZ: confirmed). The codes are a seller's own, as buyers have them today.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const DAY = { hours: 24 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x5e1);
const SELLER_2 = id<'Seller'>(0x5e2);
const CUSTOMER = id<'Account'>(0xc1);
const GROUP = id<'CustomerGroup'>(0x99);
const CATEGORY = id<'Category'>(0xca);
const product = (n: number) => id<'Product'>(0x1000 + n);
const NOT_USABLE = { reason: 'not-usable', remaining: null };

describe.each([['AU'], ['ZZ']] as const)('the answer to a discount code in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const settings = policy.settings(market)!;
  const { currency } = settings;
  const context = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: CUSTOMER,
      sessionId: id<'Session'>(0x64),
      sellerId: null,
    }),
    'code-answer-abcdef',
  );

  let promotions: MemoryPromotions;
  let setting: MemoryPromotionsSetting;
  let batchCodes: MemoryBatchCodes;
  let codeCrypto: FakeBatchCodeCrypto;
  let firstOrder: MemoryFirstOrder;
  let phase3: ReturnType<typeof phase3Fakes>;
  let deps: PromotionsDependencies;

  beforeEach(() => {
    const clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    batchCodes = new MemoryBatchCodes();
    codeCrypto = new FakeBatchCodeCrypto();
    firstOrder = new MemoryFirstOrder();
    setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    phase3 = phase3Fakes();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      promotions,
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: setting,
      firstOrder,
      thresholds: new MemoryThresholds(),
      freeShipping: new MemoryFreeShipping(),
      policy,
      batchCodes,
      codeCrypto,
      flashSales: new FakeFlashSales(),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3,
      stepUp: new FakeStepUp(() => clock.now()),
      audit: { record: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  /** A seller's own public code: 10% off everything of the seller. */
  const stored = async (n: number, extra: Partial<PromotionRecord> = {}) => {
    const record: PromotionRecord = {
      id: id<'Promotion'>(0x900 + n),
      status: 'ACTIVE',
      ownerSellerId: SELLER,
      currency,
      priorApproved: true,
      pausedBy: null,
      createdByAccountId: id<'Account'>(0xad),
      createdAt: T0,
      updatedAt: T0,
      type: 'CART_CODE',
      name: 'Secret spring plan',
      funding: 'SELLER',
      platformSplitBps: null,
      combinable: true,
      code: 'SPRING10',
      startsAt: T0.subtract(DAY),
      endsAt: null,
      testMode: false,
      specialCampaign: false,
      reward: { kind: 'PERCENT', bps: 1000 },
      capMinor: null,
      maxPerOrderMinor: null,
      maxTotalUses: null,
      maxUsesPerCustomer: null,
      budgetMinor: null,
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
      giftProductId: null,
      groupQty: null,
      bundleItems: [],
      maxRepeatsPerOrder: null,
      flashUnitLimit: null,
      flashTimeZone: null,
      packDate: null,
      segmentKind: null,
      segmentMinDays: null,
      segmentGroupId: null,
      refereeRewardMinor: null,
      hours: null,
      ...extra,
    };
    await promotions.insert(market, record);
    return record;
  };
  const line = (n: number, price: bigint, sellerId = SELLER) => ({
    id: `l${n}`,
    sellerId,
    productId: product(n),
    unitPrice: money(price, currency),
    quantity: 1,
  });
  const ask = async (extra: Partial<QuoteRequest> = {}) => {
    const answer = await quote(
      deps,
      context,
      {
        lines: [line(1, 4000n)],
        shipping: [],
        code: 'spring10',
        isFirstOrder: false,
        customerAccountId: CUSTOMER,
        testMode: false,
        orderCommission: money(100_000n, currency),
        giftHints: true,
        ...extra,
      },
      false,
    );
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value;
  };
  const refusal = async (extra: Partial<QuoteRequest> = {}) => (await ask(extra)).codeRefusal;
  const usedByCustomer = (promotionId: Id<'Promotion'>, status: string) =>
    phase3.redemptions.rows.push({
      promotionId,
      customerAccountId: CUSTOMER,
      status,
    } as unknown as RedemptionRecord);

  it('has no refusal without a code or for one that applies, and names what the code took off', async () => {
    await stored(1);

    expect(await ask({ code: null })).toMatchObject({ codeRefusal: null, discounts: [] });
    const applied = await ask();
    expect(applied.codeRefusal).toBeNull();
    expect(applied.discounts).toEqual([{ kind: 'code', sellerId: null, amount: 400n }]);
  });

  it('gives one identical answer to every code this buyer may not learn about', async () => {
    const refused = async (extra: Partial<PromotionRecord>) => {
      promotions.records.clear();
      await stored(1, extra);
      return refusal();
    };
    // A code that does not exist.
    expect(await refusal()).toEqual(NOT_USABLE);
    expect(await refused({ status: 'PAUSED' })).toEqual(NOT_USABLE);
    expect(await refused({ status: 'PENDING_APPROVAL' })).toEqual(NOT_USABLE);
    expect(await refused({ status: 'REJECTED' })).toEqual(NOT_USABLE);
    expect(await refused({ startsAt: T0.add(DAY) })).toEqual(NOT_USABLE);
    expect(await refused({ testMode: true })).toEqual(NOT_USABLE);
    // A wallet-credit promotion is not a discount code.
    expect(await refused({ type: 'CASHBACK' })).toEqual(NOT_USABLE);
  });

  it("gives a group's code the same answer for somebody outside it, and its reason to a member", async () => {
    await stored(1, {
      type: 'CUSTOMER_GROUP',
      ownerSellerId: null,
      funding: 'PLATFORM',
      budgetMinor: 100_000n,
      segmentKind: 'MANUAL_GROUP',
      segmentGroupId: GROUP,
      minSpendMinor: 5000n,
    });
    const test = { testMode: true };

    expect(await refusal(test)).toEqual(NOT_USABLE);
    phase3.groupMembership.members.set(GROUP, new Set([CUSTOMER]));
    expect(await refusal(test)).toEqual({ reason: 'minimum-spend', remaining: 1000n });
    // Membership that cannot be read is "not a member".
    phase3.groupMembership.broken = true;
    expect(await refusal(test)).toEqual(NOT_USABLE);
  });

  it('never explains a single-use code, used or not', async () => {
    const batch = await stored(1, {
      type: 'BATCH_CODE',
      code: null,
      ownerSellerId: null,
      funding: 'PLATFORM',
      budgetMinor: 100_000n,
      minSpendMinor: 9000n,
    });
    const hash = codeCrypto.hash('UNIQUE234567');
    await batchCodes.insertMany(market, batch.id, id<'PromotionBatch'>(0xb1), [hash]);

    const own = { code: 'UNIQUE234567', testMode: true };
    expect(await refusal(own)).toEqual(NOT_USABLE);
    batchCodes.markUsed(hash);
    expect(await refusal({ ...own, lines: [line(1, 10_000n)] })).toEqual(NOT_USABLE);
  });

  it('keeps a platform code a secret until the tax ruling allows it', async () => {
    await stored(1, { ownerSellerId: null, funding: 'PLATFORM', budgetMinor: 1000n, endsAt: T0 });

    expect(await refusal()).toEqual(
      taxAnswered ? { reason: 'ended', remaining: null } : NOT_USABLE,
    );
  });

  it('says a public code ended: past its end, its uses taken or its budget spent', async () => {
    const record = await stored(1, { endsAt: T0 });
    const ended = { reason: 'ended', remaining: null };
    expect(await refusal()).toEqual(ended);

    promotions.records.set(record.id, { ...record, endsAt: null, maxTotalUses: 3 });
    const usage = promotions.usage.get(record.id)!;
    promotions.usage.set(record.id, { ...usage, usesCount: 3 });
    expect(await refusal()).toEqual(ended);

    promotions.records.set(record.id, { ...record, endsAt: null, budgetMinor: 500n });
    promotions.usage.set(record.id, { ...usage, spentMinor: 500n });
    expect(await refusal()).toEqual(ended);
  });

  it('says the customer used it already, until a failed payment gives the use back', async () => {
    const { id: promotionId } = await stored(1, { maxUsesPerCustomer: 1 });
    usedByCustomer(promotionId, 'CONFIRMED');
    expect(await refusal()).toEqual({ reason: 'own-limit-reached', remaining: null });

    phase3.redemptions.rows.length = 0;
    usedByCustomer(promotionId, 'RELEASED');
    expect((await ask()).code).toBe('APPLIED');
  });

  it('says what is still to add to the goods the code covers', async () => {
    await stored(1, { minSpendMinor: 5250n });
    // The other seller's goods do not count.
    expect(await refusal({ lines: [line(1, 4000n), line(2, 9000n, SELLER_2)] })).toEqual({
      reason: 'minimum-spend',
      remaining: 1250n,
    });

    // Neither does what an earlier offer of the seller took off (10% of 5500 leaves 4950).
    await stored(2, { type: 'SELLER_SALE', code: null, productIds: [product(1)] });
    expect(await refusal({ lines: [line(1, 5500n)] })).toEqual({
      reason: 'minimum-spend',
      remaining: 300n,
    });
    // Adding exactly that is enough.
    expect((await ask({ lines: [line(1, 5500n), line(3, 300n)] })).code).toBe('APPLIED');
  });

  describe('with a gift with purchase (marketing phase 2, PR 2.3)', () => {
    beforeEach(() => {
      const catalogue = new FakeSellerCatalogue();
      catalogue.sells = new Set([product(9)]);
      deps = { ...deps, policy: withGifts(policy), sellerCatalogue: catalogue };
    });
    const gift = (extra: Partial<PromotionRecord> = {}) =>
      stored(7, {
        type: 'GIFT_WITH_PURCHASE',
        code: null,
        giftProductId: product(9),
        getQty: 1,
        reward: { kind: 'FIXED', amount: 1000n },
        minSpendMinor: 5000n,
        ...extra,
      });

    it('names the gift apart from the code, and tells what is given', async () => {
      await gift();
      await stored(1);
      const answer = await ask({ lines: [line(1, 5000n), line(9, 1000n)] });
      expect(answer.discounts).toEqual([
        { kind: 'code', sellerId: null, amount: 500n },
        { kind: 'gift', sellerId: SELLER, amount: 1000n },
      ]);
      expect(answer.giftOffers).toEqual([
        {
          sellerId: SELLER,
          productId: product(9),
          productName: `Product ${product(9).slice(-4)}`,
          state: 'given',
          units: 1,
          remaining: null,
          maxUnitPrice: 1000n,
          selectedGoods: false,
        },
      ]);
    });

    it('says a gift is earned, or how much more to spend, before it is in the cart', async () => {
      await gift();
      const offer = async (price: bigint) =>
        (await ask({ code: null, lines: [line(1, price)] })).giftOffers;
      expect(await offer(5000n)).toMatchObject([{ state: 'earned', units: 1, remaining: null }]);
      expect(await offer(4400n)).toMatchObject([{ state: 'spend-more', remaining: 600n }]);
    });

    it('gives and tells nothing while the Market has gifts off', async () => {
      await gift();
      deps = { ...deps, policy };
      const answer = await ask({ code: null, lines: [line(1, 5000n), line(9, 1000n)] });
      expect(answer.totals.goodsDiscount).toBe(0n);
      expect(answer.giftOffers).toEqual([]);
    });

    it('promises no gift that its store does not sell now', async () => {
      await gift();
      const catalogue = deps.sellerCatalogue as FakeSellerCatalogue;
      const lines = [line(1, 5000n)];
      for (const sells of [new Set([product(1)]), null]) {
        catalogue.sells = sells;
        expect((await ask({ code: null, lines })).giftOffers).toEqual([]);
      }
    });

    it('tells gifts only when asked, and never fails a cart over them', async () => {
      await gift();
      const lines = [line(1, 5000n)];
      expect((await ask({ code: null, lines, giftHints: false })).giftOffers).toEqual([]);
      const catalogue = deps.sellerCatalogue as FakeSellerCatalogue;
      catalogue.sellsProducts = () => Promise.reject(new Error('catalog unreachable'));
      expect((await ask({ code: null, lines })).giftOffers).toEqual([]);
    });

    it('sees the offers that only the gift itself would meet', async () => {
      await gift();
      const lines = [{ ...line(1, 3000n), quantity: 3 }];
      expect((await ask({ code: null, lines })).giftOffers).toHaveLength(1);
      // Buy 2 get 1 free on a category that holds both: the gift would be its cheapest unit.
      phase3.goodsGroups.products.set(product(1), { categoryIds: [CATEGORY], brandIds: [] });
      phase3.goodsGroups.products.set(product(9), { categoryIds: [CATEGORY], brandIds: [] });
      await stored(8, {
        type: 'BUY_X_GET_Y',
        code: null,
        buyQty: 2,
        getQty: 1,
        reward: { kind: 'PERCENT', bps: 10000 },
        priorApproved: true,
        categoryIds: [CATEGORY],
      });
      expect((await ask({ code: null, lines })).giftOffers).toEqual([]);
    });

    it('tells nothing of a gift without a page, or while names cannot be read', async () => {
      await gift();
      const names = new FakeProductNames();
      names.unknown.add(product(9));
      deps = { ...deps, productNames: names };
      const lines = [line(1, 5000n), line(9, 1000n)];
      const answer = await ask({ code: null, lines });
      expect(answer.giftOffers).toEqual([]);
      expect(answer.totals.goodsDiscount).toBe(1000n);
      deps = {
        ...deps,
        productNames: { productNames: () => Promise.resolve('unavailable' as const) },
      };
      expect((await ask({ code: null, lines })).giftOffers).toEqual([]);
    });

    it('keeps its promise of what is still to add: the gift does not count for the code', async () => {
      await gift();
      await stored(1, { minSpendMinor: 6000n });
      // 50.00 of goods and a free 10.00: 10.00 short, not reached.
      expect(await refusal({ lines: [line(1, 5000n), line(9, 1000n)] })).toEqual({
        reason: 'minimum-spend',
        remaining: 1000n,
      });
      const enough = [line(1, 5000n), line(9, 1000n), line(2, 1000n)];
      expect((await ask({ lines: enough })).code).toBe('APPLIED');
    });
  });

  it('says a public code saves nothing on a cart without its goods, or when a better offer wins', async () => {
    await stored(1, { minSpendMinor: 5000n });
    const nothing = { reason: 'no-saving', remaining: null };
    expect(await refusal({ lines: [line(2, 9000n, SELLER_2)] })).toEqual(nothing);

    await stored(2, {
      type: 'CART_DISCOUNT',
      code: null,
      combinable: false,
      reward: { kind: 'PERCENT', bps: 3000 },
    });
    expect(await refusal({ lines: [line(1, 9000n)] })).toEqual(nothing);
  });

  it('names every discount without a promotion, its name or who pays, adding up to the total', async () => {
    const code10 = await stored(1);
    await stored(2, { type: 'SELLER_SALE', code: null, productIds: [product(1)] });
    await stored(3, { type: 'SELLER_SALE', code: null, productIds: [product(2)] });
    await stored(4, {
      type: 'SELLER_SALE',
      code: null,
      ownerSellerId: SELLER_2,
      productIds: [product(3)],
    });

    const priced = await ask({
      lines: [line(1, 1000n), line(2, 2000n), line(3, 3000n, SELLER_2)],
    });

    expect(priced.discounts).toEqual([
      { kind: 'code', sellerId: null, amount: 270n },
      { kind: 'offer', sellerId: SELLER, amount: 300n },
      { kind: 'offer', sellerId: SELLER_2, amount: 300n },
    ]);
    const sum = priced.discounts.reduce((total, d) => total + d.amount, 0n);
    expect(sum).toBe(priced.totals.goodsDiscount + priced.totals.shippingDiscount);
    const told = JSON.stringify(priced.discounts, (_, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    );
    expect(told).not.toContain(code10.id);
    expect(told).not.toContain('Secret');
  });

  it('answers not-usable with promotions off, as for any code', async () => {
    await stored(1);
    setting.row = null;

    expect(await ask()).toMatchObject({
      enabled: false,
      codeRefusal: NOT_USABLE,
      discounts: [],
    });
  });
});
