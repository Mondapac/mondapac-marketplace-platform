import { money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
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
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { QuoteRequest } from '../contracts/promotions.facade';
import { couponCodeText, couponIdOf, couponReference, type CouponRecord } from '../domain/coupon';
import { PROMOTION_TAX_TOPICS, type PromotionRecord } from '../domain/promotion';
import {
  budgetMonthOf,
  FIRST_ORDER_KEY,
  summaryOf,
  type RedemptionRecord,
} from '../domain/redemption';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import {
  cancelCoupon,
  forgetCouponOwner,
  grantCouponInUnit,
  listCouponsOfCustomer,
  listMyCoupons,
  type GrantCouponInput,
} from './coupon-flow';
import { couponOwnersOfEnding, endingCouponsOf, firstOrderOfferOf } from './customer-messages-flow';
import { giveGiftCoupon } from './gift-coupon-flow';
import { viewMyRewards } from './my-rewards-flow';
import type { FirstOrderSettings } from './ports/promotions-policy';
import type { PublicStore } from './ports/public-stores';
import type { PromotionsDependencies } from './promotions-dependencies';
import { ListCouponOffers } from './use-cases/list-coupon-offers.use-case';
import { couponOffers, MAX_COUPON_OFFERS } from './coupon-offers-flow';
import { quote } from './quote-flow';
import { saveCode } from './saved-code-flow';
import { redeem, settleRedemptions } from './redemption-flow';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// Personal coupons in both Market fixtures (AU: tax ruling open; ZZ: confirmed): who may be given
// one, what its owner and everybody else are told, and its states. The races are in the database
// test. Orders here are test orders where the Market's platform money needs it.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
// The limits of a gift have their own tests (gift-coupon-flow.spec.ts).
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
const SELLER = id<'Seller'>(0x5e1);
const PROMOTION = id<'Promotion'>(0x901);
const NOT_USABLE = { reason: 'not-usable', remaining: null };

describe('the reference of a coupon', () => {
  it('finds its coupon, whatever the case it is sent in, and nothing else does', () => {
    const coupon = id<'Coupon'>(0xabc);
    expect(couponIdOf(couponReference(coupon))).toBe(coupon);
    expect(couponIdOf('SPRING10')).toBeNull();
    expect(couponIdOf(`${couponReference(coupon)}0`)).toBeNull();
    expect(couponIdOf('COUPON-00000000-0000-0000-0000-000000000000')).toBeNull();
    // An entered text is upper-cased before it is hashed: it can never be the hashed text.
    expect(couponCodeText(coupon)).not.toBe(couponCodeText(coupon).toUpperCase());
  });
});

describe.each([['AU'], ['ZZ']] as const)('personal coupons in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const own = policy.settings(market)!;
  // As `activeSettings` gives them.
  const openTopics = new Set(taxAnswered ? PROMOTION_TAX_TOPICS : []);
  const settings = { ...own, limitsApplied: true, rules: { ...own.rules, openTopics } } as const;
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
      'coupon-flow-abcdef',
    );
  const admin = as('admin', ADMIN);
  const system = testCallContext(market, 'system', 'coupon-system-abcdef');

  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let coupons: MemoryCoupons;
  let setting: MemoryPromotionsSetting;
  let stepUp: FakeStepUp;
  let audited: { action: string; after?: unknown }[];
  let phase3: ReturnType<typeof phase3Fakes>;
  let deps: PromotionsDependencies;

  beforeEach(async () => {
    clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    coupons = new MemoryCoupons();
    setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    stepUp = new FakeStepUp(() => clock.now());
    audited = [];
    phase3 = phase3Fakes();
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
      coupons,
      savedCodes: new MemorySavedCodes(coupons.codes),
      redemptions: new MemoryRedemptions(promotions, coupons.codes),
      stepUp,
      audit: {
        record: (_context: CallContext, entry: unknown) => {
          audited.push(entry as { action: string });
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    await stored();
  });

  /** The promotion the coupons are of: 20.00 off, the platform's money, a budget of 1,000.00. */
  const stored = async (extra: Partial<PromotionRecord> = {}) => {
    const record: PromotionRecord = {
      id: PROMOTION,
      status: 'ACTIVE',
      ownerSellerId: null,
      currency,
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
      hours: null,
      giftProductId: null,
      packDate: null,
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
    if (promotions.records.has(PROMOTION)) promotions.records.set(PROMOTION, record);
    else await promotions.insert(market, record);
    return record;
  };
  const ask = (input: Partial<GrantCouponInput> = {}) =>
    giveGiftCoupon(deps, admin, {
      promotionId: PROMOTION,
      customerAccountId: OWNER,
      issueKey: 'gift-0001',
      ...input,
    });
  const given = async (input: Partial<GrantCouponInput> = {}): Promise<CouponRecord> => {
    const result = await ask(input);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.coupon!.coupon;
  };
  /** A coupon made below the use case of the admin, who gives only the platform's money. */
  const grantedFrom = async (
    promotionId: Id<'Promotion'>,
    issueKey: string,
    { amountMinor, endsAt }: Partial<GrantCouponInput> = {},
  ): Promise<CouponRecord> => {
    const granted = await grantCouponInUnit(
      deps,
      system,
      settings,
      {
        promotionId,
        customerAccountId: OWNER,
        source: 'GIFT',
        sourceRef: null,
        issueKey,
        maxUses: 1,
        amountMinor: typeof amountMinor === 'string' ? BigInt(amountMinor) : null,
        capMinor: null,
        endsAt: typeof endsAt === 'string' ? Temporal.Instant.from(endsAt) : null,
      },
      null,
    );
    if (!granted.ok) throw new Error(JSON.stringify(granted.error));
    return granted.value.coupon;
  };
  const cart = (
    coupon: CouponRecord | string | null,
    customerAccountId: Id<'Account'> | null = OWNER,
    extra: Partial<QuoteRequest> = {},
  ): QuoteRequest => ({
    lines: [
      {
        id: 'l1',
        sellerId: SELLER,
        productId: id<'Product'>(0x1001),
        unitPrice: money(5000n, currency),
        quantity: 1,
      },
    ],
    shipping: [],
    // As a customer's browser may send it.
    code:
      coupon === null || typeof coupon === 'string'
        ? coupon
        : ` ${couponReference(coupon.id).toLowerCase()} `,
    isFirstOrder: false,
    customerAccountId,
    testMode: true,
    orderCommission: money(100_000n, currency),
    ...extra,
  });
  const priced = async (request: QuoteRequest) => {
    const answer = await quote(deps, system, request, false);
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value;
  };
  const refusal = async (...args: Parameters<typeof cart>) =>
    (await priced(cart(...args))).codeRefusal;
  /** Places an order with the coupon: it holds one use. */
  const placed = async (orderId: Id<'Order'>, coupon: CouponRecord) => {
    const request = cart(coupon);
    const redeemed = await redeem(deps, system, {
      orderId,
      customerAccountId: OWNER,
      request,
      expected: summaryOf(await priced(request)),
    });
    expect(redeemed).toEqual(ok({ outcome: 'redeemed' }));
  };
  const settled = (orderId: Id<'Order'>, outcome: 'paid' | 'cancelled') => {
    if (outcome === 'paid') coupons.paid.add(orderId);
    return settleRedemptions(deps, system, { orderId, outcome });
  };
  const stateOf = async (coupon: CouponRecord) => {
    const page = await listCouponsOfCustomer(deps, admin, { customerAccountId: OWNER });
    if (!page.ok) throw new Error('list failed');
    return page.value.items.find((view) => view.coupon.id === coupon.id)?.state;
  };
  const mine = async (accountId = OWNER) => {
    const result = await listMyCoupons(deps, as('customer', accountId));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.coupons;
  };

  describe('giving one', () => {
    it('gives a coupon once per key, audited, and never the same key for another wish', async () => {
      const coupon = await given();
      expect(coupon).toMatchObject({
        customerAccountId: OWNER,
        source: 'GIFT',
        grantedByAccountId: ADMIN,
        testMode: !taxAnswered,
        maxUses: 1,
      });
      expect(coupon.codeHash).toBe(deps.codeCrypto.hash(couponCodeText(coupon.id)));
      expect((await given()).id).toBe(coupon.id);
      expect(coupons.rows.size).toBe(1);
      expect(audited.map((entry) => entry.action)).toEqual([
        'promotions.coupon.granted',
        'promotions.gift-coupon.given',
      ]);
      expect(JSON.stringify(audited, (_k, v: unknown) => String(v))).not.toContain('Secret gift');
      for (const other of [{ customerAccountId: OTHER }, { maxUses: 2 }, { amountMinor: '500' }]) {
        expect(await ask(other)).toMatchObject({
          error: { fields: [{ path: 'issueKey', code: 'taken' }] },
        });
      }
    });

    it.each([
      [{ customerAccountId: 'x' }, 'customerAccountId', 'value'],
      [{ promotionId: 'x' }, 'promotionId', 'value'],
      [{ maxUses: 0 }, 'maxUses', 'value'],
      [{ maxUses: 1001 }, 'maxUses', 'value'],
      [{ maxUses: '2' }, 'maxUses', 'value'],
      [{ amountMinor: 500 }, 'amountMinor', 'value'],
      [{ amountMinor: '0' }, 'amountMinor', 'value'],
      [{ amountMinor: '2001' }, 'amountMinor', 'too-much'],
      [{ endsAt: 'tomorrow' }, 'endsAt', 'value'],
      [{ endsAt: T0.toString() }, 'endsAt', 'past'],
      [{ issueKey: 'short' }, 'issueKey', 'value'],
      [{ issueKey: undefined }, 'issueKey', 'value'],
    ])('refuses %j', async (input, path, issue) => {
      expect(await ask(input)).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path, code: issue }] },
      });
      expect(coupons.rows.size).toBe(0);
    });

    it('needs a live batch-code promotion that is not for a group, and a customer of the Market', async () => {
      for (const extra of [
        { type: 'CART_CODE', code: 'SPRING10' },
        { status: 'PAUSED' },
        { endsAt: T0 },
        { segmentKind: 'MANUAL_GROUP', segmentGroupId: id<'CustomerGroup'>(0x99) },
      ] as Partial<PromotionRecord>[]) {
        await stored(extra);
        expect(await ask()).toEqual({ ok: false, error: { code: 'promotions.invalid-state' } });
      }
      await stored({ endsAt: T0.add(DAY) });
      expect(await ask({ endsAt: T0.add({ hours: 25 }).toString() })).toMatchObject({
        error: { fields: [{ path: 'endsAt', code: 'after-promotion' }] },
      });
      await stored({ reward: { kind: 'PERCENT', bps: 1000 } });
      expect(await ask({ amountMinor: '500' })).toMatchObject({
        error: { fields: [{ path: 'amountMinor', code: 'not-allowed' }] },
      });
      phase3.customerAccounts.answer = 'not-found';
      expect(await ask()).toMatchObject({
        error: { fields: [{ path: 'customerAccountId', code: 'not-found' }] },
      });
      phase3.customerAccounts.answer = 'unknown';
      expect(await ask()).toMatchObject({ error: { code: 'promotions.unavailable' } });
      expect(coupons.rows.size).toBe(0);
    });

    it('refuses to give platform money for real until the tax ruling is confirmed', async () => {
      await stored({ testMode: false });
      if (taxAnswered) {
        expect((await given()).testMode).toBe(false);
        return;
      }
      expect(await ask()).toEqual({ ok: false, error: { code: 'promotions.tax-ruling-pending' } });
      // Even for the system: no way in gives it.
      const terms = {
        promotionId: PROMOTION,
        customerAccountId: OWNER,
        source: 'PACK',
        sourceRef: 'pack-1',
        issueKey: 'pack-1:0001',
        maxUses: 1,
        amountMinor: null,
        capMinor: null,
        endsAt: null,
      } as const;
      expect(await grantCouponInUnit(deps, system, settings, terms, null)).toMatchObject({
        error: { code: 'promotions.tax-ruling-pending' },
      });
      expect(coupons.rows.size).toBe(0);
    });

    it('never gives one to the own customer account of the admin, nor when that cannot be told', async () => {
      phase3.customerAccounts.own = 'own';
      expect(await ask()).toEqual({ ok: false, error: { code: 'promotions.own-account' } });
      phase3.customerAccounts.own = 'unknown';
      expect(await ask()).toEqual({ ok: false, error: { code: 'promotions.unavailable' } });
      expect(coupons.rows.size).toBe(0);
    });

    it('gives a coupon of a pack to the system, each with its own key', async () => {
      const terms = {
        promotionId: PROMOTION,
        customerAccountId: OWNER,
        source: 'PACK',
        sourceRef: 'pack-1',
        maxUses: 1,
        amountMinor: null,
        capMinor: null,
        endsAt: null,
      } as const;
      for (const issueKey of ['pack-1:0001', 'pack-1:0002', 'pack-1:0002']) {
        const result = await grantCouponInUnit(
          deps,
          system,
          settings,
          { ...terms, issueKey },
          null,
        );
        expect(result).toMatchObject({ ok: true, value: { coupon: { grantedByAccountId: null } } });
      }
      expect(coupons.rows.size).toBe(2);
    });

    it('needs a fresh two-step code when one coupon can cost more than the Market allows', async () => {
      const threshold = settings.rules.platformBudgetStepUpMinor;
      await stored({
        reward: { kind: 'FIXED', amount: threshold / 2n },
        budgetMinor: threshold * 10n,
      });
      await given({ maxUses: 2 });
      expect(stepUp.spent).toHaveLength(0);
      expect(await ask({ maxUses: 3, issueKey: 'gift-0002' })).toMatchObject({
        error: { code: 'second-factor.required' },
      });
      stepUp.fresh = true;
      await given({ maxUses: 3, issueKey: 'gift-0002' });
      expect(stepUp.spent).toHaveLength(1);
      // The promotion's budget is the most any coupon can cost.
      await stored({ reward: { kind: 'FIXED', amount: threshold * 2n }, budgetMinor: threshold });
      await given({ maxUses: 5, issueKey: 'gift-0003' });
      expect(stepUp.spent).toHaveLength(1);
    });

    it('is refused for anybody but an admin, and while promotions are off', async () => {
      const input = { promotionId: PROMOTION, customerAccountId: OWNER, issueKey: 'gift-0001' };
      for (const context of [as('customer', OWNER), system]) {
        expect(await giveGiftCoupon(deps, context, input)).toMatchObject({
          error: { code: 'access.denied' },
        });
      }
      setting.row = null;
      expect(await ask()).toMatchObject({ error: { code: 'promotions.disabled' } });
    });
  });

  describe('using one', () => {
    it('takes off what the promotion says, or its own smaller amount, in the place of a code', async () => {
      const whole = await given();
      const small = await given({ issueKey: 'gift-0002', amountMinor: '700' });
      const answer = await priced(cart(whole));
      expect(answer.codeRefusal).toBeNull();
      expect(answer.discounts).toEqual([{ kind: 'code', sellerId: null, amount: 2000n }]);
      expect((await priced(cart(small))).totals.goodsDiscount).toBe(700n);
      expect((await priced(cart(null))).totals.goodsDiscount).toBe(0n);
    });

    it('is nothing for another account or for nobody: the same answer as an unknown code', async () => {
      await stored({ minSpendMinor: 9000n });
      const coupon = await given();
      expect(await refusal('NOSUCHCODE', OTHER)).toEqual(NOT_USABLE);
      expect(await refusal(coupon, OTHER)).toEqual(NOT_USABLE);
      expect(await refusal(coupon, null)).toEqual(NOT_USABLE);
      expect(await refusal(couponReference(id<'Coupon'>(0xfff)))).toEqual(NOT_USABLE);
      clock.set(T0.add({ hours: 1 }));
      await cancelCoupon(deps, admin, { couponId: coupon.id });
      expect(await refusal(coupon, OTHER)).toEqual(NOT_USABLE);
    });

    it('tells its owner the real reason, never `not-usable`, so that the try is not counted', async () => {
      await stored({ minSpendMinor: 9000n });
      const coupon = await given({ endsAt: T0.add(DAY).toString() });
      expect(await refusal(coupon)).toEqual({ reason: 'minimum-spend', remaining: 4000n });

      await stored({ status: 'PAUSED' });
      expect(await refusal(coupon)).toEqual({ reason: 'no-saving', remaining: null });
      await stored({ endsAt: T0 });
      expect(await refusal(coupon)).toEqual({ reason: 'ended', remaining: null });
      await stored();
      clock.set(T0.add(DAY));
      expect(await refusal(coupon)).toEqual({ reason: 'ended', remaining: null });

      const other = await given({ issueKey: 'gift-0002' });
      await placed(id<'Order'>(1), other);
      expect(await refusal(other)).toEqual({ reason: 'own-limit-reached', remaining: null });

      const cancelled = await given({ issueKey: 'gift-0003' });
      await cancelCoupon(deps, admin, { couponId: cancelled.id });
      expect(await refusal(cancelled)).toEqual({ reason: 'ended', remaining: null });
    });

    it('stays a test coupon when its promotion leaves test mode', async () => {
      await stored({ testMode: true });
      const coupon = await given();
      await stored({ testMode: false });
      const real = await priced(cart(coupon, OWNER, { testMode: false }));
      expect(real.codeRefusal).toEqual({ reason: 'no-saving', remaining: null });
      expect((await priced(cart(coupon))).codeRefusal).toBeNull();
      expect(await mine()).toEqual([]);
    });
  });

  describe('its states', () => {
    it('is held by an unpaid order, back when the payment fails, used once paid, and back only with a whole refusal', async () => {
      const coupon = await given({ endsAt: T0.add(DAY).toString() });
      expect(await stateOf(coupon)).toBe('ready');
      const [first, second] = [id<'Order'>(1), id<'Order'>(2)];
      await placed(first, coupon);
      expect(await stateOf(coupon)).toBe('held');
      await settled(first, 'cancelled');
      expect(await stateOf(coupon)).toBe('ready');

      await placed(second, coupon);
      await settled(second, 'paid');
      expect(await stateOf(coupon)).toBe('used');
      expect(await cancelCoupon(deps, admin, { couponId: coupon.id })).toMatchObject({
        error: { code: 'promotions.invalid-state' },
      });
      // Refused whole: back once, however often it is told, with the same end.
      await settled(second, 'cancelled');
      await settled(second, 'cancelled');
      expect(await stateOf(coupon)).toBe('ready');
      expect((await coupons.find(market, coupon.id))?.uses).toBe(0);
      clock.set(T0.add(DAY));
      expect(await stateOf(coupon)).toBe('ended');
    });

    it('says how far a coupon for several orders is, from its orders alone', async () => {
      const coupon = await given({ maxUses: 2 });
      await placed(id<'Order'>(1), coupon);
      await settled(id<'Order'>(1), 'paid');
      expect(await stateOf(coupon)).toBe('ready');
      await placed(id<'Order'>(2), coupon);
      expect(await stateOf(coupon)).toBe('held');
      await settled(id<'Order'>(1), 'cancelled');
      expect(await stateOf(coupon)).toBe('ready');
    });

    it('is cancelled once, also while promotions are off, and an order that holds it keeps it', async () => {
      const coupon = await given();
      await placed(id<'Order'>(1), coupon);
      setting.row = null;
      for (let n = 0; n < 2; n += 1) {
        expect(await cancelCoupon(deps, admin, { couponId: coupon.id })).toMatchObject({
          ok: true,
          value: { coupon: { cancelReason: 'ADMIN' }, state: 'held' },
        });
      }
      expect(audited.map((entry) => entry.action)).toEqual([
        'promotions.coupon.granted',
        'promotions.gift-coupon.given',
        'promotions.coupon.cancelled',
      ]);
      await settled(id<'Order'>(1), 'cancelled');
      expect(await stateOf(coupon)).toBe('cancelled');
      expect(await cancelCoupon(deps, admin, { couponId: id<'Coupon'>(9) })).toMatchObject({
        error: { code: 'promotions.not-found' },
      });
    });

    it('ends with the account, twice as well as once, and nobody else loses a coupon', async () => {
      const own = await given();
      const other = await given({ customerAccountId: OTHER, issueKey: 'gift-0002' });
      expect(await forgetCouponOwner(deps, system, { accountId: OWNER })).toEqual(
        ok({ coupons: 1 }),
      );
      expect(await forgetCouponOwner(deps, system, { accountId: OWNER })).toEqual(
        ok({ coupons: 0 }),
      );
      expect(coupons.rows.get(own.id)).toMatchObject({ cancelReason: 'ACCOUNT_DELETED' });
      expect(coupons.rows.get(other.id)).toMatchObject({ cancelledAt: null });
    });
  });

  describe('the lists', () => {
    it("shows the customer their own coupons' terms and no more, and none of a test", async () => {
      const coupon = await given({ amountMinor: '700', endsAt: T0.add(DAY).toString() });
      await given({ customerAccountId: OTHER, issueKey: 'gift-0002' });
      if (!taxAnswered) {
        expect(await mine()).toEqual([]);
        return;
      }
      expect(await mine()).toEqual([
        {
          id: coupon.id,
          kind: 'coupon',
          use: couponReference(coupon.id),
          code: null,
          state: 'ready',
          reward: { kind: 'FIXED', amount: 700n },
          currency,
          capMinor: null,
          minSpendMinor: null,
          endsAt: T0.add(DAY),
          maxUses: 1,
          uses: 0,
          limitedItems: false,
          sellerId: null,
        },
      ]);
      await stored({ status: 'PAUSED' });
      expect(await mine()).toEqual([]);
      await stored({ budgetMinor: 1n });
      promotions.usage.set(PROMOTION, {
        usesCount: 1,
        spentMinor: 1n,
        sellerShareMinor: 0n,
        platformShareMinor: 1n,
      });
      expect((await mine())[0]?.state).toBe('ended');
      setting.row = null;
      expect(await mine()).toEqual([]);
    });

    it('is for a customer of their own, and pages for an admin', async () => {
      const made: string[] = [];
      for (let n = 1; n <= 3; n += 1) made.push((await given({ issueKey: `gift-000${n}` })).id);
      expect(await listMyCoupons(deps, admin)).toMatchObject({ error: { code: 'access.denied' } });
      const page = async (after?: string) => {
        const result = await listCouponsOfCustomer(deps, admin, {
          customerAccountId: OWNER,
          limit: 2,
          ...(after === undefined ? {} : { after }),
        });
        if (!result.ok) throw new Error('list failed');
        return result.value;
      };
      const first = await page();
      const second = await page(first.next!);
      const listed = [...first.items, ...second.items].map((view) => view.coupon.id);
      expect(listed).toEqual([...made].reverse());
      expect(second.next).toBeNull();
      expect(
        await listCouponsOfCustomer(deps, as('customer', OWNER), { customerAccountId: OWNER }),
      ).toMatchObject({ error: { code: 'access.denied' } });
    });
  });

  describe('the Rewards page', () => {
    const OTHER_SELLER = id<'Seller'>(0x5e2);
    const FIRST: FirstOrderSettings = {
      enabled: true,
      kind: 'FIXED',
      percentBps: null,
      amountMinor: 800n,
      capMinor: null,
      minSpendMinor: 3000n,
      monthlyBudgetMinor: 100_000n,
    };
    let stores: Map<Id<'Seller'>, PublicStore>;
    let asked: (readonly Id<'Seller'>[])[];
    let firstOrder: MemoryFirstOrder;

    beforeEach(() => {
      stores = new Map([[SELLER, { name: 'Sample Bakery', slug: 'sample-bakery' }]]);
      asked = [];
      firstOrder = deps.firstOrder as MemoryFirstOrder;
      firstOrder.row = FIRST;
      phase3.orderHistory.lastOrder.set(OWNER, null);
    });

    const rewards = (context = as('customer', OWNER)) =>
      viewMyRewards(
        {
          ...deps,
          publicStores: {
            storesOf: (_context, sellerIds) => {
              asked.push(sellerIds);
              return Promise.resolve(stores);
            },
          },
        },
        context,
      );
    const read = async () => {
      const result = await rewards();
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const addCodeOf = async (extra: Partial<PromotionRecord>) => {
      await stored({
        type: 'CART_CODE',
        code: 'SPRING10',
        testMode: false,
        funding: 'SELLER',
        budgetMinor: null,
        ...extra,
      });
      expect(await saveCode(deps, as('customer', OWNER), { code: 'SPRING10' })).toMatchObject({
        value: { refusal: null },
      });
    };

    it('names the shop of a coupon of one seller, and none for several or for a shop not on show', async () => {
      await addCodeOf({ ownerSellerId: SELLER });
      expect((await read()).coupons).toMatchObject([
        { code: 'SPRING10', store: stores.get(SELLER) },
      ]);
      expect(asked).toEqual([[SELLER]]);

      await stored({
        ...promotions.records.get(PROMOTION),
        ownerSellerId: null,
        sellerIds: [SELLER],
      });
      expect((await read()).coupons[0]?.store).toEqual(stores.get(SELLER));

      await stored({
        ...promotions.records.get(PROMOTION),
        ownerSellerId: null,
        sellerIds: [SELLER, OTHER_SELLER],
      });
      expect((await read()).coupons[0]).toMatchObject({ store: null, limitedItems: true });

      await stored({ ...promotions.records.get(PROMOTION), sellerIds: [OTHER_SELLER] });
      expect((await read()).coupons[0]?.store).toBeNull();
    });

    it('tells of the first-order discount only when an order of this customer would get it', async () => {
      const there = {
        reward: { kind: 'fixed', amount: money(800n, currency) },
        cap: null,
        minSpend: money(3000n, currency),
        currency,
      };
      expect((await read()).firstOrder).toEqual(taxAnswered ? there : null);
      firstOrder.row = { ...FIRST, enabled: false };
      expect((await read()).firstOrder).toBeNull();
      firstOrder.row = { ...FIRST, monthlyBudgetMinor: 0n };
      expect((await read()).firstOrder).toBeNull();

      firstOrder.row = FIRST;
      // Somebody who had an account here and deleted it (R22) is promised nothing.
      phase3.customerAccounts.newPerson = false;
      expect((await read()).firstOrder).toBeNull();
      phase3.customerAccounts.newPerson = true;
      phase3.orderHistory.lastOrder.set(OWNER, T0);
      expect((await read()).firstOrder).toBeNull();
      phase3.orderHistory.lastOrder.delete(OWNER);
      expect((await read()).firstOrder).toBeNull();
      phase3.orderHistory.throws = true;
      expect(await read()).toMatchObject({ firstOrder: null, canAddCode: true });
    });

    it('does not promise it while an unpaid order holds it, or once the month’s money cannot pay it in full', async () => {
      const month = budgetMonthOf(deps.clock.now(), settings.timeZone);
      const taken = (
        customerAccountId: Id<'Account'>,
        budgetMonth: string,
        amount: bigint,
      ): RedemptionRecord => ({
        id: 'r1',
        orderId: 'o1',
        promotionKey: FIRST_ORDER_KEY,
        promotionId: null,
        kind: 'FIRST_ORDER',
        customerAccountId,
        codeHash: null,
        currency,
        amount,
        sellerShare: 0n,
        platformShare: amount,
        units: null,
        budgetMonth,
        status: 'RESERVED',
        releaseReason: null,
        reservedAt: T0,
        confirmedAt: null,
        releasedAt: null,
      });
      const rows = (deps.redemptions as MemoryRedemptions).rows;
      const isThere = async () => (await read()).firstOrder !== null;

      rows.push(taken(OTHER, month, 99_200n));
      expect(await isThere()).toBe(taxAnswered);
      // Less left than the 8.00 it promises.
      rows[0] = taken(OTHER, month, 99_201n);
      expect(await isThere()).toBe(false);
      rows[0] = taken(OTHER, '2020-01', 100_000n);
      expect(await isThere()).toBe(taxAnswered);
      rows[0] = taken(OWNER, '2020-01', 800n);
      expect(await isThere()).toBe(false);
    });

    it('is empty and takes no code while promotions are off, and is for customers only', async () => {
      await addCodeOf({ ownerSellerId: SELLER });
      expect((await read()).canAddCode).toBe(true);
      setting.row = null;
      expect(await read()).toEqual({ coupons: [], canAddCode: false, firstOrder: null });
      for (const context of [admin, system]) {
        expect(await rewards(context)).toMatchObject({ error: { code: 'access.denied' } });
      }
    });
  });

  describe('what the automatic emails ask', () => {
    const at = (hours: number) => T0.add({ hours });
    const SOON = { from: at(12), to: at(72) };
    const real = (extra: Partial<PromotionRecord> = {}) =>
      stored({ testMode: false, funding: 'SELLER', budgetMinor: null, ...extra });
    const owners = async (context = system, window = SOON) => {
      const result = await couponOwnersOfEnding(deps, context, {
        ...window,
        after: null,
        limit: 500,
      });
      return result.ok ? result.value.accountIds : result.error.code;
    };
    const ending = async (accountId = OWNER, context = system) => {
      const result = await endingCouponsOf(deps, context, { ...SOON, accountId });
      return result.ok ? result.value : result.error.code;
    };

    it('counts the coupons that are ready and end in the window, and names the first end', async () => {
      await real();
      await grantedFrom(PROMOTION, 'gift-0001', { endsAt: at(60).toString() });
      await grantedFrom(PROMOTION, 'gift-0002', { endsAt: at(24).toString() });
      await grantedFrom(PROMOTION, 'gift-0003', { endsAt: at(11).toString() });
      await grantedFrom(PROMOTION, 'gift-0004', { endsAt: at(72).toString() });
      await grantedFrom(PROMOTION, 'gift-0005');
      expect(await owners()).toEqual([OWNER]);
      expect(await ending()).toEqual({ count: 2, firstEndsAt: at(24) });
      expect(await ending(OTHER)).toEqual({ count: 0, firstEndsAt: null });
    });

    it('follows the end of the promotion, and says nothing of one that cannot be used', async () => {
      await real({ endsAt: at(30) });
      const coupon = await grantedFrom(PROMOTION, 'gift-0001');
      expect(await owners()).toEqual([OWNER]);
      expect(await ending()).toEqual({ count: 1, firstEndsAt: at(30) });
      await placed(id<'Order'>(0x71), coupon);
      expect(await ending()).toMatchObject({ count: 0 });
      await settled(id<'Order'>(0x71), 'cancelled');
      expect(await ending()).toMatchObject({ count: 1 });
      await real({ endsAt: at(30), status: 'PAUSED' });
      expect(await ending()).toMatchObject({ count: 0 });
    });

    it('counts an added code too', async () => {
      await real({ type: 'CART_CODE', code: 'SPRING10', endsAt: at(30) });
      expect(await saveCode(deps, as('customer', OTHER), { code: 'SPRING10' })).toMatchObject({
        value: { refusal: null },
      });
      expect(await owners()).toEqual([OTHER]);
      expect(await ending(OTHER)).toEqual({ count: 1, firstEndsAt: at(30) });
    });

    it('knows nobody and nothing while promotions are off, and answers the system only', async () => {
      await real({ endsAt: at(30) });
      await grantedFrom(PROMOTION, 'gift-0001');
      for (const context of [admin, as('customer', OWNER)]) {
        expect(await owners(context)).toBe('access.denied');
        expect(await ending(OWNER, context)).toBe('access.denied');
        expect(await firstOrderOfferOf(deps, context, { accountId: OWNER })).toMatchObject({
          error: { code: 'access.denied' },
        });
      }
      expect(await owners(system, { from: at(1), to: at(1) })).toBe('validation.failed');
      expect(await owners(system, { from: at(0), to: at(31 * 24 + 1) })).toBe('validation.failed');
      setting.row = null;
      expect(await owners()).toEqual([]);
      expect(await ending()).toEqual({ count: 0, firstEndsAt: null });
      expect(await firstOrderOfferOf(deps, system, { accountId: OWNER })).toEqual(ok(null));
    });

    it('offers the first-order discount only to one who would get it', async () => {
      (deps.firstOrder as MemoryFirstOrder).row = {
        enabled: true,
        kind: 'FIXED',
        percentBps: null,
        amountMinor: 800n,
        capMinor: null,
        minSpendMinor: 3000n,
        monthlyBudgetMinor: 100_000n,
      };
      phase3.orderHistory.lastOrder.set(OWNER, null);
      const offer = () => firstOrderOfferOf(deps, system, { accountId: OWNER });
      expect(await offer()).toEqual(
        ok(
          taxAnswered
            ? {
                reward: { kind: 'fixed', amount: money(800n, currency) },
                cap: null,
                minSpend: money(3000n, currency),
                currency,
              }
            : null,
        ),
      );
      phase3.customerAccounts.newPerson = false;
      expect(await offer()).toEqual(ok(null));
      phase3.customerAccounts.newPerson = true;
      phase3.orderHistory.lastOrder.set(OWNER, T0);
      expect(await offer()).toEqual(ok(null));
      phase3.orderHistory.lastOrder.delete(OWNER);
      expect(await offer()).toEqual(ok(null));
    });
  });

  describe('a code added to the account', () => {
    /** The seller's money, so that both Markets give it to real orders: 5.00 off. */
    const sellers = (extra: Partial<PromotionRecord> = {}) =>
      stored({
        ownerSellerId: SELLER,
        funding: 'SELLER',
        budgetMinor: null,
        testMode: false,
        reward: { kind: 'FIXED', amount: 500n },
        ...extra,
      });
    const publicCode = (extra: Partial<PromotionRecord> = {}) =>
      sellers({ type: 'CART_CODE', code: 'SPRING10', ...extra });
    const generated = async (
      text: string,
      limits = { maxUses: 1, maxUsesPerAccount: 1 },
      extra: Partial<PromotionRecord> = {},
    ) => {
      await sellers(extra);
      const batch = id<'PromotionBatch'>(0xba7c);
      const hash = deps.codeCrypto.hash(text);
      await coupons.codes.insertMany(market, PROMOTION, batch, [hash], T0, limits);
      return hash;
    };
    const add = (text: unknown, accountId = OWNER) =>
      saveCode(deps, as('customer', accountId), { code: text, clientOrigin: '203.0.113.7' });
    const added = async (text: string, accountId = OWNER) => {
      const result = await add(text, accountId);
      if (!result.ok || result.value.coupon === null) throw new Error(JSON.stringify(result));
      return result.value.coupon;
    };
    const REFUSED = ok({ coupon: null, refusal: 'not-usable' });
    const wrongTries = (accountId = OWNER) =>
      phase3.codeTries.counts.get(`discount-code:${market.marketId}:${accountId}`) ?? 0;

    it('keeps a public code in every account that adds it, once, and takes no use', async () => {
      await publicCode({ maxUsesPerCustomer: 2, minSpendMinor: 3000n });
      const first = await added(' spring10 ');
      expect(first).toMatchObject({
        kind: 'code',
        use: 'SPRING10',
        code: 'SPRING10',
        state: 'ready',
        maxUses: 2,
        uses: 0,
        minSpendMinor: 3000n,
      });
      expect((await added('SPRING10')).id).toBe(first.id);
      expect((await added('SPRING10', OTHER)).id).not.toBe(first.id);
      expect(await mine()).toEqual([first]);
      expect(promotions.usage.get(PROMOTION)?.usesCount ?? 0).toBe(0);
      expect(wrongTries()).toBe(0);
      expect((await priced(cart(first.use))).code).toBe('APPLIED');
    });

    it('ties a single-use code to one account: for everybody else it no longer exists', async () => {
      const hash = await generated('ONLYONE22');
      const own = await added('onlyone22');
      expect(own).toMatchObject({ kind: 'code', code: null, state: 'ready', maxUses: 1, uses: 0 });
      expect(own.use).toBe(`SAVED-${own.id.toUpperCase()}`);
      expect(
        JSON.stringify(await mine(), (_k, v) => (typeof v === 'bigint' ? `${v}` : (v as unknown))),
      ).not.toContain(hash);
      expect(coupons.codes.rows.get(hash)?.uses).toBe(0);

      expect(await add('ONLYONE22', OTHER)).toEqual(REFUSED);
      expect(wrongTries(OTHER)).toBe(1);
      // By its text or by the owner's reference: exactly the answer of a text nobody knows.
      const unknown = await priced(cart('NOSUCHCODE', OTHER));
      expect(unknown.codeRefusal).toEqual(NOT_USABLE);
      for (const text of ['ONLYONE22', own.use]) {
        expect(await priced(cart(text, OTHER))).toEqual(unknown);
        expect(await refusal(text, null)).toEqual(NOT_USABLE);
        expect((await priced(cart(text))).code).toBe('APPLIED');
      }
    });

    it('tells its owner the real reason, and only its owner', async () => {
      await generated('ONLYONE22', undefined, { minSpendMinor: 8000n });
      const own = await added('ONLYONE22');
      for (const text of ['ONLYONE22', own.use]) {
        expect(await refusal(text)).toEqual({ reason: 'minimum-spend', remaining: 3000n });
        expect(await refusal(text, OTHER)).toEqual(NOT_USABLE);
      }
      await sellers({ status: 'PAUSED' });
      expect(await refusal(own.use)).toEqual({ reason: 'no-saving', remaining: null });
      // Added before: still theirs, and not a wrong try.
      expect(await add('ONLYONE22')).toEqual(ok({ coupon: null, refusal: 'no-saving' }));
      expect(wrongTries()).toBe(0);
      await sellers({ endsAt: T0 });
      expect(await refusal(own.use)).toEqual({ reason: 'ended', remaining: null });
      expect((await mine())[0]?.state).toBe('ended');
    });

    it('keeps a family card good for everybody, and says when others have used it up', async () => {
      const hash = await generated('FAMILY222', { maxUses: 2, maxUsesPerAccount: 1 });
      const card = await added('FAMILY222');
      await added('FAMILY222', OTHER);
      const third = id<'Account'>(0xc3);
      expect((await priced(cart('FAMILY222', third))).code).toBe('APPLIED');
      coupons.codes.take(hash, 'order-1', OTHER);
      expect(await refusal('FAMILY222', OTHER)).toEqual({
        reason: 'own-limit-reached',
        remaining: null,
      });
      expect((await mine(OTHER))[0]).toMatchObject({ state: 'held', uses: 1, maxUses: 1 });
      expect((await mine())[0]).toMatchObject({ state: 'ready', uses: 0 });
      coupons.codes.take(hash, 'order-2', third);
      expect(await refusal(card.use)).toEqual({ reason: 'ended', remaining: null });
      expect((await mine())[0]?.state).toBe('ended');
      expect(await refusal('FAMILY222', id<'Account'>(0xc4))).toEqual(NOT_USABLE);
      expect(await add('FAMILY222', id<'Account'>(0xc4))).toEqual(REFUSED);
    });

    it('leaves the list while its promotion is outside its hours, and the cart says it saves nothing', async () => {
      await generated('ONLYONE22');
      const own = await added('ONLYONE22');
      // T0 is a Sunday at 10:00 UTC.
      const hours = { weekdays: [7], fromMinute: 11 * 60, untilMinute: 12 * 60, timeZone: 'UTC' };
      await sellers({ hours });
      expect(await mine()).toEqual([]);
      expect(await refusal(own.use)).toEqual({ reason: 'no-saving', remaining: null });
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect(await mine()).toEqual([own]);
    });

    it('tells a customer whose own order holds the code so, and counts no wrong try', async () => {
      const hash = await generated('ONLYONE22');
      coupons.codes.take(hash, 'order-1', OWNER);
      expect(await add('ONLYONE22')).toEqual(ok({ coupon: null, refusal: 'own-limit-reached' }));
      expect(wrongTries()).toBe(0);
      expect(await add('ONLYONE22', OTHER)).toEqual(REFUSED);
      expect(wrongTries(OTHER)).toBe(1);
    });

    it('adds a code of a group for its members only', async () => {
      const group = { segmentKind: 'MANUAL_GROUP', segmentGroupId: 'g-1' } as const;
      await publicCode(group);
      const isMember = jest.spyOn(phase3.groupMembership, 'isMember');
      isMember.mockResolvedValue({ known: true, value: false });
      expect(await add('SPRING10')).toEqual(REFUSED);
      isMember.mockResolvedValue({ known: false });
      expect(await add('SPRING10')).toEqual(REFUSED);
      isMember.mockRejectedValueOnce(new Error('customers unreachable'));
      expect(await add('SPRING10')).toEqual(REFUSED);
      isMember.mockResolvedValue({ known: true, value: true });
      expect(await added('SPRING10')).toMatchObject({ state: 'ready' });
    });

    it('says why a public code is refused, and nothing about a generated one', async () => {
      await publicCode({ endsAt: T0 });
      expect(await add('SPRING10')).toEqual(ok({ coupon: null, refusal: 'ended' }));
      expect(wrongTries()).toBe(0);
      await generated('ONLYONE22', undefined, { endsAt: T0 });
      expect(await add('ONLYONE22')).toEqual(REFUSED);
      // The platform's money waits for the Market's tax ruling here too; a test is never shown.
      await stored({ type: 'CART_CODE', code: 'GIFT2000', testMode: false });
      const answer = await add('GIFT2000');
      if (taxAnswered) expect(answer).toMatchObject({ value: { refusal: null } });
      else expect(answer).toEqual(REFUSED);
      await stored({ type: 'CART_CODE', code: 'TESTS2000', testMode: true });
      expect(await add('TESTS2000', OTHER)).toEqual(REFUSED);
      // The reference of a coupon or of an added code is not a code to add.
      expect(await add(couponReference(id<'Coupon'>(1)))).toEqual(REFUSED);
    });

    it('shares the limit on trying codes, and fails closed', async () => {
      await publicCode();
      for (let n = 0; n < 10; n += 1) expect(await add(`WRONG${n}`)).toEqual(REFUSED);
      expect(await add('SPRING10')).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 60 },
      });
      expect((await add('SPRING10', OTHER)).ok).toBe(true);
      phase3.codeTries.down = true;
      expect(await add('SPRING10', OTHER)).toMatchObject({
        error: { code: 'promotions.unavailable' },
      });
      phase3.codeTries.down = false;
      for (const text of ['', '  ', 'A B', 'x'.repeat(65), 7, undefined]) {
        expect(await add(text)).toMatchObject({ error: { code: 'validation.failed' } });
      }
      expect(await saveCode(deps, admin, { code: 'SPRING10' })).toMatchObject({
        error: { code: 'access.denied' },
      });
      setting.row = null;
      expect(await add('SPRING10')).toMatchObject({ error: { code: 'promotions.disabled' } });
    });

    it('leaves with its account, and a single-use code ends with it', async () => {
      await generated('ONLYONE22');
      await added('ONLYONE22');
      await publicCode();
      await added('SPRING10');
      await forgetCouponOwner(deps, system, { accountId: OWNER });
      await sellers();
      expect((await mine()).map((item) => item.code)).toEqual([null]);
      expect(await add('ONLYONE22', OTHER)).toEqual(REFUSED);
      expect(await refusal('ONLYONE22', OTHER)).toEqual(NOT_USABLE);
    });
  });

  describe('against a cart', () => {
    /** A seller's coupon promotion, whose money needs no tax ruling, and one coupon of it. */
    const sellerCoupon = async (
      n: number,
      extra: Partial<PromotionRecord> = {},
      input: Partial<GrantCouponInput> = {},
    ) => {
      const template = promotions.records.get(PROMOTION)!;
      const record: PromotionRecord = {
        ...template,
        id: id<'Promotion'>(0xa00 + n),
        ownerSellerId: SELLER,
        funding: 'SELLER',
        testMode: false,
        status: 'ACTIVE',
        reward: { kind: 'FIXED', amount: 500n },
        ...extra,
      };
      await promotions.insert(market, record);
      const coupon = await grantedFrom(record.id, `offer-${n}000`, input);
      return { use: couponReference(coupon.id), coupon, record };
    };
    const real = (extra: Partial<QuoteRequest> = {}) =>
      cart(null, OWNER, { testMode: false, ...extra });
    const offered = async (request = real(), accountId = OWNER) => {
      const result = await couponOffers(deps, as('customer', accountId), accountId, request);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };

    it('puts the biggest saving first, then the reason of each that saves nothing', async () => {
      const small = await sellerCoupon(1);
      const soon = await sellerCoupon(2, {}, { endsAt: T0.add(DAY).toString() });
      const big = await sellerCoupon(3, { reward: { kind: 'PERCENT', bps: 2000 }, capMinor: 800n });
      const minimum = await sellerCoupon(4, { minSpendMinor: 6000n });
      const elsewhere = await sellerCoupon(5, { productIds: [id<'Product'>(0x2002)] });

      const offers = await offered();

      expect(offers.map(({ use, outcome }) => [use, outcome])).toEqual([
        [big.use, { usable: true, saving: money(800n, currency) }],
        [soon.use, { usable: true, saving: money(500n, currency) }],
        [small.use, { usable: true, saving: money(500n, currency) }],
        [
          minimum.use,
          { usable: false, reason: 'minimum-spend', remaining: money(1000n, currency) },
        ],
        [elsewhere.use, { usable: false, reason: 'no-saving', remaining: null }],
      ]);
      expect(offers[0]).toMatchObject({
        reward: { kind: 'percent', bps: 2000 },
        cap: money(800n, currency),
        endsAt: null,
        timeZone: settings.timeZone,
      });
      expect(offers[1]?.endsAt).toEqual(T0.add(DAY));
      expect(offers.map((offer) => offer.limitedItems)).toEqual([false, false, false, false, true]);
      expect(JSON.stringify(offers, (_k, v: unknown) => String(v))).not.toContain('Secret gift');
    });

    it('says the saving the quote then gives, with the own amount of the coupon', async () => {
      const own = await sellerCoupon(1, {}, { amountMinor: '300' });
      const offers = await offered();
      const { totals } = await priced(real({ code: own.use }));
      expect(offers[0]?.outcome).toEqual({
        usable: true,
        saving: money(totals.goodsDiscount, currency),
      });
      expect(totals.goodsDiscount).toBe(300n);
      expect(offers[0]?.reward).toEqual({ kind: 'fixed', amount: money(300n, currency) });
    });

    it('counts only what comes off on top of the discounts the cart has without it', async () => {
      const automatic = await sellerCoupon(1);
      promotions.records.set(automatic.record.id, {
        ...automatic.record,
        type: 'CART_DISCOUNT',
        code: null,
      });
      coupons.rows.clear();
      await sellerCoupon(2);
      const alone = (await priced(real())).totals.goodsDiscount;
      expect(alone).toBe(500n);
      const [offer] = await offered();
      const together = (await priced(real({ code: offer!.use }))).totals.goodsDiscount;
      expect(offer!.outcome).toEqual({ usable: true, saving: money(together - alone, currency) });
    });

    it('shows one an unpaid order holds as held, and leaves out what is over, paused or a test', async () => {
      const held = await sellerCoupon(1);
      const request = real({ code: held.use });
      expect(
        await redeem(deps, system, {
          orderId: id<'Order'>(0x71),
          customerAccountId: OWNER,
          request,
          expected: summaryOf(await priced(request)),
        }),
      ).toEqual(ok({ outcome: 'redeemed' }));
      const cancelled = await sellerCoupon(2);
      await cancelCoupon(deps, admin, { couponId: cancelled.coupon.id });
      await sellerCoupon(3, {}, { endsAt: T0.add({ hours: 1 }).toString() });
      const paused = await sellerCoupon(4);
      promotions.records.set(paused.record.id, { ...paused.record, status: 'PAUSED' });
      const test = await sellerCoupon(5, { testMode: true });
      promotions.records.set(test.record.id, { ...test.record, testMode: false });
      clock.set(T0.add({ hours: 2 }));

      expect((await offered()).map(({ use, outcome }) => [use, outcome])).toEqual([
        [held.use, { usable: false, reason: 'held', remaining: null }],
      ]);
      await settled(id<'Order'>(0x71), 'cancelled');
      expect((await offered())[0]?.outcome).toMatchObject({ usable: true });
    });

    it('says so when the customer has used the promotion as often as each may', async () => {
      const first = await sellerCoupon(1, { maxUsesPerCustomer: 1 });
      const second = await grantedFrom(first.record.id, 'offer-1001');
      const request = real({ code: first.use });
      await redeem(deps, system, {
        orderId: id<'Order'>(0x71),
        customerAccountId: OWNER,
        request,
        expected: summaryOf(await priced(request)),
      });
      const offers = await offered();
      expect(offers.find((offer) => offer.use === couponReference(second.id))?.outcome).toEqual({
        usable: false,
        reason: 'own-limit-reached',
        remaining: null,
      });
    });

    it('prices two coupons of one promotion each with its own amount', async () => {
      const { record } = await sellerCoupon(1, {}, { amountMinor: '300' });
      await grantedFrom(record.id, 'offer-1001', { amountMinor: '450' });
      expect((await offered()).map((offer) => offer.outcome)).toEqual([
        { usable: true, saving: money(450n, currency) },
        { usable: true, saving: money(300n, currency) },
      ]);
    });

    it('answers at most 50, those that end first', async () => {
      const { record } = await sellerCoupon(1);
      for (let n = 1; n <= MAX_COUPON_OFFERS; n += 1) {
        await grantedFrom(record.id, `offer-many-${n}`, { endsAt: T0.add(DAY).toString() });
      }
      const offers = await offered();
      expect(offers).toHaveLength(MAX_COUPON_OFFERS);
      // The one without an end is the one left out.
      expect(offers.every((offer) => offer.endsAt !== null)).toBe(true);
    });

    it('offers the codes added to the account too: a public one by its text, else a reference', async () => {
      const spring = await sellerCoupon(1);
      promotions.records.set(spring.record.id, {
        ...spring.record,
        type: 'CART_CODE',
        code: 'SPRING10',
      });
      const batch = await sellerCoupon(2, { reward: { kind: 'FIXED', amount: 700n } });
      coupons.rows.clear();
      const limits = { maxUses: 1, maxUsesPerAccount: 1 };
      const hash = deps.codeCrypto.hash('ONLYONE22');
      await coupons.codes.insertMany(
        market,
        batch.record.id,
        id<'PromotionBatch'>(0xba7c),
        [hash],
        T0,
        limits,
      );
      for (const code of ['SPRING10', 'ONLYONE22']) {
        expect(await saveCode(deps, as('customer', OWNER), { code })).toMatchObject({
          value: { refusal: null },
        });
      }
      const offers = await offered();
      expect(offers.map(({ code, outcome }) => [code, outcome])).toEqual([
        [null, { usable: true, saving: money(700n, currency) }],
        ['SPRING10', { usable: true, saving: money(500n, currency) }],
      ]);
      expect(offers[0]?.use).toMatch(/^SAVED-/);
      expect(offers[1]?.use).toBe('SPRING10');
      for (const offer of offers) {
        const { totals } = await priced(real({ code: offer.use }));
        expect(offer.outcome).toEqual({
          usable: true,
          saving: money(totals.goodsDiscount, currency),
        });
      }
    });

    it('follows the group, the hours and the family card of an added code, as the cart does', async () => {
      const group = await sellerCoupon(1);
      coupons.rows.clear();
      const spring = (extra: Partial<PromotionRecord>) =>
        promotions.records.set(group.record.id, {
          ...group.record,
          type: 'CART_CODE',
          code: 'SPRING10',
          ...extra,
        });
      spring({ segmentKind: 'MANUAL_GROUP', segmentGroupId: 'g-1' });
      const isMember = jest.spyOn(phase3.groupMembership, 'isMember');
      isMember.mockResolvedValue({ known: true, value: true });
      await saveCode(deps, as('customer', OWNER), { code: 'SPRING10' });
      expect((await offered())[0]?.outcome).toMatchObject({ usable: true });
      // Out of the group: the cart answers `not-usable`, and the list has nothing to say.
      isMember.mockResolvedValue({ known: true, value: false });
      expect(await offered()).toEqual([]);

      // T0 is a Sunday at 10:00 UTC.
      spring({ hours: { weekdays: [7], fromMinute: 660, untilMinute: 720, timeZone: 'UTC' } });
      expect(await offered()).toEqual([]);

      const family = await sellerCoupon(2);
      coupons.rows.clear();
      const hash = deps.codeCrypto.hash('FAMILY222');
      const batch = id<'PromotionBatch'>(0xba7c);
      const limits = { maxUses: 2, maxUsesPerAccount: 1 };
      await coupons.codes.insertMany(market, family.record.id, batch, [hash], T0, limits);
      await saveCode(deps, as('customer', OWNER), { code: 'FAMILY222' });
      expect((await offered())[0]?.outcome).toMatchObject({ usable: true });
      coupons.codes.take(hash, 'order-1', OWNER);
      expect((await offered())[0]?.outcome).toMatchObject({ usable: false, reason: 'held' });
    });

    it('says so when the budget of the promotion is gone', async () => {
      const { record } = await sellerCoupon(1, { budgetMinor: 1000n });
      promotions.usage.set(record.id, {
        usesCount: 2,
        spentMinor: 1000n,
        sellerShareMinor: 1000n,
        platformShareMinor: 0n,
      });
      expect((await offered())[0]?.outcome).toMatchObject({ usable: false, reason: 'ended' });
    });

    it('never shows the coupon of somebody else, and nothing while promotions are off', async () => {
      await sellerCoupon(1);
      expect(await offered(real({ customerAccountId: OTHER }), OTHER)).toEqual([]);
      setting.row = null;
      expect(await offered()).toEqual([]);
    });

    it('needs the customer of the session, their own cart and a real order', async () => {
      const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
      const useCase = new ListCouponOffers(gate, deps);
      await sellerCoupon(1);
      expect(await useCase.execute(as('customer', OWNER), real())).toMatchObject({ ok: true });
      for (const context of [admin, system, as('customer', OTHER)]) {
        expect(await useCase.execute(context, real())).toMatchObject({
          error: { code: 'access.denied' },
        });
      }
      expect(await useCase.execute(as('customer', OWNER), cart(null))).toMatchObject({
        error: { code: 'validation.failed' },
      });
    });
  });
});
