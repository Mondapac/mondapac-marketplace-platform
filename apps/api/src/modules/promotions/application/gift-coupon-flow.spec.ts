import { policyOf } from '../../../../test/support/promotions-fakes';
import { Logger } from '@nestjs/common';
import { money, parseId, Temporal } from '@mondapac/shared-kernel';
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
  everyTaxTopicOpen,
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
import { couponReference } from '../domain/coupon';
import type { PromotionRecord } from '../domain/promotion';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { pendingGiftsBody } from '../presentation/admin-gift-coupons.dto';
import { giveApology } from './apology-flow';
import { cancelCoupon, forgetCouponOwner } from './coupon-flow';
import {
  approveGiftCoupon,
  declineGiftCoupon,
  giveGiftCoupon,
  listPendingGiftCoupons,
  viewCouponOptions,
  type GiveGiftCouponInput,
} from './gift-coupon-flow';
import type { CouponListDependencies } from './promotions-dependencies';
import { quote } from './quote-flow';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// The limits of a gift coupon in both Market fixtures (AU: 20.00 a customer and 200.00 an admin a
// month; ZZ: 30.00 and 50.00). What a personal coupon does once it is given is in
// coupon-flow.spec.ts; the limits under a race are in the database test.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const DAY = { hours: 24 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const OWNER = id<'Account'>(0xc1);
const SECOND = id<'Account'>(0xae);
const THIRD_CUSTOMER = id<'Account'>(0xc3);
const ORDER = id<'Order'>(0x0a01);
const PROMOTION = id<'Promotion'>(0x901);

