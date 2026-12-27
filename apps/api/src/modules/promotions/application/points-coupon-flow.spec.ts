import { policyOf } from '../../../../test/support/promotions-fakes';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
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
  FakeProductNames,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeSellerCommission,
  FakeStepUp,
  MemoryCoupons,
  MemoryFirstOrder,
  MemoryFreeShipping,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryRedemptions,
  MemoryReviewQueue,
  MemorySavedCodes,
  MemoryThresholds,
  phase3Fakes,
  withRoomyGiftLimits,
  taxTopicsWhile,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MakePointsCouponInput } from '../contracts/promotions-points.facade';
import type { QuoteRequest } from '../contracts/promotions.facade';
import { couponReference } from '../domain/coupon';
import { summaryOf } from '../domain/redemption';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { generateBatchCodes } from './batch-code-flow';
import { campaignOffers, stopCampaignOffers } from './campaign-offers-flow';
import { listMyCoupons } from './coupon-flow';
import { couponOffers } from './coupon-offers-flow';
import { giveGiftCoupon } from './gift-coupon-flow';
import { canGivePointsCoupons, makePointsCoupon } from './points-coupon-flow';
import type { PromotionsPolicy } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { quote } from './quote-flow';
import { redeem, settleRedemptions } from './redemption-flow';
import { setBudget } from './write-flow';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// Coupons made from points in both Market fixtures: one per redemption, what is refused (the points
// go back) and what is not known (asked again), and what the buyer and the checkout see of them. Two
// calls at once are in the database test.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const MOST = 2000n;
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xc1);
const OTHER = id<'Account'>(0xc2);
const [SELLER, SELLER_2] = [id<'Seller'>(0x5e1), id<'Seller'>(0x5e2)];
const REDEMPTION = id<'LoyaltyRedemption'>(0x71);
const ORDER = id<'Order'>(0x0d);

