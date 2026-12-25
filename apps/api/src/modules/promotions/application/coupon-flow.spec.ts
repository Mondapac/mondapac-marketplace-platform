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
  MemoryThresholds,
  phase3Fakes,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { QuoteRequest } from '../contracts/promotions.facade';
import { couponCodeText, couponIdOf, couponReference, type CouponRecord } from '../domain/coupon';
import type { PromotionRecord } from '../domain/promotion';
import { summaryOf } from '../domain/redemption';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import {
  cancelCoupon,
  forgetCouponOwner,
  grantCoupon,
  grantCouponInUnit,
  listCouponsOfCustomer,
  listMyCoupons,
  type GrantCouponInput,
} from './coupon-flow';
import type { PromotionsDependencies } from './promotions-dependencies';
import { quote } from './quote-flow';
import { redeem, settleRedemptions } from './redemption-flow';

// Personal coupons in both Market fixtures (AU: tax ruling open; ZZ: confirmed): who may be given
// one, what its owner and everybody else are told, and its states. The races are in the database
// test. Orders here are test orders where the Market's platform money needs it.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigPromotionsPolicy(markets);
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
  const settings = policy.settings(market)!;
  const { currency } = settings;
  const { gstRulingConfirmed } = settings.rules;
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
      sellerCommission: new FakeSellerCommission(),
      sellerCatalogue: new FakeSellerCatalogue(),
      ...phase3,
      coupons,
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
      endsAt: null,
      testMode: !gstRulingConfirmed,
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
    grantCoupon(deps, admin, {
      promotionId: PROMOTION,
      customerAccountId: OWNER,
      issueKey: 'gift-0001',
      ...input,
    });
  const given = async (input: Partial<GrantCouponInput> = {}): Promise<CouponRecord> => {
    const result = await ask(input);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.coupon;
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
        testMode: !gstRulingConfirmed,
        maxUses: 1,
      });
      expect(coupon.codeHash).toBe(deps.codeCrypto.hash(couponCodeText(coupon.id)));
      expect((await given()).id).toBe(coupon.id);
      expect(coupons.rows.size).toBe(1);
      expect(audited.map((entry) => entry.action)).toEqual(['promotions.coupon.granted']);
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
      if (gstRulingConfirmed) {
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
        endsAt: null,
      } as const;
      expect(await grantCouponInUnit(deps, system, settings, terms, null)).toMatchObject({
        error: { code: 'promotions.tax-ruling-pending' },
      });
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
        expect(await grantCoupon(deps, context, input)).toMatchObject({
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
      if (!gstRulingConfirmed) {
        expect(await mine()).toEqual([]);
        return;
      }
      expect(await mine()).toEqual([
        {
          id: coupon.id,
          use: couponReference(coupon.id),
          state: 'ready',
          reward: { kind: 'FIXED', amount: 700n },
          currency,
          capMinor: null,
          minSpendMinor: null,
          endsAt: T0.add(DAY),
          maxUses: 1,
          uses: 0,
          limitedItems: false,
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
      for (let n = 1; n <= 3; n += 1) await given({ issueKey: `gift-000${n}` });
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
      const keys = [...first.items, ...second.items].map((view) => view.coupon.issueKey);
      expect(keys).toEqual(['gift-0003', 'gift-0002', 'gift-0001']);
      expect(second.next).toBeNull();
      expect(
        await listCouponsOfCustomer(deps, as('customer', OWNER), { customerAccountId: OWNER }),
      ).toMatchObject({ error: { code: 'access.denied' } });
    });
  });
});
