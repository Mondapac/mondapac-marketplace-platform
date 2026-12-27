import { Logger } from '@nestjs/common';
import { parseId, Temporal } from '@mondapac/shared-kernel';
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
import type { PromotionRecord } from '../domain/promotion';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import {
  approveApology,
  declineApology,
  giveApology,
  listPendingApologies,
  viewApologyOptions,
  type GiveApologyInput,
} from './apology-flow';
import { pendingApologiesBody } from '../presentation/admin-apology-coupons.dto';
import { cancelCoupon, forgetCouponOwner } from './coupon-flow';
import { viewCouponOptions } from './gift-coupon-flow';
import type { CouponListDependencies } from './promotions-dependencies';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// Apology coupons in both Market fixtures, each with its own limits (AU: 20.00 an order and 200.00
// a month; ZZ: 15.00 and 50.00). The limits under a race are in the database test.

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
const ORDER = id<'Order'>(0x0a01);
const PROMOTION = id<'Promotion'>(0x901);

describe.each([['AU'], ['ZZ']] as const)('apology coupons in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const settings = policy.settings(market)!;
  const { currency } = settings;
  const { perOrderMinor, monthlyPerStaffMinor } = settings.apologyLimits!;
  const as = (population: 'admin' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x64),
        sellerId: null,
      }),
      'apology-flow-abcdef',
    );
  const admin = as('admin', ADMIN);
  const second = as('admin', SECOND);
  const system = testCallContext(market, 'system', 'apology-system-abcdef');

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
      name: 'Sorry coupons',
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
  const ask = (input: Partial<GiveApologyInput> = {}, context = admin) =>
    giveApology(deps, context, {
      customerAccountId: OWNER,
      orderId: ORDER,
      promotionId: PROMOTION,
      amountMinor: String(perOrderMinor),
      reason: 'LATE_DELIVERY',
      issueKey: 'sorry-0001',
      ...input,
    });
  const given = async (input: Partial<GiveApologyInput> = {}, context = admin) => {
    const result = await ask(input, context);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const overOrder = String(perOrderMinor + 1n);
  const waiting = async () => (await given({ amountMinor: overOrder })).apology;
  const actions = () => audited.map((entry) => entry.action);

  describe('within the limits', () => {
    it('gives one coupon of the amount at once, tied to its order, audited without the note', async () => {
      const { apology, coupon } = await given({ note: 'Driver was rude', reason: 'OTHER' });
      expect(apology).toMatchObject({
        status: 'GIVEN',
        overLimit: null,
        couponId: coupon!.coupon.id,
      });
      expect(coupon!.coupon).toMatchObject({
        customerAccountId: OWNER,
        source: 'APOLOGY',
        sourceRef: ORDER,
        amountMinor: perOrderMinor,
        maxUses: 1,
        grantedByAccountId: ADMIN,
        testMode: !taxAnswered,
      });
      expect(actions()).toEqual(['promotions.coupon.granted', 'promotions.apology-coupon.given']);
      expect(JSON.stringify(audited, (_k, v: unknown) => String(v))).not.toContain('rude');
    });

    it('answers the same key with the same coupon, and never another wish or admin', async () => {
      const first = await given();
      expect((await given()).coupon!.coupon.id).toBe(first.coupon!.coupon.id);
      expect(coupons.rows.size).toBe(1);
      expect(audited).toHaveLength(2);
      const taken = { error: { fields: [{ path: 'issueKey', code: 'taken' }] } };
      expect(await ask({ amountMinor: '1' })).toMatchObject(taken);
      expect(await ask({}, second)).toMatchObject(taken);
    });
  });

  describe('above a limit', () => {
    it('waits for a second admin, with no coupon, also when the parts pass it together', async () => {
      await given({ amountMinor: '100' });
      const { apology, coupon } = await given({ issueKey: 'sorry-0002' }, second);
      // Whoever gives it: the order's limit counts every admin.
      expect(apology).toMatchObject({ status: 'PENDING', overLimit: 'ORDER', couponId: null });
      expect(coupon).toBeNull();
      expect(coupons.rows.size).toBe(1);
      expect(actions().at(-1)).toBe('promotions.apology-coupon.requested');
    });

    it("counts one admin's calendar month in the Market's zone, over all orders", async () => {
      const many = Number(monthlyPerStaffMinor / perOrderMinor) + 1;
      const all = Array.from({ length: many + 1 }, (_, n) => id<'Order'>(0x0b00 + n));
      orders(all);
      let left = monthlyPerStaffMinor;
      for (let n = 0; left > 0n; n++) {
        const amount = left < perOrderMinor ? left : perOrderMinor;
        const { apology } = await given({
          orderId: all[n]!,
          amountMinor: String(amount),
          issueKey: `month-000${n}`,
        });
        expect(apology.status).toBe('GIVEN');
        left -= amount;
      }
      const last = { orderId: all[many]!, amountMinor: '1' };
      expect((await given({ ...last, issueKey: 'month-over' })).apology).toMatchObject({
        status: 'PENDING',
        overLimit: 'MONTH',
      });
      // Another admin has their own month, and so has the next month.
      expect((await given({ ...last, issueKey: 'month-second' }, second)).apology.status).toBe(
        'GIVEN',
      );
      clock.advance(Temporal.Duration.from({ hours: 24 * 31 }));
      expect((await given({ ...last, issueKey: 'month-next' })).apology.status).toBe('GIVEN');
    });

    it('frees the amount of a declined one and of a coupon cancelled before its use', async () => {
      const { coupon } = await given();
      await cancelCoupon(deps, admin, { couponId: coupon!.coupon.id });
      const request = (await given({ issueKey: 'sorry-0002', amountMinor: overOrder })).apology;
      // A waiting one counts, so the limit is not passed in small parts.
      expect((await given({ issueKey: 'sorry-0003', amountMinor: '1' })).apology.status).toBe(
        'PENDING',
      );
      for (const one of [request, ...phase3.apologies.rows.values()]) {
        if (phase3.apologies.rows.get(one.id)!.status !== 'PENDING') continue;
        await declineApology(deps, second, { apologyId: one.id, reason: 'NOT_JUSTIFIED' });
      }
      expect((await given({ issueKey: 'sorry-0004' })).apology.status).toBe('GIVEN');
    });

    it('is approved by a different admin with a fresh code, once', async () => {
      const apology = await waiting();
      const approve = (context = second) =>
        approveApology(deps, context, { apologyId: apology.id });
      stepUp.fresh = true;
      expect(await approve(admin)).toMatchObject({
        error: { code: 'promotions.approver-is-requester' },
      });
      expect(stepUp.spent).toHaveLength(0);
      stepUp.fresh = false;
      expect(await approve()).toMatchObject({ error: { code: 'second-factor.required' } });
      expect(coupons.rows.size).toBe(0);
      stepUp.fresh = true;
      const done = await approve();
      expect(done).toMatchObject({
        ok: true,
        value: {
          apology: { status: 'APPROVED', decidedBy: SECOND },
          coupon: { coupon: { grantedByAccountId: ADMIN, amountMinor: perOrderMinor + 1n } },
        },
      });
      expect(stepUp.spent).toEqual(['promotions.coupon.approve']);
      expect(actions().at(-1)).toBe('promotions.apology-coupon.approved');
      stepUp.fresh = true;
      expect(await approve()).toMatchObject({ error: { code: 'promotions.apology-decided' } });
      expect(coupons.rows.size).toBe(1);
      // The requester's own form, sent again, now shows the coupon.
      expect((await given({ amountMinor: overOrder })).coupon).not.toBeNull();
    });

    it('takes a code for this one coupon and its amount, and says which', async () => {
      const apology = await waiting();
      const subject = `apology:${apology.id}:${String(perOrderMinor + 1n)}`;
      const actionKey = 'promotions.coupon.approve';
      expect(await approveApology(deps, second, { apologyId: apology.id })).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey, subject },
      });
      stepUp.fresh = true;
      expect(await approveApology(deps, second, { apologyId: apology.id })).toMatchObject({
        ok: true,
      });
      expect([stepUp.spent, stepUp.subjects]).toEqual([[actionKey], [subject]]);
    });

    it('waits for two admins who are not new, and spends no code before', async () => {
      const apology = await waiting();
      stepUp.fresh = true;
      const { settledAdmins } = phase3;
      settledAdmins.fresh.add(SECOND);
      expect(await approveApology(deps, second, { apologyId: apology.id })).toEqual({
        ok: false,
        error: { code: 'promotions.approver-not-settled' },
      });
      settledAdmins.fresh.clear();
      settledAdmins.fresh.add(ADMIN);
      expect(await approveApology(deps, second, { apologyId: apology.id })).toEqual({
        ok: false,
        error: { code: 'promotions.requester-not-settled' },
      });
      settledAdmins.down = true;
      expect(await approveApology(deps, second, { apologyId: apology.id })).toEqual({
        ok: false,
        error: { code: 'promotions.unavailable' },
      });
      expect(stepUp.spent).toHaveLength(0);
      expect(coupons.rows.size).toBe(0);
      // Declining gives nothing, so it waits for nobody.
      expect(
        await declineApology(deps, second, { apologyId: apology.id, reason: 'NOT_JUSTIFIED' }),
      ).toMatchObject({ ok: true });
    });

    it('checks the promotion and the customer again before the code is spent', async () => {
      const apology = await waiting();
      stepUp.fresh = true;
      const approve = () => approveApology(deps, second, { apologyId: apology.id });
      await stored({ status: 'PAUSED' });
      expect(await approve()).toMatchObject({ error: { code: 'promotions.invalid-state' } });
      await stored({ funding: 'SELLER' });
      expect(await approve()).toMatchObject({ error: { code: 'promotions.invalid-state' } });
      await stored();
      phase3.customerAccounts.own = 'own';
      expect(await approve()).toMatchObject({ error: { code: 'promotions.own-account' } });
      phase3.customerAccounts.own = 'unknown';
      expect(await approve()).toMatchObject({ error: { code: 'promotions.unavailable' } });
      expect(stepUp.spent).toHaveLength(0);
      expect(coupons.rows.size).toBe(0);
    });

    it('is declined by a different admin with a reason', async () => {
      const apology = await waiting();
      const decline = (reason: unknown, context = second) =>
        declineApology(deps, context, { apologyId: apology.id, reason });
      expect(await decline('BECAUSE')).toMatchObject({
        error: { fields: [{ path: 'reason', code: 'value' }] },
      });
      expect(await decline('DUPLICATE', admin)).toMatchObject({
        error: { code: 'promotions.approver-is-requester' },
      });
      expect(await decline('DUPLICATE')).toMatchObject({
        value: { apology: { status: 'DECLINED', declineReason: 'DUPLICATE' }, coupon: null },
      });
      expect(await decline('DUPLICATE')).toMatchObject({
        error: { code: 'promotions.apology-decided' },
      });
      expect(coupons.rows.size).toBe(0);
    });

    it('is listed for the second admin until it is decided, or the account is deleted', async () => {
      await given({ amountMinor: overOrder, note: 'Call them' });
      const listed = async (context = second) => {
        const result = await listPendingApologies(deps, context);
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        return result.value;
      };
      expect(await listed()).toMatchObject({
        total: 1,
        items: [{ promotionName: 'Sorry coupons', isOwnRequest: false }],
      });
      expect((await listed(admin)).items[0]?.isOwnRequest).toBe(true);
      for (const seen of [false, true]) {
        seesCustomers = seen;
        const [one] = pendingApologiesBody(await listed()).items;
        expect(one?.customerAccountId).toBe(seen ? OWNER : null);
      }
      await forgetCouponOwner(deps, system, { accountId: OWNER });
      expect(await listed()).toEqual({ total: 0, items: [], seesCustomers: true });
      expect([...phase3.apologies.rows.values()]).toMatchObject([{ status: 'CLOSED', note: null }]);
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
      expect(await ask({ note: 'Call them' })).toMatchObject(gone);
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([true]);
      expect([...phase3.apologies.rows.values()]).toMatchObject([{ status: 'GIVEN', note: null }]);
    });

    it('closes the one that waits for a second admin', async () => {
      then('gone');
      expect(await ask({ amountMinor: overOrder, note: 'Call them' })).toMatchObject(gone);
      expect(coupons.rows.size).toBe(0);
      expect([...phase3.apologies.rows.values()]).toMatchObject([{ status: 'CLOSED', note: null }]);
    });

    it('ends the coupon of one that was approved', async () => {
      const one = await waiting();
      stepUp.fresh = true;
      then('gone');
      expect(await approveApology(deps, second, { apologyId: one.id })).toMatchObject(gone);
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([true]);
    });

    it('keeps everything of an account that was only closed: it can be opened again', async () => {
      jest
        .spyOn(phase3.customerAccounts, 'isActiveCustomer')
        .mockResolvedValue('not-found')
        .mockResolvedValueOnce('active');
      expect(await ask({ note: 'Call them' })).toMatchObject({ ok: true });
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([false]);
    });

    it('logs a clean-up that fails, and still says the customer is gone', async () => {
      then('gone');
      jest.spyOn(coupons, 'cancelAllOf').mockRejectedValue(new Error('database down'));
      const logged = jest.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
      expect(await ask({ note: 'Call them' })).toMatchObject(gone);
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ msg: 'promotions.coupon.owner-not-forgotten' }),
      );
      logged.mockRestore();
    });

    it('keeps the coupon when the account cannot be read afterwards', async () => {
      then('unknown');
      expect(await ask({ note: 'Call them' })).toMatchObject({ ok: true });
      expect([...coupons.rows.values()].map((one) => one.cancelledAt !== null)).toEqual([false]);
    });
  });

  describe('is refused', () => {
    it.each([
      [{ customerAccountId: 'x' }, 'customerAccountId', 'value'],
      [{ orderId: 'x' }, 'orderId', 'value'],
      [{ promotionId: undefined }, 'promotionId', 'value'],
      [{ amountMinor: 500 }, 'amountMinor', 'value'],
      [{ amountMinor: '0' }, 'amountMinor', 'value'],
      [{ amountMinor: '10001' }, 'amountMinor', 'too-much'],
      [{ reason: 'SAD' }, 'reason', 'value'],
      [{ reason: 'OTHER' }, 'note', 'required'],
      [{ note: 'x'.repeat(501) }, 'note', 'length'],
      [{ endsAt: 'soon' }, 'endsAt', 'value'],
      [{ endsAt: T0.toString() }, 'endsAt', 'past'],
      [{ issueKey: 'short' }, 'issueKey', 'value'],
      // The order of somebody else reads as no order at all.
      [{ customerAccountId: SECOND }, 'orderId', 'not-found'],
      [{ orderId: PROMOTION }, 'orderId', 'not-found'],
    ])('with %j', async (input, path, issue) => {
      expect(await ask(input)).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path, code: issue }] },
      });
      expect(phase3.apologies.rows.size).toBe(0);
    });

    it('for an unpaid order, the own account of the admin, and whatever cannot be read', async () => {
      orders([ORDER], false);
      expect(await ask()).toMatchObject({
        error: { fields: [{ path: 'orderId', code: 'not-paid' }] },
      });
      orders([ORDER]);
      phase3.customerAccounts.own = 'own';
      expect(await ask()).toMatchObject({ error: { code: 'promotions.own-account' } });
      phase3.customerAccounts.own = 'unknown';
      expect(await ask()).toMatchObject({ error: { code: 'promotions.unavailable' } });
      phase3.customerAccounts.own = 'other';
      phase3.apologyOrders.known = false;
      expect(await ask()).toMatchObject({ error: { code: 'promotions.unavailable' } });
      expect(phase3.apologies.rows.size).toBe(0);
    });

    it('for a promotion that is not the platform’s fixed amount', async () => {
      await stored({ reward: { kind: 'PERCENT', bps: 1000 } });
      expect(await ask()).toMatchObject({
        error: { fields: [{ path: 'amountMinor', code: 'not-allowed' }] },
      });
      await stored({ funding: 'CO_FUNDED', platformSplitBps: 5000 });
      expect(await ask()).toMatchObject({ error: { code: 'promotions.invalid-state' } });
    });

    it('for real money until the tax ruling is confirmed, also as a request', async () => {
      await stored({ testMode: false });
      for (const amountMinor of ['100', overOrder]) {
        const answer = await ask({ amountMinor, issueKey: `real-${amountMinor}-x` });
        if (taxAnswered) expect(answer.ok).toBe(true);
        else expect(answer).toMatchObject({ error: { code: 'promotions.tax-ruling-pending' } });
      }
    });

    it('for anybody but an admin, and while promotions are off', async () => {
      for (const context of [as('customer', OWNER), system]) {
        expect(await ask({}, context)).toMatchObject({ error: { code: 'access.denied' } });
        expect(await viewApologyOptions(deps, context)).toMatchObject({
          error: { code: 'access.denied' },
        });
        expect(await listPendingApologies(deps, context)).toMatchObject({
          error: { code: 'access.denied' },
        });
      }
      setting.row = null;
      expect(await ask()).toMatchObject({ error: { code: 'promotions.disabled' } });
    });
  });

  it('offers the promotions that can give one, with the limits and what is used', async () => {
    await given({ amountMinor: '300' });
    expect(await viewApologyOptions(deps, admin)).toMatchObject({
      value: {
        currency,
        limits: { perOrderMinor, monthlyPerStaffMinor },
        usedInMonthMinor: 300n,
        testModeOnly: !taxAnswered,
        promotions: [{ id: PROMOTION }],
      },
    });
    await stored({ reward: { kind: 'PERCENT', bps: 1000 }, capMinor: 400n });
    expect(await viewApologyOptions(deps, admin)).toMatchObject({ value: { promotions: [] } });
    expect(await viewCouponOptions(deps, admin)).toMatchObject({
      value: { promotions: [{ id: PROMOTION }] },
    });
    await stored({ testMode: false });
    expect(await viewCouponOptions(deps, admin)).toMatchObject({
      value: { promotions: taxAnswered ? [{ id: PROMOTION }] : [] },
    });
  });
});