describe.each([['AU'], ['ZZ']] as const)('coupons made from points in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const real = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  const { currency } = real.settings(market)!;
  const as = (population: 'admin' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x64),
        sellerId: null,
      }),
      'points-coupon-abcdef',
    );
  const admin = as('admin', id<'Account'>(0xad));
  const system = testCallContext(market, 'system', 'points-coupon-system');

  let rules: { taxAnswered: boolean; most: bigint | null };
  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let coupons: MemoryCoupons;
  let setting: MemoryPromotionsSetting;
  let crypto: FakeBatchCodeCrypto;
  let phase3: ReturnType<typeof phase3Fakes>;
  let audited: { action: string; after?: Record<string, unknown> }[];
  let deps: PromotionsDependencies;

  // The adviser's answer is open in one fixture; both are tried with it given, and without.
  const policy: PromotionsPolicy = policyOf(
    (of) => {
      const own = real.settings(of);
      if (own === null) return null;
      const { most } = rules;
      return {
        ...own,
        pointsRewardMaxMinor: most,
        firstOrderDefaults: {
          enabled: true,
          kind: 'FIXED',
          percentBps: null,
          amountMinor: 800n,
          capMinor: null,
          minSpendMinor: 3000n,
          monthlyBudgetMinor: 100_000n,
        },
      };
    },
    taxTopicsWhile(() => rules.taxAnswered),
  );

  beforeEach(() => {
    rules = { taxAnswered: true, most: MOST };
    clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    coupons = new MemoryCoupons();
    setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    crypto = new FakeBatchCodeCrypto();
    phase3 = phase3Fakes();
    audited = [];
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
      codeCrypto: crypto,
      flashSales: new FakeFlashSales(),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3,
      coupons,
      savedCodes: new MemorySavedCodes(coupons.codes),
      redemptions: new MemoryRedemptions(promotions, coupons.codes),
      stepUp: new FakeStepUp(() => clock.now()),
      audit: {
        record: (_context: CallContext, entry: unknown) => {
          audited.push(entry as (typeof audited)[number]);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const AMOUNT = { kind: 'AMOUNT', amountMinor: 1500n, minSpendMinor: 4000n } as const;
  const DELIVERY = { kind: 'FREE_DELIVERY', minSpendMinor: 0n } as const;
  const make = (input: Partial<MakePointsCouponInput> = {}) =>
    makePointsCoupon(deps, system, {
      redemptionId: REDEMPTION,
      accountId: OWNER,
      currency,
      gift: AMOUNT,
      days: 30,
      requestedAt: T0,
      ...input,
    });
  const made = async (input: Partial<MakePointsCouponInput> = {}): Promise<Id<'Coupon'>> => {
    const answer = await make(input);
    if (!answer.ok || answer.value.outcome !== 'made') throw new Error(JSON.stringify(answer));
    return answer.value.couponId;
  };
  const refused = (reason: string) => ok({ outcome: 'refused', reason });
  const carrier = () => [...promotions.records.values()][0]!;
  /** Two products of two stores, 4,400 in all: under the amount of a free delivery of the Market. */
  const cart = (coupon: Id<'Coupon'>): QuoteRequest => ({
    lines: [SELLER, SELLER_2].map((sellerId, index) => ({
      id: `l${index}`,
      sellerId,
      productId: id<'Product'>(0x1001 + index),
      unitPrice: money(2200n, currency),
      quantity: 1,
    })),
    shipping: [SELLER, SELLER_2].map((sellerId, index) => ({
      id: `s${index}`,
      sellerId,
      zoneCode: 'Z1',
      amount: money(index === 0 ? 700n : 900n, currency),
    })),
    code: couponReference(coupon),
    isFirstOrder: false,
    customerAccountId: OWNER,
    testMode: false,
    orderCommission: money(100_000n, currency),
  });
  const priced = async (request: QuoteRequest) => {
    const answer = await quote(deps, system, request, false);
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value;
  };
  const mine = async () => {
    const answer = await listMyCoupons(deps, as('customer', OWNER));
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value.coupons;
  };

  it('makes the coupon with its own amount and minimum spend, under one promotion of the platform', async () => {
    const coupon = await made();
    expect(carrier()).toMatchObject({
      type: 'BATCH_CODE',
      status: 'ACTIVE',
      funding: 'PLATFORM',
      systemPurpose: 'POINTS_REWARD',
      createdByAccountId: null,
      budgetMinor: null,
      testMode: false,
    });
    expect(coupons.rows.get(coupon)).toMatchObject({
      customerAccountId: OWNER,
      source: 'POINTS',
      sourceRef: REDEMPTION,
      amountMinor: 1500n,
      minSpendMinor: 4000n,
      freeDelivery: false,
      testMode: false,
      endsAt: T0.add({ hours: 30 * 24 }),
    });
    expect(audited.map((entry) => entry.action)).toEqual([
      'promotions.promotion.created',
      'promotions.coupon.granted',
    ]);

    const second = await made({ redemptionId: id(0x72), accountId: OTHER });
    expect(second).not.toBe(coupon);
    expect(promotions.records.size).toBe(1);
  });

  it('answers a repeat with the same coupon, whatever has changed since', async () => {
    const coupon = await made();
    rules = { taxAnswered: false, most: null };
    setting.row = { status: 'disabled' } as unknown as MemoryPromotionsSetting['row'];
    crypto.available = false;
    clock.advance(Temporal.Duration.from({ hours: 60 * 24 }));
    expect(await made()).toBe(coupon);
    expect(coupons.rows.size).toBe(1);
    // The redemption of one buyer is never the coupon of another.
    expect((await make({ accountId: OTHER })).ok).toBe(false);
  });

  describe('gives the points back, with nothing made', () => {
    afterEach(() => {
      expect(coupons.rows.size).toBe(0);
    });

    it('while the tax ruling is open, promotions are off or points buy nothing here', async () => {
      rules.taxAnswered = false;
      expect(await make()).toEqual(refused('promotions.tax-ruling-pending'));
      rules = { taxAnswered: true, most: null };
      expect(await make()).toEqual(refused('promotions.not-offered'));
      rules.most = MOST;
      setting.row = { status: 'disabled' } as unknown as MemoryPromotionsSetting['row'];
      expect(await make()).toEqual(refused('promotions.disabled'));
    });

    it.each<[string, Partial<MakePointsCouponInput>]>([
      ['an amount over the most a reward may be', { gift: { ...AMOUNT, amountMinor: MOST + 1n } }],
      ['no amount', { gift: { ...AMOUNT, amountMinor: 0n } }],
      ['a minimum spend below nothing', { gift: { ...DELIVERY, minSpendMinor: -1n } }],
      ['another currency', { currency: 'EUR' }],
      ['no days', { days: 0 }],
      ['more than a year', { days: 366 }],
    ])('for %s', async (_what, input) => {
      expect(await make(input)).toEqual(refused('promotions.not-offered'));
    });

    it('when its time ran out before it could be made', async () => {
      clock.advance(Temporal.Duration.from({ hours: 30 * 24 }));
      expect(await make()).toEqual(refused('promotions.too-late'));
    });

    it('while an admin has paused these coupons', async () => {
      await made({ redemptionId: id(0x99) });
      coupons.rows.clear();
      promotions.records.set(carrier().id, { ...carrier(), status: 'PAUSED' });
      expect(await make()).toMatchObject({ ok: true, value: { outcome: 'refused' } });
      const offered = await canGivePointsCoupons(deps, as('customer', OWNER), [AMOUNT]);
      expect(offered).toEqual(ok([false]));
    });
  });

  it('is an error, to be asked again, while something cannot be read', async () => {
    crypto.available = false;
    expect(await make()).toEqual(err({ code: 'promotions.unavailable' }));
    crypto.available = true;
    phase3.customerAccounts.down = true;
    expect(await make()).toEqual(err({ code: 'promotions.unavailable' }));
    // It was made: the repeat finds it, and never makes a second one.
    phase3.customerAccounts.down = false;
    await made();
    expect(coupons.rows.size).toBe(1);
  });

  it('leaves no open coupon with an account that was erased meanwhile', async () => {
    phase3.customerAccounts.erased.add(OWNER);
    const coupon = await made();
    expect(coupons.rows.get(coupon)).toMatchObject({ cancelReason: 'ACCOUNT_DELETED' });
  });

  it('tells a customer which of them could be given, and nobody else', async () => {
    const ask = (context: CallContext) =>
      canGivePointsCoupons(deps, context, [AMOUNT, DELIVERY, { ...AMOUNT, amountMinor: 2001n }]);
    expect(await ask(as('customer', OWNER))).toEqual(ok([true, true, false]));
    expect(await ask(admin)).toEqual(err({ code: 'access.denied' }));
    crypto.available = false;
    expect(await ask(as('customer', OWNER))).toEqual(ok([false, false, false]));
    crypto.available = true;
    rules.taxAnswered = false;
    expect(await ask(as('customer', OWNER))).toEqual(ok([false, false, false]));
    expect(promotions.records.size).toBe(0);
  });

  it('takes the amount off an order of its minimum spend, once', async () => {
    const coupon = await made();
    const answer = await priced(cart(coupon));
    expect(answer.codeRefusal).toBeNull();
    expect(summaryOf(answer)).toMatchObject({
      applied: [{ amount: 1500n, platformShare: 1500n }],
      shipping: [],
    });
    const small = cart(coupon);
    const below = await priced({ ...small, lines: small.lines.slice(0, 1) });
    expect(below.codeRefusal).toEqual({
      reason: 'minimum-spend',
      remaining: 1800n,
    });
  });

  it('takes the whole amount off, also when the commission of the order is smaller', async () => {
    const answer = await priced({
      ...cart(await made()),
      orderCommission: money(300n, currency),
    });
    expect(summaryOf(answer)).toMatchObject({ applied: [{ amount: 1500n, platformShare: 1500n }] });
  });

  it('answers the coupon, not a refusal, when a slow earlier try made it meanwhile', async () => {
    const coupon = await made();
    setting.row = { status: 'disabled' } as unknown as MemoryPromotionsSetting['row'];
    jest.spyOn(coupons, 'findByIssueKey').mockResolvedValueOnce(null);
    expect(await made()).toBe(coupon);
  });

  it('waits for a delivery in a cart that has none yet, and says first what the goods still need', async () => {
    const ask = async (minSpendMinor: bigint, redemptionId: string) => {
      const request = {
        ...cart(await made({ gift: { ...DELIVERY, minSpendMinor }, redemptionId })),
      };
      const answer = await priced({ ...request, shipping: [] });
      const offers = await couponOffers(deps, as('customer', OWNER), OWNER, {
        ...request,
        shipping: [],
      });
      if (!offers.ok) throw new Error(JSON.stringify(offers.error));
      const listed = offers.value.find((one) => one.use === request.code);
      return { chosen: answer.codeRefusal, listed: listed?.outcome };
    };
    expect(await ask(0n, id(0x81))).toEqual({
      chosen: { reason: 'delivery-not-chosen', remaining: null },
      listed: { usable: false, reason: 'delivery-not-chosen', remaining: null },
    });
    // The first-order discount gives way to the coupon, so it does not count against the minimum.
    const first = cart(await made({ gift: { ...DELIVERY, minSpendMinor: 4000n } }));
    const waiting = await priced({ ...first, shipping: [], isFirstOrder: true });
    expect(waiting.applied.map((one) => one.promotionId)).toEqual(['first-order']);
    expect(waiting.codeRefusal).toMatchObject({ reason: 'delivery-not-chosen' });
    expect(await ask(5000n, id(0x82))).toEqual({
      chosen: { reason: 'minimum-spend', remaining: 600n },
      listed: { usable: false, reason: 'minimum-spend', remaining: money(600n, currency) },
    });
  });

  it('cannot be held or stopped by a marketing campaign', async () => {
    await made();
    const promotionIds = [carrier().id];
    const campaignId = id<'Campaign'>(0xca);
    const described = await campaignOffers(deps, admin, { promotionIds });
    expect(described).toMatchObject({ ok: true, value: [{ platformKept: true }] });
    const stopped = await stopCampaignOffers(deps, system, { promotionIds, campaignId });
    expect(stopped).toEqual(ok({ stopped: 0 }));
    expect(carrier().status).toBe('ACTIVE');
  });

  it('makes a free delivery only with the answer on it, and gives none made before', async () => {
    const coupon = await made({ gift: DELIVERY });
    deps = {
      ...deps,
      policy: policyOf(
        (target) => policy.settings(target),
        () => Promise.resolve(new Set(['platform-discounts', 'gifts-and-credit'])),
      ),
    };
    const redemptionId = id<'PointsRedemption'>(0x7ff);
    expect(await make({ redemptionId, gift: DELIVERY })).toEqual(
      refused('promotions.tax-ruling-pending'),
    );
    expect(await make({ redemptionId })).toMatchObject({ value: { outcome: 'made' } });
    const answer = await priced(cart(coupon));
    expect(answer.codeRefusal).not.toBeNull();
    expect(summaryOf(answer)).toMatchObject({ shipping: [] });
  });

  it('pays one delivery of the order, and is free again when the order is cancelled', async () => {
    const coupon = await made({ gift: DELIVERY });
    const [shown] = await mine();
    expect(shown).toMatchObject({ reward: { kind: 'FREE_DELIVERY' }, minSpendMinor: null });
    const request = cart(coupon);
    const answer = await priced(request);
    expect(answer.codeRefusal).toBeNull();
    // The dearer of the two, and nothing off the goods.
    expect(summaryOf(answer)).toMatchObject({
      lines: [],
      shipping: [{ shippingId: 's1', discount: 900n }],
    });

    const order = { orderId: ORDER, customerAccountId: OWNER, request };
    const expected = summaryOf(answer);
    expect(await redeem(deps, system, { ...order, expected })).toEqual(ok({ outcome: 'redeemed' }));
    expect(await mine()).toMatchObject([{ id: coupon, state: 'held' }]);
    await settleRedemptions(deps, system, { orderId: ORDER, outcome: 'cancelled' });
    expect(await mine()).toMatchObject([{ id: coupon, state: 'ready' }]);
  });

  it('stands in the choice of the cart as a free delivery', async () => {
    const coupon = await made({ gift: DELIVERY });
    const offers = await couponOffers(deps, as('customer', OWNER), OWNER, cart(coupon));
    if (!offers.ok) throw new Error(JSON.stringify(offers.error));
    expect(
      JSON.stringify(offers.value, (_key, value: unknown) =>
        typeof value === 'bigint' ? String(value) : value,
      ),
    ).toContain('"kind":"free-delivery"');
  });

  it('lets no admin give a coupon of the promotion, make codes for it or give it a budget', async () => {
    await made();
    const { id: promotionId } = carrier();
    const gift = await giveGiftCoupon(deps, admin, {
      promotionId,
      customerAccountId: OTHER,
      issueKey: 'gift-0001',
    });
    expect(gift).toEqual(err({ code: 'promotions.invalid-state' }));
    expect(coupons.rows.size).toBe(1);
    const codes = await generateBatchCodes(deps, admin, { promotionId, count: 5 });
    expect(codes).toEqual(err({ code: 'promotions.invalid-state' }));
    const budget = await setBudget(deps, admin, { promotionId, budgetMinor: '1000' });
    expect(budget).toEqual(err({ code: 'promotions.not-editable' }));
  });
});