describe.each([['AU'], ['ZZ']] as const)('gift coupon limits in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const settings = policy.settings(market)!;
  const { currency } = settings;
  const { perCustomerMonthlyMinor, monthlyPerStaffMinor } = settings.giftLimits!;
  const as = (population: 'admin' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x64),
        sellerId: null,
      }),
      'gift-flow-abcdef',
    );
  const admin = as('admin', ADMIN);
  const second = as('admin', SECOND);
  const system = testCallContext(market, 'system', 'gift-system-abcdef');

  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let coupons: MemoryCoupons;
  let setting: MemoryPromotionsSetting;
  let stepUp: FakeStepUp;
  let seesCustomers = true;
  let audited: { action: string; after?: unknown }[];
  let phase3: ReturnType<typeof phase3Fakes>;
  let deps: CouponListDependencies;

  beforeEach(async () => {
    clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    stepUp = new FakeStepUp(() => clock.now());
    audited = [];
    seesCustomers = true;
    phase3 = phase3Fakes();
    coupons = phase3.coupons;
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
      audit: {
        record: (_context: CallContext, entry: unknown) => {
          audited.push(entry as { action: string });
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      manageProbe: { execute: () => Promise.resolve({ ok: false }) },
      customerDataProbe: { execute: () => Promise.resolve({ ok: seesCustomers }) },
    } as unknown as CouponListDependencies;
    orders([ORDER]);
    await stored();
  });

  const orders = (ids: readonly Id<'Order'>[], paid = true) => {
    for (const one of ids) {
      phase3.apologyOrders.orders.set(one, { customerAccountId: OWNER, paid });
    }
  };
  /** The promotion the coupons are of: 100.00 off, the platform's money. */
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
      name: 'Gift coupons',
      funding: 'PLATFORM',
      platformSplitBps: null,
      combinable: true,
      code: null,
      startsAt: T0.subtract(DAY),
      endsAt: null,
      testMode: !taxAnswered,
      specialCampaign: false,
      reward: { kind: 'FIXED', amount: 10_000n },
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
  const ask = (input: Partial<GiveGiftCouponInput> = {}, context = admin) =>
    giveGiftCoupon(deps, context, {
      customerAccountId: OWNER,
      promotionId: PROMOTION,
      amountMinor: String(perCustomerMonthlyMinor),
      issueKey: 'gift-0001',
      ...input,
    });
  const given = async (input: Partial<GiveGiftCouponInput> = {}, context = admin) => {
    const result = await ask(input, context);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const over = {
    amountMinor: String(perCustomerMonthlyMinor + 1n),
    note: 'Prize of the spring draw',
  };
  const waiting = async () => (await given(over)).gift;
  const approve = (giftId: string, context = second) =>
    approveGiftCoupon(deps, context, { giftId });
  const actions = () => audited.map((entry) => entry.action);
  /** What the coupon takes off a cart of 500.00 now. */
  const takesOff = async (couponId: Id<'Coupon'>) => {
    const answer = await quote(
      deps,
      system,
      {
        lines: [
          {
            id: 'l1',
            sellerId: id<'Seller'>(0x5e1),
            productId: id<'Product'>(0x1001),
            unitPrice: money(50_000n, currency),
            quantity: 1,
          },
        ],
        shipping: [],
        code: couponReference(couponId),
        isFirstOrder: false,
        customerAccountId: OWNER,
        testMode: true,
        orderCommission: money(1_000_000n, currency),
      },
      false,
    );
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value.totals.goodsDiscount;
  };

  describe('within the limits', () => {
    it('gives the coupon at once, with its worth fixed, audited without the note', async () => {
      const { gift, coupon } = await given({ note: 'For Sara' });
      expect(gift).toMatchObject({
        status: 'GIVEN',
        overLimit: null,
        valueMinor: perCustomerMonthlyMinor,
        couponId: coupon!.coupon.id,
      });
      expect(coupon!.coupon).toMatchObject({
        source: 'GIFT',
        customerAccountId: OWNER,
        amountMinor: perCustomerMonthlyMinor,
        capMinor: null,
        grantedByAccountId: ADMIN,
      });
      expect(actions()).toEqual(['promotions.coupon.granted', 'promotions.gift-coupon.given']);
      expect(JSON.stringify(audited, (_k, v: unknown) => String(v))).not.toContain('Sara');
    });

    it('answers the same key with the same coupon, and never another wish or admin', async () => {
      const first = await given();
      expect((await given()).coupon!.coupon.id).toBe(first.coupon!.coupon.id);
      expect(coupons.rows.size).toBe(1);
      expect(audited).toHaveLength(2);
      const taken = { error: { fields: [{ path: 'issueKey', code: 'taken' }] } };
      for (const other of [{ amountMinor: '1' }, { maxUses: 2 }, { note: 'Another' }]) {
        expect(await ask(other)).toMatchObject(taken);
      }
      expect(await ask({}, second)).toMatchObject(taken);
    });
  });

  describe('what a gift is worth', () => {
    it.each([
      ['every use of its own amount', {}, { amountMinor: '100', maxUses: 3 }, 300n],
      [
        'the amount of the promotion when none is named',
        { reward: { kind: 'FIXED', amount: 700n } },
        { amountMinor: undefined, maxUses: 2 },
        1400n,
      ],
      [
        'every use at the cap of a percentage',
        { reward: { kind: 'PERCENT', bps: 1000 }, capMinor: 400n },
        { amountMinor: undefined, maxUses: 2 },
        800n,
      ],
      [
        'the whole budget for each use of a percentage without a cap',
        { reward: { kind: 'PERCENT', bps: 1000 }, budgetMinor: 900n },
        { amountMinor: undefined, maxUses: 2 },
        1800n,
      ],
    ] as const)('is %s', async (_label, extra, wish, value) => {
      await stored(extra);
      expect((await given(wish)).gift).toMatchObject({ status: 'GIVEN', valueMinor: value });
    });

    it('needs a promotion of the platform, in the currency of the Market, that bounds one use', async () => {
      for (const extra of [
        { ownerSellerId: id<'Seller'>(0x5e1), funding: 'SELLER' },
        { currency: 'XTS' },
        { reward: { kind: 'PERCENT', bps: 1000 } },
      ] as Partial<PromotionRecord>[]) {
        await stored(extra);
        expect(await ask({ amountMinor: undefined })).toEqual({
          ok: false,
          error: { code: 'promotions.invalid-state' },
        });
      }
      expect(phase3.gifts.rows.size).toBe(0);
    });

    it('does not grow when the promotion is edited after the coupon was given', async () => {
      await stored({ reward: { kind: 'FIXED', amount: 700n } });
      const fixed = (await given({ amountMinor: undefined })).coupon!.coupon.id;
      await stored({ reward: { kind: 'FIXED', amount: 40_000n } });
      expect(await takesOff(fixed)).toBe(700n);

      await stored({ reward: { kind: 'PERCENT', bps: 1000 }, capMinor: 400n });
      const percent = (await given({ amountMinor: undefined, issueKey: 'gift-0002' })).coupon!;
      await stored({ reward: { kind: 'PERCENT', bps: 9000 }, capMinor: null });
      expect(await takesOff(percent.coupon.id)).toBe(400n);
      // A smaller cap is still the promotion's to set.
      await stored({ reward: { kind: 'PERCENT', bps: 9000 }, capMinor: 300n });
      expect(await takesOff(percent.coupon.id)).toBe(300n);
    });
  });

  describe('above a limit', () => {
    it("counts one customer's calendar month over every admin, and waits with no coupon", async () => {
      await given({ amountMinor: '100' });
      const small = { amountMinor: String(perCustomerMonthlyMinor - 99n), note: 'A second gift' };
      const { gift, coupon } = await given({ ...small, issueKey: 'gift-0002' }, second);
      expect(gift).toMatchObject({ status: 'PENDING', overLimit: 'CUSTOMER', couponId: null });
      expect(coupon).toBeNull();
      expect(coupons.rows.size).toBe(1);
      expect(actions().at(-1)).toBe('promotions.gift-coupon.requested');
      // Another customer, and the next month, start from zero.
      const other = { customerAccountId: THIRD_CUSTOMER, issueKey: 'gift-0003' };
      expect((await given(other)).gift.status).toBe('GIVEN');
      clock.advance(Temporal.Duration.from({ hours: 24 * 31 }));
      expect((await given({ issueKey: 'gift-0004' })).gift.status).toBe('GIVEN');
    });

    it("counts one admin's month together with the apologies they gave", async () => {
      const { perOrderMinor } = settings.apologyLimits!;
      const apology = await giveApology(deps, admin, {
        customerAccountId: OWNER,
        orderId: ORDER,
        promotionId: PROMOTION,
        amountMinor: String(perOrderMinor),
        reason: 'LATE_DELIVERY',
        issueKey: 'sorry-0001',
      });
      expect(apology).toMatchObject({ value: { apology: { status: 'GIVEN' } } });
      let left = monthlyPerStaffMinor - perOrderMinor;
      for (let n = 0; left > 0n; n += 1) {
        const amount = left < perCustomerMonthlyMinor ? left : perCustomerMonthlyMinor;
        const { gift } = await given({
          customerAccountId: id<'Account'>(0xd00 + n),
          amountMinor: String(amount),
          issueKey: `month-000${n}`,
        });
        expect(gift.status).toBe('GIVEN');
        left -= amount;
      }
      const last = { customerAccountId: THIRD_CUSTOMER, amountMinor: '1', note: 'One more' };
      expect((await given({ ...last, issueKey: 'month-over' })).gift).toMatchObject({
        status: 'PENDING',
        overLimit: 'MONTH',
      });
      expect((await given({ ...last, issueKey: 'month-second' }, second)).gift.status).toBe(
        'GIVEN',
      );
      // And an apology of this admin counts the gifts.
      phase3.apologyOrders.orders.set(id<'Order'>(0x0a02), {
        customerAccountId: OWNER,
        paid: true,
      });
      expect(
        await giveApology(deps, admin, {
          customerAccountId: OWNER,
          orderId: id<'Order'>(0x0a02),
          promotionId: PROMOTION,
          amountMinor: '1',
          reason: 'LATE_DELIVERY',
          issueKey: 'sorry-0002',
        }),
      ).toMatchObject({ value: { apology: { status: 'PENDING', overLimit: 'MONTH' } } });
    });

    it('needs a note, so that whoever decides knows what it is for', async () => {
      expect(await ask({ ...over, note: '  ' })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] },
      });
      expect(phase3.gifts.rows.size).toBe(0);
    });

    it('frees the amount of a declined one and of a coupon cancelled before its use', async () => {
      const { coupon } = await given();
      await cancelCoupon(deps, admin, { couponId: coupon!.coupon.id });
      const request = (await given({ ...over, issueKey: 'gift-0002' })).gift;
      const one = { amountMinor: '1', note: 'Small' };
      // A waiting one counts, so the limit is not passed in small parts.
      const small = (await given({ ...one, issueKey: 'gift-0003' })).gift;
      expect(small.status).toBe('PENDING');
      for (const { id: giftId } of [request, small]) {
        await declineGiftCoupon(deps, second, { giftId, reason: 'NOT_JUSTIFIED' });
      }
      expect((await given({ issueKey: 'gift-0004' })).gift.status).toBe('GIVEN');
    });

    it('is approved by a different admin with a fresh code, once', async () => {
      const gift = await waiting();
      stepUp.fresh = true;
      expect(await approve(gift.id, admin)).toMatchObject({
        error: { code: 'promotions.approver-is-requester' },
      });
      expect(stepUp.spent).toHaveLength(0);
      stepUp.fresh = false;
      expect(await approve(gift.id)).toMatchObject({ error: { code: 'second-factor.required' } });
      expect(coupons.rows.size).toBe(0);
      stepUp.fresh = true;
      expect(await approve(gift.id)).toMatchObject({
        ok: true,
        value: {
          gift: { status: 'APPROVED', decidedBy: SECOND },
          coupon: {
            coupon: { grantedByAccountId: ADMIN, amountMinor: perCustomerMonthlyMinor + 1n },
          },
        },
      });
      expect(actions().at(-1)).toBe('promotions.gift-coupon.approved');
      stepUp.fresh = true;
      expect(await approve(gift.id)).toMatchObject({
        error: { code: 'promotions.gift-coupon-decided' },
      });
      expect(coupons.rows.size).toBe(1);
      // The requester's own form, sent again, now shows the coupon.
      expect((await given(over)).coupon).not.toBeNull();
    });

    it('is approved for what was asked for, whatever the promotion says by then', async () => {
      await stored({ reward: { kind: 'PERCENT', bps: 1000 }, capMinor: 5000n });
      const { gift } = await given({ amountMinor: undefined, note: 'A percentage' });
      expect(gift).toMatchObject({ status: 'PENDING', valueMinor: 5000n });
      await stored({ reward: { kind: 'PERCENT', bps: 9000 }, capMinor: 40_000n });
      stepUp.fresh = true;
      const done = await approve(gift.id);
      if (!done.ok) throw new Error(JSON.stringify(done.error));
      expect(await takesOff(done.value.coupon!.coupon.id)).toBe(5000n);
    });

    it('takes a code for this one coupon and its amount, and says which', async () => {
      const gift = await waiting();
      const subject = `gift:${gift.id}:${String(gift.valueMinor)}`;
      const actionKey = 'promotions.coupon.approve';
      expect(await approve(gift.id)).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey, subject },
      });
      stepUp.fresh = true;
      expect(await approve(gift.id)).toMatchObject({ ok: true });
      expect([stepUp.spent, stepUp.subjects]).toEqual([[actionKey], [subject]]);
    });

    it('waits for two admins who are not new, and spends no code before', async () => {
      const gift = await waiting();
      stepUp.fresh = true;
      const { settledAdmins } = phase3;
      settledAdmins.fresh.add(SECOND);
      expect(await approve(gift.id)).toEqual({
        ok: false,
        error: { code: 'promotions.approver-not-settled' },
      });
      settledAdmins.fresh.clear();
      settledAdmins.fresh.add(ADMIN);
      expect(await approve(gift.id)).toEqual({
        ok: false,
        error: { code: 'promotions.requester-not-settled' },
      });
      settledAdmins.down = true;
      expect(await approve(gift.id)).toEqual({
        ok: false,
        error: { code: 'promotions.unavailable' },
      });
      expect(stepUp.spent).toHaveLength(0);
      expect(coupons.rows.size).toBe(0);
      // Declining gives nothing, so it waits for nobody.
      expect(
        await declineGiftCoupon(deps, second, { giftId: gift.id, reason: 'NOT_JUSTIFIED' }),
      ).toMatchObject({ ok: true });
    });

    it('checks the promotion and the customer again before the code is spent', async () => {
      const gift = await waiting();
      stepUp.fresh = true;
      for (const extra of [
        { status: 'PAUSED' },
        // It takes less off now than what was asked for.
        { reward: { kind: 'FIXED', amount: 1n } },
        { reward: { kind: 'PERCENT', bps: 1000 } },
      ] as Partial<PromotionRecord>[]) {
        await stored(extra);
        expect(await approve(gift.id)).toEqual({
          ok: false,
          error: { code: 'promotions.invalid-state' },
        });
      }
      await stored();
      phase3.customerAccounts.own = 'own';
      expect(await approve(gift.id)).toMatchObject({ error: { code: 'promotions.own-account' } });
      phase3.customerAccounts.own = 'unknown';
      expect(await approve(gift.id)).toMatchObject({ error: { code: 'promotions.unavailable' } });
      expect(stepUp.spent).toHaveLength(0);
      expect(coupons.rows.size).toBe(0);
    });

    it('is approved only by an admin who may see whose it is, and declined without that', async () => {
      const gift = await waiting();
      seesCustomers = false;
      expect(await approve(gift.id)).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(stepUp.spent).toHaveLength(0);
      expect(coupons.rows.size).toBe(0);
      const declined = await declineGiftCoupon(deps, second, {
        giftId: gift.id,
        reason: 'DUPLICATE',
      });
      expect(declined).toMatchObject({ value: { gift: { status: 'DECLINED' } } });
    });

    it('is declined by a different admin with a reason', async () => {
      const { id: giftId } = await waiting();
      const decline = (reason: unknown, context = second) =>
        declineGiftCoupon(deps, context, { giftId, reason });
      expect(await decline('WRONG_ORDER')).toMatchObject({
        error: { fields: [{ path: 'reason', code: 'value' }] },
      });
      expect(await decline('DUPLICATE', admin)).toMatchObject({
        error: { code: 'promotions.approver-is-requester' },
      });
      expect(await decline('WRONG_CUSTOMER')).toMatchObject({
        value: { gift: { status: 'DECLINED', declineReason: 'WRONG_CUSTOMER' }, coupon: null },
      });
      expect(await decline('DUPLICATE')).toMatchObject({
        error: { code: 'promotions.gift-coupon-decided' },
      });
      expect(coupons.rows.size).toBe(0);
    });

    it('is listed for the second admin until it is decided, or the account is deleted', async () => {
      await given(over);
      const listed = async (context = second) => {
        const result = await listPendingGiftCoupons(deps, context);
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        return result.value;
      };
      expect(await listed()).toMatchObject({
        total: 1,
        items: [{ promotionName: 'Gift coupons', isOwnRequest: false }],
      });
      expect((await listed(admin)).items[0]?.isOwnRequest).toBe(true);
      for (const seen of [false, true]) {
        seesCustomers = seen;
        const [one] = pendingGiftsBody(await listed()).items;
        expect(one?.customerAccountId).toBe(seen ? OWNER : null);
      }
      await forgetCouponOwner(deps, system, { accountId: OWNER });
      expect(await listed()).toEqual({ total: 0, items: [], seesCustomers: true });
      expect([...phase3.gifts.rows.values()]).toMatchObject([{ status: 'CLOSED', note: null }]);
    });
  });

  describe('for an account that is deleted meanwhile', () => {
    const gone = { error: { fields: [{ path: 'customerAccountId', code: 'not-found' }] } };
    const then = (after: 'gone' | 'unknown') => {
      if (after === 'gone') phase3.customerAccounts.erased.add(OWNER);
      else phase3.customerAccounts.down = true;
    };

    it('leaves no open coupon and no note', async () => {
      then('gone');
      expect(await ask({ note: 'For Sara' })).toMatchObject(gone);
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([true]);
      expect([...phase3.gifts.rows.values()]).toMatchObject([{ status: 'GIVEN', note: null }]);
    });

    it('closes the one that waits for a second admin', async () => {
      then('gone');
      expect(await ask(over)).toMatchObject(gone);
      expect(coupons.rows.size).toBe(0);
      expect([...phase3.gifts.rows.values()]).toMatchObject([{ status: 'CLOSED', note: null }]);
    });

    it('ends the coupon of one that was approved', async () => {
      const one = await waiting();
      stepUp.fresh = true;
      then('gone');
      expect(await approveGiftCoupon(deps, second, { giftId: one.id })).toMatchObject(gone);
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([true]);
    });

    it('keeps everything of an account that was only closed: it can be opened again', async () => {
      jest
        .spyOn(phase3.customerAccounts, 'isActiveCustomer')
        .mockResolvedValue('not-found')
        .mockResolvedValueOnce('active');
      expect(await ask({ note: 'For Sara' })).toMatchObject({ ok: true });
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([false]);
    });

    it('logs a clean-up that fails, and still says the customer is gone', async () => {
      then('gone');
      jest.spyOn(coupons, 'cancelAllOf').mockRejectedValue(new Error('database down'));
      const logged = jest.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
      expect(await ask({ note: 'For Sara' })).toMatchObject(gone);
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ msg: 'promotions.coupon.owner-not-forgotten' }),
      );
      logged.mockRestore();
    });

    it('keeps the coupon when the account cannot be read afterwards', async () => {
      then('unknown');
      expect(await ask({ note: 'For Sara' })).toMatchObject({ ok: true });
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([false]);
    });
  });

  it('is refused for anybody but an admin, and in a Market without gift limits', async () => {
    const customer = as('customer', OWNER);
    const denied = { error: { code: 'access.denied' } };
    for (const context of [customer, system]) {
      expect(await ask({}, context)).toMatchObject(denied);
      expect(await approve(ORDER, context)).toMatchObject(denied);
      expect(await listPendingGiftCoupons(deps, context)).toMatchObject(denied);
      expect(await viewCouponOptions(deps, context)).toMatchObject(denied);
    }
    deps = {
      ...deps,
      policy: policyOf((m) => ({ ...policy.settings(m)!, giftLimits: null }), everyTaxTopicOpen),
    };
    for (const answer of [await ask(), await viewCouponOptions(deps, admin)]) {
      expect(answer).toMatchObject({ error: { code: 'promotions.unavailable' } });
    }
    expect(coupons.rows.size).toBe(0);
  });

  it('offers the promotions it can be given from, with the limits and what is used', async () => {
    await given({ amountMinor: '300' });
    expect(await viewCouponOptions(deps, admin)).toMatchObject({
      value: {
        currency,
        limits: { perCustomerMonthlyMinor, monthlyPerStaffMinor },
        usedInMonthMinor: 300n,
        promotions: [{ id: PROMOTION }],
      },
    });
    await stored({ reward: { kind: 'PERCENT', bps: 1000 }, capMinor: 400n });
    expect(await viewCouponOptions(deps, admin)).toMatchObject({
      value: { promotions: [{ perUseMinor: 400n }] },
    });
    await stored({ reward: { kind: 'PERCENT', bps: 1000 } });
    expect(await viewCouponOptions(deps, admin)).toMatchObject({ value: { promotions: [] } });
  });
});
