import { policyOf } from '../../../../test/support/promotions-fakes';
import { Logger } from '@nestjs/common';
import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { olderReferralPromotion } from '../../../../test/support/older-referral';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  everyTaxTopicOpen,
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
  MemoryReferralList,
  MemoryReviewQueue,
  MemoryThresholds,
  phase3Fakes,
  taxTopicsWhile,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ReferralPointsEarned } from '../domain/events';
import { parseDraft, type PromotionRecord } from '../domain/promotion';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { grantDueCredits, qualifyReferralOnDelivery } from './credit-flow';
import type { InvitePointsNow } from './ports/invite-points';
import type { ReferralListDependencies } from './promotions-dependencies';
import { COMPARED_FRIENDS } from './referral-comparison';
import {
  checkHeldReferral,
  compareReferralAgain,
  refuseReferral,
  reopenReferral,
  requestReferralRelease,
} from './referral-check-flow';
import { decideDueReferrals } from './referral-due-flow';
import {
  applyReferralCode,
  viewMyReferral,
  viewReceivedInvite,
  viewReferralOffer,
} from './referral-flow';
import { countReferralList, exportReferralList, listReferralPage } from './referral-list-flow';
import {
  listReferralVersions,
  previewReferralProgram,
  publishReferralProgram,
  turnOffReferralProgram,
  viewReferralOptions,
  viewReferralProgram,
} from './referral-program-flow';
import { changePause } from './write-flow';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The admin side of the buyer referral reward (marketing plan PR 3.3) in memory, on both Market
// fixtures: publishing versions, what a friend is paid under them, and the review of held referrals.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-10T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x5e1);
const REFERRER = id<'Account'>(0xc1);
const FRIENDS = [id<'Account'>(0xf1), id<'Account'>(0xf2), id<'Account'>(0xf3)] as const;
const [FRIEND, FRIEND_2, FRIEND_3] = FRIENDS;
const CLEAR = { address: 'different', phone: 'different', card: 'different' } as const;

describe.each([['AU'], ['ZZ']] as const)('the buyer referral reward in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const own = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const { currency, rules } = own.settings(market)!;
  const limits = rules.referral!;
  let taxAnswered: boolean;

  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let setting: MemoryPromotionsSetting;
  let stepUp: FakeStepUp;
  let entries: AuditEntry[];
  let p3: ReturnType<typeof phase3Fakes>;
  let seesCustomers: boolean;
  let deps: ReferralListDependencies;
  let coupon: PromotionRecord;
  let events: number;

  const as = (population: 'admin' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x64),
        sellerId: null,
      }),
      'referral-abcdef',
    );
  const admin = as('admin', ADMIN);
  const system = testCallContext(market, 'system', 'referral-system-abcdef');

  const couponPromotion = async (extra: Record<string, unknown> = {}): Promise<PromotionRecord> => {
    const parsed = parseDraft({
      type: 'BATCH_CODE',
      name: 'Welcome coupon',
      funding: 'PLATFORM',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      reward: { kind: 'FIXED', amountMinor: '1000' },
      budgetMinor: '100000',
      testMode: false,
      ...extra,
    });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const record: PromotionRecord = {
      ...parsed.value,
      hours: null,
      id: deps.ids.next<'Promotion'>(),
      status: 'ACTIVE',
      ownerSellerId: null,
      currency,
      priorApproved: true,
      pausedBy: null,
      createdByAccountId: ADMIN,
      createdAt: T0,
      updatedAt: T0,
    };
    await promotions.insert(market, record);
    return record;
  };

  beforeEach(async () => {
    taxAnswered = true;
    clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    stepUp = new FakeStepUp(() => clock.now());
    entries = [];
    p3 = phase3Fakes();
    p3.referralSignals.matches = CLEAR;
    p3.referralSignals.isFriend = (account) => FRIENDS.some((one) => one === account);
    p3.orderHistory.lastOrder.set(REFERRER, T0.subtract({ hours: 24 }));
    seesCustomers = true;
    events = 0;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      promotions,
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: setting,
      firstOrder: new MemoryFirstOrder(),
      thresholds: new MemoryThresholds(),
      freeShipping: new MemoryFreeShipping(),
      policy: policyOf(
        (m) => own.settings(m),
        taxTopicsWhile(() => taxAnswered),
      ),
      batchCodes: p3.coupons.codes,
      codeCrypto: new FakeBatchCodeCrypto(),
      flashSales: new FakeFlashSales(),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...p3,
      redemptions: new MemoryRedemptions(promotions, p3.coupons.codes),
      stepUp,
      audit: {
        record: (_context, entry) => {
          entries.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      referralList: new MemoryReferralList(() => p3.referrals),
      customerDataProbe: { execute: () => Promise.resolve({ ok: seesCustomers }) },
      sheetWriter: new ExceljsSheetWriter(),
    };
    coupon = await couponPromotion();
  });

  /** 7.00 of store credit for the referrer, a coupon of 6.00 for 10 days for the friend. */
  const terms = (extra: Record<string, unknown> = {}) => ({
    enabled: true,
    testMode: false,
    minFirstOrderMinor: '5000',
    qualifyWithinDays: 10,
    maxRewardedPerReferrer: 2,
    monthlyBudgetMinor: '10000',
    referrer: { creditMinor: '700', coupon: null },
    referee: {
      creditMinor: null,
      coupon: { promotionId: coupon.id, amountMinor: '600', days: 10 },
    },
    ...extra,
  });
  const tryPublish = (extra: Record<string, unknown> = {}, context: CallContext = admin) =>
    publishReferralProgram(deps, context, {
      expectedVersion: p3.referralTerms.versions.length,
      ...terms(extra),
    });
  const publish = async (extra: Record<string, unknown> = {}) => {
    stepUp.fresh = true;
    const result = await tryPublish(extra);
    stepUp.fresh = false;
    if (!result.ok) throw new Error(`publish: ${JSON.stringify(result.error)}`);
    return result.value;
  };
  const join = async (friend: Id<'Account'>) => {
    const mine = await viewMyReferral(deps, as('customer', REFERRER));
    if (!mine.ok) throw new Error(`code: ${mine.error.code}`);
    p3.orderHistory.lastOrder.set(friend, null);
    return applyReferralCode(deps, as('customer', friend), { code: mine.value.code });
  };
  const joined = async (friend: Id<'Account'>) => {
    const result = await join(friend);
    if (!result.ok) throw new Error(`join: ${result.error.code}`);
    return referralOf(friend);
  };
  const referralOf = (friend: Id<'Account'>) =>
    [...p3.referrals.rows.values()].find((one) => one.refereeAccountId === friend)!;
  const delivery = () => ({
    eventId: id<'event'>(0xe000 + ++events),
    subscriber: 'promotions.test',
    attempt: 1,
  });
  /** The friend's order is delivered; `goods` is what it keeps, also at a later look. */
  const deliver = async (friend: Id<'Account'>, goods = 8000n) => {
    const n = 0x100 + FRIENDS.indexOf(friend);
    const order = {
      orderId: id<'Order'>(0x1000 + n),
      sellerOrderId: id<'SellerOrder'>(0x2000 + n),
      sellerId: SELLER,
      customerAccountId: friend,
      goodsPaid: money(goods, currency),
      exclusiveSeller: false,
      placedAt: clock.now().add({ hours: 1 }),
      deliveredAt: clock.now().add({ hours: 2 }),
      testOrder: false,
    };
    p3.orderFacts.add(order);
    clock.advance(Temporal.Duration.from({ hours: 3 }));
    const { orderId, sellerOrderId } = order;
    const result = await qualifyReferralOnDelivery(deps, system, {
      delivery: delivery(),
      orderId,
      sellerOrderId,
    });
    return result.ok ? result.value.outcome : result.error.code;
  };
  const wallet = () => p3.walletCredit.grants.map((one) => [one.accountId, one.amount.amount]);
  const couponsGiven = () =>
    [...p3.coupons.rows.values()].map((one) => [one.customerAccountId, one.amountMinor]);

  describe('publishing', () => {
    it('makes the first version and the promotion that carries it, with a fresh code', async () => {
      expect(await tryPublish()).toMatchObject({ error: { code: 'second-factor.required' } });
      expect(p3.referralTerms.versions).toHaveLength(0);
      expect(entries).toHaveLength(0);

      const first = await publish();
      expect(first).toMatchObject({ version: 1, enabled: true, publishedBy: ADMIN, currency });
      expect(stepUp.spent).toEqual(['promotions.platform-funding.approve']);
      expect(promotions.records.get(first.promotionId)).toMatchObject({
        type: 'REFERRAL',
        status: 'ACTIVE',
        funding: 'PLATFORM',
        reward: { kind: 'FIXED', amount: 700n },
        refereeRewardMinor: 600n,
        maxUsesPerCustomer: 2,
        minSpendMinor: 5000n,
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        action: 'promotions.referral-program.published',
        before: { version: null },
        after: { version: 1, enabled: true, refereeCouponDays: 10 },
      });
    });

    it('keeps every version, and the same terms again change nothing', async () => {
      const first = await publish();
      const same = await tryPublish();
      expect(same).toEqual({ ok: true, value: first });
      const second = await publish({ referrer: { creditMinor: '900', coupon: null } });
      expect(second).toMatchObject({ version: 2, promotionId: first.promotionId });
      expect(p3.referralTerms.versions[0]).toEqual(first);
      expect(promotions.records.get(first.promotionId)!.reward).toMatchObject({ amount: 900n });
      const versions = await listReferralVersions(deps, admin, {});
      expect(versions).toMatchObject({
        ok: true,
        value: { items: [{ terms: { version: 2 } }, { terms: { version: 1 } }], next: null },
      });
      expect(await listReferralVersions(deps, admin, { before: '2' })).toMatchObject({
        value: { items: [{ terms: { version: 1 } }] },
      });
    });

    it('refuses a form that was filled from an older version', async () => {
      await publish();
      stepUp.fresh = true;
      expect(await tryPublish({ expectedVersion: 0, testMode: true })).toEqual({
        ok: false,
        error: { code: 'promotions.referral-program-changed' },
      });
      expect(stepUp.spent).toHaveLength(1);
      expect(await tryPublish({ expectedVersion: '1' })).toMatchObject({
        error: { fields: [{ path: 'expectedVersion', code: 'value' }] },
      });
    });

    it('never passes the hard cap and the limits of the Market', async () => {
      stepUp.fresh = true;
      const over = (limits.maxRewardMinor + 1n).toString();
      expect(
        await tryPublish({
          referrer: { creditMinor: over, coupon: null },
          maxRewardedPerReferrer: limits.maxRewardedPerReferrer + 1,
          qualifyWithinDays: limits.qualifyWithinDays + 1,
        }),
      ).toMatchObject({
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'qualifyWithinDays', code: 'too-much' },
            { path: 'maxRewardedPerReferrer', code: 'too-much' },
            { path: 'referrer', code: 'too-much' },
          ],
        },
      });
    });

    it('leaves test mode only after the tax ruling, and turns off without it', async () => {
      taxAnswered = false;
      stepUp.fresh = true;
      const credit = { referee: { creditMinor: '600', coupon: null } };
      expect(await tryPublish(credit)).toEqual({
        ok: false,
        error: { code: 'promotions.tax-ruling-pending' },
      });
      // Off too: turned on again it would pay by these terms.
      expect(await tryPublish({ ...credit, enabled: false })).toEqual({
        ok: false,
        error: { code: 'promotions.tax-ruling-pending' },
      });
      await publish({ ...credit, testMode: true });
      await publish({ ...credit, testMode: true, enabled: false });
      expect(p3.referralTerms.versions).toHaveLength(2);
      taxAnswered = true;
      await publish(credit);
      taxAnswered = false;
      expect((await turnOffReferralProgram(deps, admin)).ok).toBe(true);
    });

    it('takes a coupon only from a running platform promotion that can pay it', async () => {
      const issue = async (extra: Record<string, unknown>, side = 'referee') => {
        const promotion = await couponPromotion(extra);
        const reward = {
          creditMinor: null,
          coupon: { promotionId: promotion.id, amountMinor: '600', days: null },
        };
        stepUp.fresh = true;
        const result = await tryPublish({ [side]: reward });
        return result.ok || !('fields' in result.error) ? 'published' : result.error.fields;
      };
      const at = (path: string, code: string) => [{ path: `referee.coupon.${path}`, code }];
      expect(await issue({ testMode: true })).toEqual(at('promotionId', 'test-mode'));
      expect(await issue({ reward: { kind: 'FIXED', amountMinor: '500' } })).toEqual(
        at('amountMinor', 'too-much'),
      );
      expect(await issue({ reward: { kind: 'PERCENT', bps: 1000 }, capMinor: '900' })).toEqual(
        at('promotionId', 'not-fixed'),
      );
      expect(await issue({ type: 'CART_CODE', code: 'HELLO' })).toEqual(
        at('promotionId', 'not-found'),
      );
      // One referrer may earn two of them; the friend one.
      expect(await issue({ maxUsesPerCustomer: 1 }, 'referrer')).toEqual([
        { path: 'referrer.coupon.promotionId', code: 'uses-per-customer' },
      ]);
      expect(await issue({ maxUsesPerCustomer: 1 })).toBe('published');
      const usage = promotions.usage.get(coupon.id)!;
      // Room for one of the two coupons that both sides take from the same promotion.
      promotions.usage.set(coupon.id, { ...usage, spentMinor: 99_300n });
      const reward = { creditMinor: null, coupon: { ...terms().referee.coupon, days: null } };
      stepUp.fresh = true;
      expect(await tryPublish({ referrer: reward, referee: reward })).toMatchObject({
        error: {
          fields: ['referrer', 'referee'].map((side) => ({
            path: `${side}.coupon.promotionId`,
            code: 'used-up',
          })),
        },
      });
      promotions.usage.set(coupon.id, { ...usage, spentMinor: 99_401n });
      stepUp.fresh = true;
      expect(await tryPublish()).toMatchObject({
        error: { fields: at('promotionId', 'used-up') },
      });
      promotions.records.set(coupon.id, { ...coupon, status: 'PAUSED' });
      stepUp.fresh = true;
      expect(await tryPublish({ testMode: true })).toMatchObject({
        error: { fields: at('promotionId', 'not-available') },
      });
    });

    it('turns off at once, without a code, and says so in the audit', async () => {
      expect(await turnOffReferralProgram(deps, admin)).toEqual({
        ok: false,
        error: { code: 'promotions.not-found' },
      });
      await publish();
      const off = await turnOffReferralProgram(deps, admin);
      expect(off).toMatchObject({ value: { version: 2, enabled: false } });
      expect(entries.at(-1)).toMatchObject({ after: { version: 2, enabled: false } });
      expect(await turnOffReferralProgram(deps, admin)).toEqual(off);
      await expect(join(FRIEND)).rejects.toThrow('promotions.not-found');
    });

    it('is for an admin only, while promotions are on', async () => {
      const denied = { ok: false, error: { code: 'access.denied' } };
      const customer = as('customer', REFERRER);
      expect(await tryPublish({}, customer)).toEqual(denied);
      expect(await turnOffReferralProgram(deps, customer)).toEqual(denied);
      expect(await previewReferralProgram(deps, customer, terms())).toEqual(denied);
      expect(await viewReferralProgram(deps, customer)).toEqual(denied);
      expect(await listReferralVersions(deps, customer, {})).toEqual(denied);
      expect(await viewReferralOptions(deps, customer)).toEqual(denied);
      setting.row = { status: 'off' } as MemoryPromotionsSetting['row'];
      expect(await tryPublish()).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
    });
  });

  describe('the cost check', () => {
    it('answers the cost and what stops the terms, and saves nothing', async () => {
      const good = await previewReferralProgram(deps, admin, terms());
      expect(good).toMatchObject({
        ok: true,
        value: { fields: [], taxRulingPending: false, usedInMonthMinor: 0n, couponEndsSoon: [] },
      });
      const cost = good.ok ? good.value.cost! : null;
      expect(cost!.lines.slice(0, 2)).toEqual([
        { kind: 'REFERRER_CREDIT', amountMinor: 700n },
        { kind: 'REFEREE_COUPON', amountMinor: 600n },
      ]);
      expect(cost!.friendsAMonth).toBe(7n);
      expect(await previewReferralProgram(deps, admin, terms({ referrer: null }))).toMatchObject({
        value: { fields: [{ path: 'referrer', code: 'type' }], cost: null },
      });
      taxAnswered = false;
      promotions.records.set(coupon.id, { ...coupon, endsAt: T0.add({ hours: 48 }) });
      expect(await previewReferralProgram(deps, admin, terms())).toMatchObject({
        value: { taxRulingPending: true },
      });
      taxAnswered = true;
      expect(await previewReferralProgram(deps, admin, terms())).toMatchObject({
        value: { couponEndsSoon: ['referee'] },
      });
      expect(p3.referralTerms.versions).toHaveLength(0);
      expect(entries).toHaveLength(0);
    });

    it('offers only the promotions a coupon can come from', async () => {
      await couponPromotion({ reward: { kind: 'PERCENT', bps: 500 }, capMinor: '900' });
      const options = await viewReferralOptions(deps, admin);
      expect(options.ok && options.value.promotions.map((one) => one.id)).toEqual([coupon.id]);
    });
  });

  describe('what a friend is paid', () => {
    it('gives the credit and the coupon of the terms, and counts the cost', async () => {
      const version = await publish();
      expect(await joined(FRIEND)).toMatchObject({
        termsId: version.id,
        expiresAt: T0.add({ hours: 240 }),
      });
      expect(await deliver(FRIEND)).toBe('issued');
      expect(wallet()).toEqual([[REFERRER, 700n]]);
      expect(couponsGiven()).toEqual([[FRIEND, 600n]]);
      const given = [...p3.coupons.rows.values()][0]!;
      expect(given).toMatchObject({
        source: 'INVITE',
        sourceRef: referralOf(FRIEND).id,
        maxUses: 1,
        grantedByAccountId: null,
        endsAt: clock.now().add({ hours: 240 }),
      });
      expect(referralOf(FRIEND)).toMatchObject({
        status: 'QUALIFIED',
        costMinor: 1300n,
        decidedBy: null,
      });
      expect(await viewReferralProgram(deps, admin)).toMatchObject({
        value: { usedInMonthMinor: 1300n, current: { version: 1 } },
      });
    });

    it('keeps the terms of the day a friend joined, also after a change or a stop', async () => {
      await publish();
      await joined(FRIEND);
      await publish({ referrer: { creditMinor: '100', coupon: null }, minFirstOrderMinor: '0' });
      await turnOffReferralProgram(deps, admin);
      await expect(join(FRIEND_2)).rejects.toThrow('promotions.not-found');
      expect(await deliver(FRIEND, 4999n)).toBe('pending');
      expect(await deliver(FRIEND, 5000n)).toBe('issued');
      expect(wallet()).toEqual([[REFERRER, 700n]]);
    });

    it('holds a referral the month cannot pay any more, or whose coupon cannot be given', async () => {
      await publish({ monthlyBudgetMinor: '1300', maxRewardedPerReferrer: 3 });
      await joined(FRIEND);
      await joined(FRIEND_2);
      expect(await deliver(FRIEND)).toBe('issued');
      expect(await deliver(FRIEND_2)).toBe('held');
      expect(referralOf(FRIEND_2)).toMatchObject({ holdReasons: ['BUDGET_USED'], costMinor: null });
      // The newest budget counts, and it is a month's.
      await publish({ monthlyBudgetMinor: '9000', maxRewardedPerReferrer: 3 });
      await joined(FRIEND_3);
      promotions.records.set(coupon.id, { ...coupon, status: 'PAUSED' });
      expect(await deliver(FRIEND_3)).toBe('held');
      expect(referralOf(FRIEND_3)).toMatchObject({ holdReasons: ['REWARD_UNAVAILABLE'] });
      expect(wallet()).toHaveLength(1);
      expect(couponsGiven()).toHaveLength(1);
    });

    it('holds a referral whose coupon promotion has run out', async () => {
      await publish();
      await joined(FRIEND);
      const usage = promotions.usage.get(coupon.id)!;
      promotions.usage.set(coupon.id, { ...usage, spentMinor: 99_500n });
      expect(await deliver(FRIEND)).toBe('held');
      expect(referralOf(FRIEND)).toMatchObject({ holdReasons: ['REWARD_UNAVAILABLE'] });
    });

    it('pays nothing for a referral an older version of the code made on the program', async () => {
      await publish();
      const { id: referralId } = await joined(FRIEND);
      p3.referrals.rows.set(referralId, { ...referralOf(FRIEND), termsId: null });
      expect(await deliver(FRIEND)).toBe('pending');
      expect(wallet()).toEqual([]);
    });

    it('stops at the most rewards of one referrer', async () => {
      await publish({ maxRewardedPerReferrer: 1 });
      await joined(FRIEND);
      await joined(FRIEND_2);
      await deliver(FRIEND);
      expect(await deliver(FRIEND_2)).toBe('rejected');
      expect(referralOf(FRIEND_2)).toMatchObject({ rejectReason: 'CAP_REACHED' });
    });

    it('only notes the credit of an invite made in test mode, also once the program is real', async () => {
      await publish({ testMode: true });
      await joined(FRIEND);
      await joined(FRIEND_2);
      expect(await deliver(FRIEND)).toBe('recorded');
      expect(referralOf(FRIEND).status).toBe('PENDING');
      expect(couponsGiven()).toEqual([]);
      await publish();
      // The site never offered the test: whoever joined it by a direct call is paid nothing.
      expect(await deliver(FRIEND_2)).toBe('recorded');
      await joined(FRIEND_3);
      expect(await deliver(FRIEND_3)).toBe('issued');
      expect(wallet()).toEqual([[REFERRER, 700n]]);
      expect(couponsGiven()).toEqual([[FRIEND_3, 600n]]);
    });

    it('takes nobody into a real program that may pay nothing now', async () => {
      await publish();
      taxAnswered = false;
      expect(await join(FRIEND)).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
      expect(p3.accountSources.rows.size).toBe(0);
      taxAnswered = true;
      expect((await join(FRIEND)).ok).toBe(true);
    });

    it('lets a friend in whose referrer became full after the source was claimed', async () => {
      await publish({ maxRewardedPerReferrer: 1 });
      await joined(FRIEND);
      const sources = p3.accountSources;
      const claim = jest.spyOn(sources, 'claimOwn').mockImplementationOnce(async (...args) => {
        expect(await deliver(FRIEND)).toBe('issued');
        return sources.claimOwn(...args);
      });
      // Refused, this account could join nobody any more.
      await joined(FRIEND_2);
      claim.mockRestore();
      expect(await deliver(FRIEND_2)).toBe('rejected');
      expect(referralOf(FRIEND_2)).toMatchObject({ rejectReason: 'CAP_REACHED' });
      // A code that is full at the first look claims nothing.
      expect(await join(FRIEND_3)).toEqual({
        ok: false,
        error: { code: 'promotions.referral-not-eligible' },
      });
      expect(p3.accountSources.rows.has(FRIEND_3)).toBe(false);
    });

    it('finishes an invite that stopped after the source was claimed, also when full since', async () => {
      await publish({ maxRewardedPerReferrer: 1 });
      await joined(FRIEND);
      const insert = jest.spyOn(p3.referrals, 'insert').mockRejectedValueOnce(new Error('down'));
      await expect(join(FRIEND_2)).rejects.toThrow('down');
      insert.mockRestore();
      expect(p3.accountSources.rows.has(FRIEND_2)).toBe(true);
      expect(referralOf(FRIEND_2)).toBeUndefined();
      expect(await deliver(FRIEND)).toBe('issued');
      expect((await joined(FRIEND_2)).status).toBe('PENDING');
      expect(await deliver(FRIEND_2)).toBe('rejected');
    });

    it('counts only codes nobody has, and stops the guesser before a look', async () => {
      await publish();
      p3.orderHistory.lastOrder.set(FRIEND, null);
      const tryCode = (code: string, friend = FRIEND) =>
        applyReferralCode(deps, as('customer', friend), { code, clientOrigin: '203.0.113.9' });
      const mine = await viewMyReferral(deps, as('customer', REFERRER));
      if (!mine.ok || mine.value.code === null) throw new Error('no code');
      const { code } = mine.value;
      const wrong = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A');
      const subject = `friend-code:${market.marketId}:${FRIEND}`;
      // No code at all is no guess.
      expect(await tryCode('short')).toEqual({
        ok: false,
        error: { code: 'promotions.not-found' },
      });
      for (let n = 0; n < 10; n += 1) {
        expect(await tryCode(wrong)).toEqual({
          ok: false,
          error: { code: 'promotions.not-found' },
        });
      }
      expect(p3.codeTries.counts.get(subject)).toBe(10);
      const throttled = { ok: false, error: { code: 'request.throttled', retryAfterSeconds: 60 } };
      expect(await tryCode(wrong)).toEqual(throttled);
      expect(await tryCode(code)).toEqual(throttled);
      p3.codeTries.counts.clear();
      expect((await tryCode(code)).ok).toBe(true);
      expect(p3.codeTries.counts.get(subject)).toBe(0);
      p3.codeTries.down = true;
      expect(await tryCode(code, FRIEND_2)).toEqual({
        ok: false,
        error: { code: 'promotions.unavailable' },
      });
    });

    it('cuts a reward to a hard cap that was lowered since', async () => {
      await publish();
      await joined(FRIEND);
      const settings = own.settings(market)!;
      deps = {
        ...deps,
        policy: policyOf(
          () => ({
            ...settings,
            rules: { ...settings.rules, referral: { ...limits, maxRewardMinor: 500n } },
          }),
          everyTaxTopicOpen,
        ),
      };
      await deliver(FRIEND);
      expect(wallet()).toEqual([[REFERRER, 500n]]);
      expect(couponsGiven()).toEqual([[FRIEND, 500n]]);
      expect(referralOf(FRIEND).costMinor).toBe(1000n);
    });

    it('finishes a credit the wallet could not take, by the grant job', async () => {
      await publish();
      await joined(FRIEND);
      p3.walletCredit.failure = { code: 'wallet.unavailable', retry: true };
      expect(await deliver(FRIEND)).toBe('promotions.try-again');
      clock.advance(Temporal.Duration.from({ minutes: 61 }));
      expect(await grantDueCredits(deps, system)).toMatchObject({ value: { issued: 1 } });
      expect(wallet()).toEqual([[REFERRER, 700n]]);
    });

    describe('compared with the other friends of the referrer', () => {
      beforeEach(async () => {
        await publish({ maxRewardedPerReferrer: 3 });
        for (const friend of FRIENDS) await joined(friend);
      });

      it('holds a friend who shares something with an earlier one, for a person', async () => {
        expect(await deliver(FRIEND)).toBe('issued');
        p3.referralSignals.friends.set(FRIEND, { address: 'same', card: 'same' });
        expect(await deliver(FRIEND_2)).toBe('held');
        expect(referralOf(FRIEND_2)).toMatchObject({
          status: 'HELD',
          holdReasons: ['FRIENDS_SAME_ADDRESS', 'FRIENDS_SAME_CARD'],
        });
        expect(wallet()).toEqual([[REFERRER, 700n]]);
        // A held friend counts too, and what cannot be compared between friends is no doubt.
        p3.referralSignals.friends.set(FRIEND, { address: 'unknown', phone: 'unknown' });
        p3.referralSignals.friends.set(FRIEND_2, { phone: 'same' });
        expect(await deliver(FRIEND_3)).toBe('held');
        expect(referralOf(FRIEND_3).holdReasons).toEqual(['FRIENDS_SAME_PHONE']);
      });

      it('holds a friend when a comparison with another one did not happen', async () => {
        await deliver(FRIEND);
        p3.referralSignals.friends.set(FRIEND, { card: 'unread' });
        expect(await deliver(FRIEND_2)).toBe('held');
        expect(referralOf(FRIEND_2).holdReasons).toEqual(['FRIENDS_NOT_COMPARED']);
      });

      it('compares ten friends, the paid ones first, and says when there are more', async () => {
        await deliver(FRIEND);
        const paid = referralOf(FRIEND);
        p3.referralSignals.friends.set(FRIEND, { card: 'same' });
        p3.referralSignals.isFriend = (account) => account !== REFERRER;
        for (let i = 0; i < COMPARED_FRIENDS; i += 1) {
          const id = `refused-${i}` as Id<'Referral'>;
          const refereeAccountId = `refused-friend-${i}` as Id<'Account'>;
          const createdAt = paid.createdAt.add({ minutes: i + 1 });
          p3.referrals.rows.set(id, {
            ...paid,
            id,
            refereeAccountId,
            createdAt,
            status: 'REJECTED',
          });
        }
        p3.referralSignals.calls = 0;
        expect(await deliver(FRIEND_2)).toBe('held');
        expect(p3.referralSignals.calls).toBe(1 + COMPARED_FRIENDS);
        expect(referralOf(FRIEND_2).holdReasons).toEqual([
          'FRIENDS_SAME_CARD',
          'FRIENDS_NOT_COMPARED',
        ]);
      });

      it('compares with nobody who has no order yet, and pays when nothing is shared', async () => {
        p3.referralSignals.friends.set(FRIEND_2, { card: 'same' });
        expect(await deliver(FRIEND)).toBe('issued');
        expect(p3.referralSignals.calls).toBe(1);
        p3.referralSignals.friends.set(FRIEND, { card: 'unknown' });
        expect(await deliver(FRIEND_3)).toBe('issued');
      });
    });

    describe('when an account was deleted', () => {
      beforeEach(async () => {
        await publish();
        await joined(FRIEND);
      });

      it('pays the friend alone, and only that counts against the month', async () => {
        p3.customerAccounts.erased.add(REFERRER);
        expect(await deliver(FRIEND)).toBe('issued');
        expect(wallet()).toEqual([]);
        expect(couponsGiven()).toEqual([[FRIEND, 600n]]);
        expect(referralOf(FRIEND)).toMatchObject({ status: 'QUALIFIED', costMinor: 600n });
      });

      it('pays the referrer alone when the friend is gone', async () => {
        p3.customerAccounts.erased.add(FRIEND);
        expect(await deliver(FRIEND)).toBe('issued');
        expect(wallet()).toEqual([[REFERRER, 700n]]);
        expect(couponsGiven()).toEqual([]);
        expect(referralOf(FRIEND).costMinor).toBe(700n);
      });

      it('ends without a reward when nobody is left', async () => {
        p3.customerAccounts.erased.add(REFERRER).add(FRIEND);
        expect(await deliver(FRIEND)).toBe('rejected');
        expect(referralOf(FRIEND)).toMatchObject({ status: 'EXPIRED', costMinor: null });
        expect(wallet()).toEqual([]);
        expect(couponsGiven()).toEqual([]);
      });

      it('tries again when the accounts cannot be read', async () => {
        p3.customerAccounts.down = true;
        expect(await deliver(FRIEND)).toBe('promotions.try-again');
        expect(referralOf(FRIEND).status).toBe('PENDING');
      });

      it('ends the coupon when the account goes while the reward is written', async () => {
        const seen = jest.spyOn(p3.customerAccounts, 'isStillThere');
        for (const answer of ['there', 'there', 'there', 'erased'] as const) {
          seen.mockResolvedValueOnce(answer);
        }
        expect(await deliver(FRIEND)).toBe('issued');
        expect([...p3.coupons.rows.values()]).toMatchObject([
          { customerAccountId: FRIEND, cancelledAt: clock.now() },
        ]);
      });

      it('gives no store credit to a referrer who goes while the reward is written', async () => {
        const seen = jest.spyOn(p3.customerAccounts, 'isStillThere');
        for (const answer of ['there', 'there', 'erased', 'there'] as const) {
          seen.mockResolvedValueOnce(answer);
        }
        expect(await deliver(FRIEND)).toBe('issued');
        expect(wallet()).toEqual([]);
        expect([...p3.credits.rows.values()]).toMatchObject([
          { status: 'FAILED', failureCode: 'promotions.account-deleted' },
        ]);
        expect([...p3.coupons.rows.values()]).toMatchObject([{ cancelledAt: null }]);
      });

      it('never pays them on a retry, also when the clean-up of the coupons fails', async () => {
        await publish({
          referrer: { creditMinor: '700', coupon: null },
          referee: { creditMinor: '200', coupon: null },
        });
        await joined(FRIEND_2);
        const seen = jest.spyOn(p3.customerAccounts, 'isStillThere');
        for (const answer of ['there', 'there', 'erased', 'there'] as const) {
          seen.mockResolvedValueOnce(answer);
        }
        jest.spyOn(p3.coupons, 'cancelAllOf').mockRejectedValue(new Error('database down'));
        const logged = jest.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
        const grant = jest
          .spyOn(p3.walletCredit, 'grant')
          .mockResolvedValue({ ok: false, error: { retry: true, code: 'wallet.unavailable' } });
        expect(await deliver(FRIEND_2)).toBe('promotions.try-again');
        expect(logged).toHaveBeenCalledWith(
          expect.objectContaining({ msg: 'promotions.referral.coupon-not-ended' }),
        );
        logged.mockRestore();
        grant.mockRestore();
        expect(await deliver(FRIEND_2)).toBe('issued');
        expect(wallet()).toEqual([[FRIEND_2, 200n]]);
      });

      it('decides nothing for a test program', async () => {
        await publish({ enabled: false });
        await publish({ testMode: true });
        await joined(FRIEND_2);
        p3.customerAccounts.erased.add(REFERRER).add(FRIEND_2);
        expect(await deliver(FRIEND_2)).toBe('pending');
        expect(referralOf(FRIEND_2).status).toBe('PENDING');
        expect(couponsGiven()).toEqual([]);
      });

      it('keeps the coupon when the accounts cannot be read afterwards', async () => {
        const seen = jest.spyOn(p3.customerAccounts, 'isStillThere').mockResolvedValue('unknown');
        seen.mockResolvedValueOnce('there').mockResolvedValueOnce('there');
        expect(await deliver(FRIEND)).toBe('issued');
        expect([...p3.coupons.rows.values()]).toMatchObject([{ cancelledAt: null }]);
      });
    });

    describe('while the order can still be returned', () => {
      const DAY = 24;
      const sellerOrderOf = (friend: Id<'Account'>) =>
        id<'SellerOrder'>(0x2100 + FRIENDS.indexOf(friend));
      const orderOf = (friend: Id<'Account'>) => id<'Order'>(0x1100 + FRIENDS.indexOf(friend));
      const pass = (hours: number) => clock.advance(Temporal.Duration.from({ hours }));
      /** The friend's order is delivered and can be returned for seven days. */
      const deliverWithReturns = async (friend: Id<'Account'>, goods = 8000n) => {
        p3.payoutAnchors.anchors.set(sellerOrderOf(friend), {
          sellerId: SELLER,
          eligibleAt: clock.now().add({ hours: 7 * DAY }),
        });
        return deliver(friend, goods);
      };
      /** What refunds left of the goods. */
      const keeps = async (friend: Id<'Account'>, goods: bigint) => {
        const order = { orderId: orderOf(friend), sellerOrderId: sellerOrderOf(friend) };
        const read = await p3.orderFacts.read(system, order);
        if (!read.known) throw new Error('no order');
        p3.orderFacts.add({ ...read.value, goodsPaid: money(goods, currency) });
      };
      const decide = async () => {
        const result = await decideDueReferrals(deps, system);
        if (!result.ok) throw new Error(result.error.code);
        return Object.fromEntries(Object.entries(result.value).filter(([, count]) => count > 0));
      };

      beforeEach(async () => {
        await publish();
        await joined(FRIEND);
      });

      it('gives nothing at the delivery and pays both once the return period is over', async () => {
        const dueAt = clock.now().add({ hours: 7 * DAY });
        expect(await deliverWithReturns(FRIEND)).toBe('pending');
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'WAITING',
          dueAt,
          decidedAt: null,
          qualifyingOrderId: orderOf(FRIEND),
          qualifyingSellerOrderId: sellerOrderOf(FRIEND),
        });
        // The buyers and the card providers are compared only when it is decided.
        expect(p3.referralSignals.calls).toBe(0);
        expect(await decide()).toEqual({});
        pass(7 * DAY);
        expect(await decide()).toEqual({ rewarded: 1 });
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'QUALIFIED',
          dueAt: null,
          costMinor: 1300n,
          qualifyingSellerOrderId: sellerOrderOf(FRIEND),
        });
        expect(wallet()).toEqual([[REFERRER, 700n]]);
        expect(couponsGiven()).toEqual([[FRIEND, 600n]]);
        expect(await decide()).toEqual({});
        expect(wallet()).toHaveLength(1);
      });

      it('pays nothing for an order that was returned, and lets the next one count', async () => {
        await deliverWithReturns(FRIEND);
        await keeps(FRIEND, 4999n);
        pass(7 * DAY);
        expect(await decide()).toEqual({ returned: 1 });
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'PENDING',
          dueAt: null,
          qualifyingOrderId: null,
          qualifyingSellerOrderId: null,
        });
        expect(wallet()).toEqual([]);
        expect(await deliverWithReturns(FRIEND)).toBe('pending');
        pass(7 * DAY);
        expect(await decide()).toEqual({ rewarded: 1 });
      });

      it('expires when the order was returned and the window to order has ended', async () => {
        await deliverWithReturns(FRIEND, 0n + 5000n);
        await keeps(FRIEND, 0n);
        pass(10 * DAY);
        expect(await decide()).toEqual({ returned: 1 });
        expect(referralOf(FRIEND)).toMatchObject({ status: 'EXPIRED', qualifyingOrderId: null });
      });

      it('still pays an order delivered in time whose return period ends after the window', async () => {
        pass(8 * DAY);
        await deliverWithReturns(FRIEND);
        pass(7 * DAY);
        expect(clock.now().epochMilliseconds).toBeGreaterThan(
          referralOf(FRIEND).expiresAt.epochMilliseconds,
        );
        expect(await decide()).toEqual({ rewarded: 1 });
      });

      it('compares the buyers at the end: a person looks, or one card refuses it', async () => {
        await joined(FRIEND_2);
        await deliverWithReturns(FRIEND);
        await deliverWithReturns(FRIEND_2);
        pass(7 * DAY);
        const matches = {
          [orderOf(FRIEND)]: { ...CLEAR, address: 'same' as const },
          [orderOf(FRIEND_2)]: { ...CLEAR, card: 'same' as const },
        };
        const compare = jest
          .spyOn(p3.referralSignals, 'compare')
          .mockImplementation((_context, { orderId, otherAccountId }) =>
            Promise.resolve(otherAccountId === REFERRER ? matches[orderId]! : CLEAR),
          );
        expect(await decide()).toEqual({ held: 1, rejected: 1 });
        compare.mockRestore();
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'HELD',
          holdReasons: ['SAME_ADDRESS'],
          dueAt: null,
          qualifyingOrderId: orderOf(FRIEND),
        });
        expect(referralOf(FRIEND_2)).toMatchObject({
          status: 'REJECTED',
          rejectReason: 'SAME_PAYMENT',
          qualifyingOrderId: orderOf(FRIEND_2),
        });
        expect(wallet()).toEqual([]);
      });

      it('waits on while the payout is held or a fact is missing, and ends with a lost dispute', async () => {
        await deliverWithReturns(FRIEND);
        pass(7 * DAY);
        const order = sellerOrderOf(FRIEND);
        p3.payoutAnchors.held.add(order);
        expect(await decide()).toEqual({ postponed: 1 });
        expect(await decide()).toEqual({});
        p3.payoutAnchors.held.delete(order);
        pass(6);
        p3.payoutAnchors.broken = true;
        expect(await decide()).toEqual({ postponed: 1 });
        p3.payoutAnchors.broken = false;
        pass(1);
        taxAnswered = false;
        expect(await decide()).toEqual({ postponed: 1 });
        taxAnswered = true;
        pass(6);
        p3.payoutAnchors.disputesLost.add(order);
        expect(await decide()).toEqual({ rejected: 1 });
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'REJECTED',
          rejectReason: 'ORDER_RETURNED',
        });
        expect(wallet()).toEqual([]);
      });

      it('decides nothing while promotions are off', async () => {
        await deliverWithReturns(FRIEND);
        pass(7 * DAY);
        const on = setting.row;
        setting.row = { ...on!, status: 'off' };
        expect(await decide()).toEqual({});
        setting.row = on;
        expect(await decide()).toEqual({ rewarded: 1 });
      });

      it('stops a run when promotions are turned off meanwhile', async () => {
        await joined(FRIEND_2);
        await deliverWithReturns(FRIEND);
        await deliverWithReturns(FRIEND_2);
        pass(7 * DAY);
        const grant = p3.walletCredit.grant.bind(p3.walletCredit);
        const spy = jest.spyOn(p3.walletCredit, 'grant').mockImplementation((...args) => {
          setting.row = { ...setting.row!, status: 'off' };
          return grant(...args);
        });
        expect(await decide()).toEqual({ rewarded: 1 });
        spy.mockRestore();
        expect(referralOf(FRIEND_2).status).toBe('WAITING');
      });

      it('pays nothing for an order that kept no goods, whatever the first order must be', async () => {
        await publish({ minFirstOrderMinor: '0' });
        await joined(FRIEND_2);
        expect(await deliver(FRIEND_2, 0n)).toBe('pending');
        expect(referralOf(FRIEND_2).status).toBe('PENDING');
      });

      it('retries a delivery whose payout release is not known yet', async () => {
        p3.payoutAnchors.broken = true;
        expect(await deliver(FRIEND)).toBe('promotions.try-again');
        expect(referralOf(FRIEND).status).toBe('PENDING');
      });

      it('waits when the accounts cannot be read, and pays only who is still there', async () => {
        await deliverWithReturns(FRIEND);
        pass(7 * DAY);
        p3.customerAccounts.down = true;
        expect(await decide()).toEqual({ postponed: 1 });
        expect(referralOf(FRIEND).status).toBe('WAITING');
        p3.customerAccounts.down = false;
        p3.customerAccounts.erased.add(REFERRER);
        pass(DAY);
        expect(await decide()).toEqual({ rewarded: 1 });
        expect(referralOf(FRIEND)).toMatchObject({ status: 'QUALIFIED', costMinor: 600n });
        expect(wallet()).toEqual([]);
        expect(couponsGiven()).toEqual([[FRIEND, 600n]]);
      });

      it('expires when both accounts were deleted while it waited', async () => {
        await deliverWithReturns(FRIEND);
        p3.customerAccounts.erased.add(REFERRER).add(FRIEND);
        pass(7 * DAY);
        expect(await decide()).toEqual({ rejected: 1 });
        expect(referralOf(FRIEND)).toMatchObject({ status: 'EXPIRED', costMinor: null });
        expect(wallet()).toEqual([]);
        expect(couponsGiven()).toEqual([]);
      });

      it('gives a waiting friend one of the places, and shows both buyers no more than before', async () => {
        await joined(FRIEND_2);
        await deliverWithReturns(FRIEND);
        await deliverWithReturns(FRIEND_2);
        expect(await viewMyReferral(deps, as('customer', REFERRER))).toMatchObject({
          value: { pending: 2, qualified: 0, earnedMinor: 0n },
        });
        expect(await viewReceivedInvite(deps, as('customer', FRIEND))).toMatchObject({
          value: { invite: { state: 'waiting' } },
        });
        expect(await join(FRIEND_3)).toEqual({
          ok: false,
          error: { code: 'promotions.referral-not-eligible' },
        });
        const page = await listReferralPage(deps, admin, { query: { view: 'return-period' } });
        expect(page).toMatchObject({
          value: { items: [{ status: 'WAITING' }, { status: 'WAITING' }] },
        });
      });
    });

    it('shows a buyer what the program gives now', async () => {
      await publish();
      expect(await viewMyReferral(deps, as('customer', REFERRER))).toMatchObject({
        value: {
          referrerRewardMinor: 700n,
          refereeRewardMinor: 600n,
          referrer: { creditMinor: 700n, coupon: null },
          referee: { creditMinor: null, coupon: { amountMinor: 600n, days: 10 } },
          minFirstOrderMinor: 5000n,
          maxRewarded: 2,
          qualifyWithinDays: 10,
          testMode: false,
        },
      });
    });

    it('counts what a referrer really got, credit and coupons, and none of the friend’s', async () => {
      const mine = async () => {
        const result = await viewMyReferral(deps, as('customer', REFERRER));
        if (!result.ok) throw new Error(result.error.code);
        return result.value;
      };
      await publish({
        referrer: {
          creditMinor: '700',
          coupon: { promotionId: coupon.id, amountMinor: '300', days: null },
        },
      });
      expect(await mine()).toMatchObject({ qualified: 0, earnedMinor: 0n });
      await joined(FRIEND);
      expect(await mine()).toMatchObject({ pending: 1, earnedMinor: 0n });
      expect(await deliver(FRIEND)).toBe('issued');
      expect(await mine()).toMatchObject({ pending: 0, qualified: 1, earnedMinor: 1000n });
      expect(await viewMyReferral(deps, as('customer', FRIEND))).toMatchObject({
        value: { earnedMinor: 0n },
      });
    });

    it('takes no more friends for a referrer who has all the rewarded ones allowed', async () => {
      await publish({ maxRewardedPerReferrer: 1 });
      await joined(FRIEND);
      await joined(FRIEND_2);
      expect(await deliver(FRIEND)).toBe('issued');
      expect(await join(FRIEND_3)).toEqual({
        ok: false,
        error: { code: 'promotions.referral-not-eligible' },
      });
      expect(referralOf(FRIEND_3)).toBeUndefined();
    });
  });

  describe('what a friend is told', () => {
    const visitor = testCallContext(market, 'anonymous', 'referral-visitor-abcdef');
    const notFound = { ok: false, error: { code: 'promotions.not-found' } };
    const invite = async (friend: Id<'Account'> = FRIEND) => {
      const result = await viewReceivedInvite(deps, as('customer', friend));
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };

    it('tells a visitor what the live program gives, with what its coupon asks for', async () => {
      expect(await viewReferralOffer(deps, visitor)).toEqual(notFound);
      const withMinimum = await couponPromotion({ minSpendMinor: '4000' });
      await publish({
        referee: {
          creditMinor: '200',
          coupon: { promotionId: withMinimum.id, amountMinor: '600', days: 10 },
        },
      });
      expect(await viewReferralOffer(deps, visitor)).toEqual({
        ok: true,
        value: {
          refereeRewardMinor: 800n,
          referee: {
            creditMinor: 200n,
            coupon: { amountMinor: 600n, days: 10, minSpendMinor: 4000n },
            points: null,
          },
          pointsName: null,
          currency,
          minFirstOrderMinor: 5000n,
          qualifyWithinDays: 10,
        },
      });
    });

    it('offers nothing in test mode, without the tax ruling, or once it is off', async () => {
      p3.orderHistory.lastOrder.set(FRIEND, null);
      await publish({ testMode: true });
      expect(await viewReferralOffer(deps, visitor)).toEqual(notFound);
      expect(await invite()).toEqual({ canJoin: false, invite: null });
      await publish();
      expect((await viewReferralOffer(deps, visitor)).ok).toBe(true);
      expect((await invite()).canJoin).toBe(true);
      taxAnswered = false;
      expect(await viewReferralOffer(deps, visitor)).toEqual(notFound);
      expect((await invite()).canJoin).toBe(false);
      expect(await viewMyReferral(deps, as('customer', REFERRER))).toMatchObject({
        value: { testMode: true },
      });
      taxAnswered = true;
      await publish({ enabled: false });
      expect(await viewReferralOffer(deps, visitor)).toEqual(notFound);
      expect((await invite()).canJoin).toBe(false);
    });

    it('needs no key for codes until a program is on', async () => {
      const keyless = { ...deps, codeCrypto: new FakeBatchCodeCrypto() };
      keyless.codeCrypto.available = false;
      const mine = () => viewMyReferral(keyless, as('customer', REFERRER));
      expect(await mine()).toEqual(notFound);
      expect(await viewReferralOffer(keyless, visitor)).toEqual(notFound);
      await publish();
      const unavailable = { ok: false, error: { code: 'promotions.unavailable' } };
      expect(await mine()).toEqual(unavailable);
      expect(await viewReferralOffer(keyless, visitor)).toEqual(unavailable);
    });

    it('lets only a customer join who has not ordered and was brought by nobody', async () => {
      await publish();
      // An unread order history offers nothing.
      expect((await invite()).canJoin).toBe(false);
      p3.orderHistory.lastOrder.set(FRIEND, T0);
      expect((await invite()).canJoin).toBe(false);
      p3.orderHistory.lastOrder.set(FRIEND, null);
      expect((await invite()).canJoin).toBe(true);
      await joined(FRIEND);
      expect((await invite()).canJoin).toBe(false);
    });

    it('shows the invite under its own terms, also after a change and a stop', async () => {
      await publish();
      const { expiresAt } = await joined(FRIEND);
      const own = {
        refereeRewardMinor: 600n,
        referee: {
          creditMinor: null,
          coupon: { amountMinor: 600n, days: 10, minSpendMinor: null },
          points: null,
        },
        pointsName: null,
        currency,
        minFirstOrderMinor: 5000n,
        expiresAt,
      };
      await publish({ minFirstOrderMinor: '9000', enabled: false });
      expect(await invite()).toEqual({ canJoin: false, invite: { state: 'waiting', ...own } });
      expect(await deliver(FRIEND)).toBe('issued');
      expect(await invite()).toEqual({
        canJoin: false,
        invite: { state: 'rewarded', ...own, expiresAt: null },
      });
    });

    it('says neither that a person looks at it nor why it ended', async () => {
      await publish();
      const { expiresAt } = await joined(FRIEND);
      p3.referralSignals.matches = { ...CLEAR, address: 'same' };
      expect(await deliver(FRIEND)).toBe('held');
      expect((await invite()).invite).toMatchObject({ state: 'waiting', expiresAt });
      await joined(FRIEND_2);
      p3.referralSignals.matches = { ...CLEAR, card: 'same' };
      expect(await deliver(FRIEND_2)).toBe('rejected');
      expect((await invite(FRIEND_2)).invite).toMatchObject({ state: 'ended', expiresAt: null });
      await joined(FRIEND_3);
      clock.advance(Temporal.Duration.from({ hours: 24 * 10 }));
      expect((await invite(FRIEND_3)).invite).toMatchObject({ state: 'ended', expiresAt: null });
      // The held one has no order left to place either: a day gone by is not told.
      expect((await invite()).invite).toMatchObject({ state: 'waiting', expiresAt: null });
      expect(Object.keys((await invite(FRIEND_2)).invite!).sort()).toEqual([
        'currency',
        'expiresAt',
        'minFirstOrderMinor',
        'pointsName',
        'referee',
        'refereeRewardMinor',
        'state',
      ]);
    });

    it('answers a customer only', async () => {
      await publish();
      expect(await viewReceivedInvite(deps, visitor)).toMatchObject({
        error: { code: 'access.denied' },
      });
      expect(await viewReceivedInvite(deps, admin)).toMatchObject({
        error: { code: 'access.denied' },
      });
    });
  });

  describe('points as a reward', () => {
    /** 500 points are worth 5.00. */
    const OPEN: InvitePointsNow = {
      known: true,
      open: true,
      name: 'Mondapoint',
      price: { points: 500, amountMinor: 500n },
    };
    const CLOSED: InvitePointsNow = { ...OPEN, open: false };
    const POINTS = {
      referrer: { creditMinor: '700', coupon: null, points: 500 },
      referee: { creditMinor: null, coupon: null, points: 300 },
    };
    const promised = () =>
      p3.outbox.events
        .filter(({ type }) => type === ReferralPointsEarned.type)
        .map((e) => e.payload);
    const visitor = testCallContext(market, 'anonymous', 'referral-visitor-abcdef');
    beforeEach(() => {
      p3.invitePoints.answer = OPEN;
    });

    it('counts them with their price of the day in the version, the audit and the cost check', async () => {
      const first = await publish(POINTS);
      expect(first).toMatchObject({
        referrer: { creditMinor: 700n, points: { count: 500, worthMinor: 500n } },
        referee: { creditMinor: null, points: { count: 300, worthMinor: 300n } },
      });
      expect(entries[0]!.after).toMatchObject({ referrerPoints: 500, refereePoints: 300 });
      const preview = await previewReferralProgram(deps, admin, terms(POINTS));
      expect(preview).toMatchObject({
        ok: true,
        value: { fields: [], cost: { friendsAMonth: 6n } },
      });
      // The same number at another price is another promise of money.
      p3.invitePoints.answer = { ...OPEN, price: { points: 500, amountMinor: 400n } };
      expect(await publish(POINTS)).toMatchObject({ version: 2 });
    });

    it('is published only with a price, and for real only while the points program is open', async () => {
      stepUp.fresh = true;
      p3.invitePoints.answer = CLOSED;
      const shut = [
        { path: 'referrer.points', code: 'not-open' },
        { path: 'referee.points', code: 'not-open' },
      ];
      expect(await previewReferralProgram(deps, admin, terms(POINTS))).toMatchObject({
        value: { fields: shut },
      });
      expect(await tryPublish(POINTS)).toMatchObject({ error: { fields: shut } });
      p3.invitePoints.answer = { ...CLOSED, price: null };
      expect(await tryPublish({ ...POINTS, testMode: true })).toMatchObject({
        error: { fields: shut.map(({ path }) => ({ path, code: 'no-price' })) },
      });
      p3.invitePoints.answer = { known: false };
      const unavailable = { ok: false, error: { code: 'promotions.unavailable' } };
      expect(await tryPublish(POINTS)).toEqual(unavailable);
      expect(await previewReferralProgram(deps, admin, terms(POINTS))).toEqual(unavailable);
      expect(stepUp.spent).toHaveLength(0);
      // A reward without points does not need the answer.
      expect((await tryPublish()).ok).toBe(true);
      p3.invitePoints.answer = CLOSED;
      stepUp.fresh = true;
      expect((await tryPublish({ ...POINTS, testMode: true })).ok).toBe(true);
    });

    it('promises each side its points once, beside the credit, and counts their cost', async () => {
      await publish(POINTS);
      await joined(FRIEND);
      expect(await deliver(FRIEND)).toBe('issued');
      const referral = referralOf(FRIEND);
      expect(referral).toMatchObject({ status: 'QUALIFIED', costMinor: 1500n });
      expect(wallet()).toEqual([[REFERRER, 700n]]);
      const earned = [
        { referralId: referral.id, side: 'referrer', accountId: REFERRER, points: 500 },
        { referralId: referral.id, side: 'referee', accountId: FRIEND, points: 300 },
      ];
      expect(p3.referralPoints.rows).toMatchObject(earned);
      expect(promised()).toMatchObject(earned);
      await deliver(FRIEND);
      expect(promised()).toHaveLength(2);
      expect(await viewMyReferral(deps, as('customer', REFERRER))).toMatchObject({
        value: { earnedMinor: 700n, earnedPoints: 500, pointsName: 'Mondapoint' },
      });
    });

    it('tells buyers of money and points apart', async () => {
      await publish(POINTS);
      expect(await viewReferralOffer(deps, visitor)).toMatchObject({
        value: {
          refereeRewardMinor: 0n,
          referee: { creditMinor: null, coupon: null, points: 300 },
          pointsName: 'Mondapoint',
        },
      });
      await joined(FRIEND);
      const received = await viewReceivedInvite(deps, as('customer', FRIEND));
      expect(received).toMatchObject({ value: { invite: { referee: { points: 300 } } } });
    });

    it('shows a rewarded friend what was given, also once points are worth more', async () => {
      const most = Number(limits.maxRewardMinor);
      await publish({
        monthlyBudgetMinor: String(most * 4),
        referee: { creditMinor: null, coupon: null, points: most },
      });
      await joined(FRIEND);
      expect(await deliver(FRIEND)).toBe('issued');
      p3.invitePoints.answer = { ...OPEN, price: { points: 500, amountMinor: 1000n } };
      expect(await viewReceivedInvite(deps, as('customer', FRIEND))).toMatchObject({
        value: { invite: { state: 'rewarded', referee: { points: most } } },
      });
    });

    it('tells the name of the points only beside points', async () => {
      await publish();
      const unnamed = { value: { pointsName: null } };
      expect(await viewReferralOffer(deps, visitor)).toMatchObject(unnamed);
      expect(await viewMyReferral(deps, as('customer', REFERRER))).toMatchObject(unnamed);
    });

    it('promises nothing while points cannot be used, and holds what was promised', async () => {
      await publish(POINTS);
      await joined(FRIEND);
      p3.invitePoints.answer = CLOSED;
      const none = { ok: false, error: { code: 'promotions.not-found' } };
      expect(await viewReferralOffer(deps, visitor)).toEqual(none);
      expect(await viewMyReferral(deps, as('customer', REFERRER))).toEqual(none);
      expect(await deliver(FRIEND)).toBe('held');
      expect(referralOf(FRIEND).holdReasons).toEqual(['REWARD_UNAVAILABLE']);
      expect(promised()).toHaveLength(0);
      expect(wallet()).toEqual([]);
    });

    it('says and decides nothing while loyalty does not answer', async () => {
      await publish(POINTS);
      await joined(FRIEND);
      p3.invitePoints.answer = { known: false };
      const unavailable = { ok: false, error: { code: 'promotions.unavailable' } };
      expect(await viewReferralOffer(deps, visitor)).toEqual(unavailable);
      expect(await viewMyReferral(deps, as('customer', REFERRER))).toEqual(unavailable);
      expect(await join(FRIEND_2).catch(() => 'no code')).toBe('no code');
      expect(await deliver(FRIEND)).toBe('promotions.try-again');
      expect(referralOf(FRIEND).status).toBe('PENDING');
    });

    it('gives no points in test mode', async () => {
      await publish({ ...POINTS, testMode: true });
      await joined(FRIEND);
      expect(await deliver(FRIEND)).toBe('recorded');
      expect(p3.referralPoints.rows).toHaveLength(0);
      expect(promised()).toHaveLength(0);
    });

    it('stays in the hard cap when points became worth more, and says so beforehand', async () => {
      const most = Number(limits.maxRewardMinor);
      await publish({
        monthlyBudgetMinor: String(most * 4),
        referee: { creditMinor: null, coupon: null, points: most },
      });
      await joined(FRIEND);
      p3.invitePoints.answer = { ...OPEN, price: { points: 500, amountMinor: 1000n } };
      expect(await viewReferralOffer(deps, visitor)).toMatchObject({
        value: { referee: { points: most / 2 } },
      });
      expect(await deliver(FRIEND)).toBe('issued');
      expect(promised()).toMatchObject([{ points: most / 2 }]);
      expect(referralOf(FRIEND).costMinor).toBe(700n + limits.maxRewardMinor);
    });
  });

  describe('the review of held referrals', () => {
    const held = async (friend: Id<'Account'> = FRIEND) => {
      if (p3.referralTerms.versions.length === 0) await publish();
      await joined(friend);
      p3.referralSignals.matches = { ...CLEAR, address: 'same' };
      expect(await deliver(friend)).toBe('held');
      entries.length = 0;
      p3.outbox.events.length = 0;
      return referralOf(friend).id;
    };
    const lastLook = (referralId: Id<'Referral'>) =>
      p3.referrals.rows.get(referralId)?.lastCheck?.at.toString() ?? null;
    const release = (referralId: Id<'Referral'>, seenCheckAt = lastLook(referralId)) =>
      requestReferralRelease(deps, admin, { referralId, seenCheckAt });
    const work = async (referralId: Id<'Referral'>) => {
      const result = await checkHeldReferral(deps, system, { delivery: delivery(), referralId });
      return result.ok ? result.value.outcome : result.error.code;
    };
    const asked = () =>
      p3.outbox.events.filter((one) => one.type === 'promotions.referral-check-requested.v1');

    it('pays a doubt a person has seen, in the worker, and records who released it', async () => {
      const referralId = await held();
      expect(await release(referralId)).toEqual({ ok: true, value: { referralId } });
      expect(referralOf(FRIEND)).toMatchObject({ status: 'HELD', releaseRequest: { by: ADMIN } });
      expect(asked()).toMatchObject([{ payload: { referralId } }]);
      expect(wallet()).toEqual([]);
      // Asked again while the worker is on it: nothing more.
      await release(referralId);
      expect(asked()).toHaveLength(1);

      expect(await work(referralId)).toBe('issued');
      expect(referralOf(FRIEND)).toMatchObject({
        status: 'QUALIFIED',
        decidedBy: ADMIN,
        costMinor: 1300n,
        releaseRequest: null,
        lastCheck: { findings: ['SAME_ADDRESS'] },
      });
      expect(wallet()).toEqual([[REFERRER, 700n]]);
      expect(couponsGiven()).toEqual([[FRIEND, 600n]]);
      expect(entries.map((one) => one.action)).toEqual([
        'promotions.referral.release-requested',
        'promotions.referral.released',
        'promotions.coupon.granted',
      ]);
      expect(entries[1]).toMatchObject({
        after: { requestedBy: ADMIN, heldFor: ['same-address'] },
      });
      expect(await work(referralId)).toBe('nothing');
      expect(await release(referralId)).toEqual({
        ok: false,
        error: { code: 'promotions.referral-decided' },
      });
    });

    it('pays only who still has an account, and nobody when both are gone', async () => {
      const referralId = await held();
      await release(referralId);
      p3.customerAccounts.down = true;
      expect(await work(referralId)).toBe('promotions.try-again');
      p3.customerAccounts.down = false;
      p3.customerAccounts.erased.add(REFERRER).add(FRIEND);
      expect(await work(referralId)).toBe('held');
      expect(referralOf(FRIEND).lastCheck?.findings).toContain('NOT_PAYABLE');
      p3.customerAccounts.erased.delete(FRIEND);
      await release(referralId);
      expect(await work(referralId)).toBe('issued');
      expect(referralOf(FRIEND)).toMatchObject({ status: 'QUALIFIED', costMinor: 600n });
      expect(wallet()).toEqual([]);
      expect(couponsGiven()).toEqual([[FRIEND, 600n]]);
    });

    it('pays over what two friends share, once a person has seen it', async () => {
      await publish();
      await joined(FRIEND_2);
      await deliver(FRIEND_2);
      p3.referralSignals.friends.set(FRIEND_2, { card: 'same' });
      await joined(FRIEND);
      expect(await deliver(FRIEND)).toBe('held');
      const { id: referralId } = referralOf(FRIEND);
      await release(referralId);
      expect(await work(referralId)).toBe('issued');
      expect(referralOf(FRIEND)).toMatchObject({
        status: 'QUALIFIED',
        lastCheck: { findings: ['FRIENDS_SAME_CARD'] },
      });
    });

    it.each([
      ['one card for both', 'SAME_CARD'],
      ['one card for both, before', 'SAME_CARD'],
      ['another source', 'OTHER_SOURCE'],
      ['goods given back', 'ORDER_RETURNED'],
      ['a payout hold', 'ORDER_ON_HOLD'],
      ['a lost dispute', 'ORDER_DISPUTED'],
      ['the cap', 'CAP_REACHED'],
      ['no tax ruling', 'NOT_PAYABLE'],
      ['promotions off', 'NOT_PAYABLE'],
      ['the budget', 'BUDGET_USED'],
      ['the coupon', 'REWARD_UNAVAILABLE'],
      ['a doubt that is new', 'SAME_PHONE'],
    ] as const)('puts it back when the look finds %s', async (_name, finding) => {
      const referralId = await held();
      const sellerOrderId = referralOf(FRIEND).qualifyingSellerOrderId!;
      await release(referralId);
      switch (_name) {
        case 'one card for both':
          p3.referralSignals.matches = { ...CLEAR, card: 'same' };
          break;
        case 'another source':
          p3.accountSources.rows.set(FRIEND, { kind: 'SELLER', sellerId: SELLER });
          break;
        case 'goods given back': {
          const order = p3.orderFacts.orders.get(sellerOrderId)!;
          p3.orderFacts.add({ ...order, goodsPaid: money(4999n, currency) });
          break;
        }
        case 'a payout hold':
          p3.payoutAnchors.held.add(sellerOrderId);
          break;
        case 'a lost dispute':
          p3.payoutAnchors.disputesLost.add(sellerOrderId);
          break;
        case 'the cap':
          for (const friend of [FRIEND_2, FRIEND_3]) {
            p3.referralSignals.matches = CLEAR;
            await joined(friend);
            expect(await deliver(friend)).toBe('issued');
          }
          break;
        case 'one card for both, before':
          p3.referralSignals.matches = { ...CLEAR, address: 'same', card: 'same' };
          expect(await work(referralId)).toBe('held');
          // This look cannot read the cards, and somebody asked again without a look at the row.
          p3.referralSignals.matches = { ...CLEAR, address: 'same', card: 'unknown' };
          await release(referralId);
          expect(await work(referralId)).toBe('held');
          // The referrer has paid with other cards since.
          p3.referralSignals.matches = { ...CLEAR, address: 'same' };
          await release(referralId);
          break;
        case 'no tax ruling':
          taxAnswered = false;
          break;
        case 'promotions off':
          setting.row = { status: 'off' } as MemoryPromotionsSetting['row'];
          break;
        case 'the budget':
          await publish({
            monthlyBudgetMinor: '1300',
            referrer: { creditMinor: '1', coupon: null },
          });
          p3.referrals.rows.set(id<'Referral'>(1), {
            ...referralOf(FRIEND),
            id: id<'Referral'>(1),
            refereeAccountId: FRIEND_2,
            status: 'QUALIFIED',
            decidedAt: clock.now(),
            costMinor: 1n,
          });
          break;
        case 'the coupon':
          promotions.records.set(coupon.id, { ...coupon, status: 'PAUSED' });
          break;
        case 'a doubt that is new':
          p3.referralSignals.matches = { ...CLEAR, phone: 'same' };
          break;
      }
      const paid = wallet().length;
      expect(await work(referralId)).toBe('held');
      expect(referralOf(FRIEND)).toMatchObject({ status: 'HELD', releaseRequest: null });
      expect(referralOf(FRIEND).lastCheck!.findings).toContain(finding);
      expect(wallet()).toHaveLength(paid);
      expect(entries.at(-1)).toMatchObject({
        action: 'promotions.referral.release-stopped',
        after: { requestedBy: ADMIN },
      });
    });

    it('releases a doubt once a person has seen it in the last look', async () => {
      const referralId = await held();
      p3.referralSignals.matches = { ...CLEAR, phone: 'same' };
      expect(await compareReferralAgain(deps, admin, { referralId })).toMatchObject({ ok: true });
      expect(asked()).toHaveLength(1);
      expect(await work(referralId)).toBe('held');
      expect(entries).toHaveLength(0);
      await release(referralId);
      expect(await work(referralId)).toBe('issued');
    });

    it('releases only what the admin has seen', async () => {
      const referralId = await held();
      p3.referralSignals.matches = { ...CLEAR, address: 'same', phone: 'same' };
      await release(referralId);
      expect(await work(referralId)).toBe('held');
      // The page still shows the row as it was before that look.
      const changed = { ok: false, error: { code: 'promotions.referral-changed' } };
      expect(await release(referralId, null)).toEqual(changed);
      expect(await release(referralId, T0.toString())).toEqual(changed);
      expect(referralOf(FRIEND).releaseRequest).toBeNull();
      expect(await release(referralId, 'yesterday')).toMatchObject({
        error: { fields: [{ path: 'seenCheckAt', code: 'value' }] },
      });
      expect((await release(referralId)).ok).toBe(true);
      expect(await work(referralId)).toBe('issued');
    });

    it('looks again at most once a minute, and not while a release waits', async () => {
      const referralId = await held();
      const again = () => compareReferralAgain(deps, admin, { referralId });
      await again();
      await work(referralId);
      expect((await again()).ok).toBe(true);
      expect(asked()).toHaveLength(1);
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      await again();
      expect(asked()).toHaveLength(2);
      // Of clicks before a look ended only the first makes one.
      await work(referralId);
      p3.referralSignals.matches = { ...CLEAR, phone: 'same' };
      expect(await work(referralId)).toBe('nothing');
      expect(referralOf(FRIEND).lastCheck!.findings).toEqual(['SAME_ADDRESS']);
      await release(referralId);
      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      await again();
      expect(asked()).toHaveLength(3);
    });

    it('keeps the budget of an older program at a release too', async () => {
      const older = olderReferralPromotion(
        {
          type: 'REFERRAL',
          name: 'Older',
          funding: 'PLATFORM',
          startsAt: T0.subtract({ hours: 24 }).toString(),
          reward: { kind: 'FIXED', amountMinor: '700' },
          refereeRewardMinor: '600',
          maxUsesPerCustomer: 5,
          budgetMinor: '1300',
          testMode: false,
        },
        { id: id<'Promotion'>(0x01d), currency, createdByAccountId: ADMIN, createdAt: T0 },
      );
      await promotions.insert(market, older);
      await joined(FRIEND);
      await joined(FRIEND_2);
      p3.referralSignals.matches = { ...CLEAR, address: 'same' };
      expect(await deliver(FRIEND)).toBe('held');
      expect(await deliver(FRIEND_2)).toBe('held');
      // Both were held when the budget had room for one.
      for (const friend of [FRIEND, FRIEND_2]) await release(referralOf(friend).id);
      expect(await work(referralOf(FRIEND).id)).toBe('issued');
      expect(await work(referralOf(FRIEND_2).id)).toBe('held');
      expect(referralOf(FRIEND_2).lastCheck!.findings).toContain('BUDGET_USED');
      expect(wallet()).toHaveLength(2);

      // Once a program is published an admin can still stop the older one, never the program.
      await publish();
      const program = p3.referralTerms.versions[0]!.promotionId;
      const change = (promotionId: Id<'Promotion'>, pause: boolean) =>
        changePause(deps, admin, { promotionId }, 'admin', pause);
      const notEditable = { ok: false, error: { code: 'promotions.not-editable' } };
      expect(await change(program, true)).toEqual(notEditable);
      expect((await change(older.id, true)).ok).toBe(true);
      expect(await change(older.id, false)).toEqual(notEditable);
    });

    it('waits when a fact cannot be read, and finishes after a wallet fault', async () => {
      const referralId = await held();
      await release(referralId);
      p3.payoutAnchors.broken = true;
      expect(await work(referralId)).toBe('promotions.try-again');
      p3.payoutAnchors.broken = false;
      p3.walletCredit.failure = { code: 'wallet.unavailable', retry: true };
      expect(await work(referralId)).toBe('promotions.try-again');
      expect(referralOf(FRIEND).status).toBe('QUALIFIED');
      expect(await work(referralId)).toBe('issued');
      expect(wallet()).toEqual([[REFERRER, 700n]]);
      expect(couponsGiven()).toHaveLength(1);
    });

    it('lets a lost request be made again after an hour', async () => {
      const referralId = await held();
      await release(referralId);
      clock.advance(Temporal.Duration.from({ minutes: 60 }));
      await release(referralId);
      expect(asked()).toHaveLength(2);
    });

    it('refuses for good with a reason, also while promotions are off', async () => {
      const referralId = await held();
      await release(referralId);
      setting.row = { status: 'off' } as MemoryPromotionsSetting['row'];
      expect(
        await refuseReferral(deps, admin, { referralId, reason: 'BUDGET_EXHAUSTED' }),
      ).toMatchObject({ error: { fields: [{ path: 'reason', code: 'value' }] } });
      const refused = await refuseReferral(deps, admin, { referralId, reason: 'OTHER_SOURCE' });
      expect(refused.ok).toBe(true);
      expect(referralOf(FRIEND)).toMatchObject({
        status: 'REJECTED',
        rejectReason: 'OTHER_SOURCE',
        decidedBy: ADMIN,
      });
      expect(entries.at(-1)).toMatchObject({
        action: 'promotions.referral.refused',
        after: { reason: 'other-source' },
      });
      setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
      expect(await work(referralId)).toBe('nothing');
      expect(wallet()).toEqual([]);
    });

    describe('opened again after a refusal', () => {
      /** Refused by the system at the delivery: one card paid for both. */
      const refusedByCard = async () => {
        await publish();
        await joined(FRIEND);
        p3.referralSignals.matches = { ...CLEAR, card: 'same' };
        expect(await deliver(FRIEND)).toBe('rejected');
        entries.length = 0;
        p3.outbox.events.length = 0;
        return referralOf(FRIEND).id;
      };
      const reopen = (referralId: Id<'Referral'>, extra: object = {}) =>
        reopenReferral(deps, admin, {
          referralId,
          reason: 'SHARED_CARD',
          ticketRef: 'SUP-1042',
          ...extra,
        });

      it('waits for a person with what it was refused for, and pays only after a release', async () => {
        const referralId = await refusedByCard();
        const refusedAt = referralOf(FRIEND).decidedAt!;
        clock.advance(Temporal.Duration.from({ hours: 1 }));
        expect(await reopen(referralId)).toEqual({
          ok: false,
          error: {
            code: 'second-factor.required',
            actionKey: 'promotions.referral.reopen',
            subject: referralId,
          },
        });
        expect(referralOf(FRIEND).status).toBe('REJECTED');

        stepUp.fresh = true;
        expect(await reopen(referralId)).toEqual({ ok: true, value: { referralId } });
        expect(stepUp.subjects.at(-1)).toBe(referralId);
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'HELD',
          rejectReason: null,
          decidedAt: null,
          holdReasons: ['REOPENED'],
          lastCheck: { at: refusedAt, findings: ['SAME_CARD'] },
          reopened: {
            by: ADMIN,
            from: 'SAME_PAYMENT',
            reason: 'SHARED_CARD',
            ticketRef: 'SUP-1042',
          },
        });
        expect(entries).toMatchObject([
          {
            action: 'promotions.referral.reopened',
            after: { refusedFor: 'same-payment', reason: 'shared-card' },
          },
        ]);
        expect(asked()).toHaveLength(1);
        // The look nobody released pays nothing.
        expect(await work(referralId)).toBe('held');
        expect(wallet()).toEqual([]);

        await release(referralId);
        expect(await work(referralId)).toBe('issued');
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'QUALIFIED',
          decidedBy: ADMIN,
          lastCheck: { findings: ['SAME_CARD'] },
        });
        expect(wallet()).toEqual([[REFERRER, 700n]]);
      });

      it('overrules only the card: every other block still stops the release', async () => {
        const referralId = await refusedByCard();
        stepUp.fresh = true;
        await reopen(referralId);
        const { qualifyingSellerOrderId } = referralOf(FRIEND);
        p3.payoutAnchors.disputesLost.add(qualifyingSellerOrderId!);
        await release(referralId);
        expect(await work(referralId)).toBe('held');
        await release(referralId);
        expect(await work(referralId)).toBe('held');
        expect(wallet()).toEqual([]);
      });

      it('shows every other doubt beside the card, and pays over none that was not seen', async () => {
        await publish();
        await joined(FRIEND_2);
        await deliver(FRIEND_2);
        await joined(FRIEND);
        p3.referralSignals.matches = { address: 'same', phone: 'same', card: 'same' };
        p3.referralSignals.friends.set(FRIEND_2, { card: 'same' });
        expect(await deliver(FRIEND)).toBe('rejected');
        const paid = wallet().length;
        const { id: referralId } = referralOf(FRIEND);
        stepUp.fresh = true;
        await reopen(referralId);
        // Released on the card alone, before the worker's first look.
        await release(referralId);
        expect(await work(referralId)).toBe('held');
        expect(wallet()).toHaveLength(paid);
        expect(referralOf(FRIEND).lastCheck!.findings).toEqual(
          expect.arrayContaining(['SAME_CARD', 'SAME_ADDRESS', 'SAME_PHONE', 'FRIENDS_SAME_CARD']),
        );
        await release(referralId);
        expect(await work(referralId)).toBe('issued');
        const released = entries.find((one) => one.action === 'promotions.referral.released')!;
        expect(released).toMatchObject({ after: { reopenedBy: ADMIN, requestedBy: ADMIN } });
        expect((released.after as { findings: string[] }).findings).toContain('same-card');
      });

      it('forgets a release that was wanted before the refusal', async () => {
        const referralId = await held();
        await release(referralId);
        await refuseReferral(deps, admin, { referralId, reason: 'NOT_GENUINE' });
        stepUp.fresh = true;
        await reopen(referralId, { reason: 'WRONG_DECISION' });
        expect(referralOf(FRIEND)).toMatchObject({
          status: 'HELD',
          releaseRequest: null,
          holdReasons: ['SAME_ADDRESS', 'REOPENED'],
          reopened: { from: 'NOT_GENUINE' },
        });
        expect(await work(referralId)).toBe('held');
        expect(wallet()).toEqual([]);
      });

      it('happens once, and only for a refused one', async () => {
        const once = { ok: false, error: { code: 'promotions.referral-not-reopenable' } };
        const referralId = await refusedByCard();
        stepUp.fresh = true;
        await reopen(referralId);
        stepUp.fresh = true;
        expect(await reopen(referralId)).toEqual(once);
        await refuseReferral(deps, admin, { referralId, reason: 'SAME_PAYMENT' });
        expect(await reopen(referralId)).toEqual(once);
        expect(stepUp.fresh).toBe(true);
      });

      it('wants a reason and a ticket, promotions that are on, and an admin who is neither buyer', async () => {
        const referralId = await refusedByCard();
        stepUp.fresh = true;
        for (const [extra, path, code] of [
          [{ reason: 'NOT_GENUINE' }, 'reason', 'value'],
          [{ ticketRef: '' }, 'ticketRef', 'format'],
          [{ ticketRef: 'mina@example.com' }, 'ticketRef', 'format'],
          [{ ticketRef: '4111-1111-1111-1111' }, 'ticketRef', 'format'],
        ] as const) {
          expect(await reopen(referralId, extra)).toMatchObject({
            error: { fields: [{ path, code }] },
          });
        }
        p3.customerAccounts.own = 'own';
        expect(await reopen(referralId)).toMatchObject({
          error: { code: 'promotions.own-account' },
        });
        p3.customerAccounts.own = 'other';
        expect(await reopenReferral(deps, as('customer', FRIEND), { referralId })).toMatchObject({
          error: { code: 'access.denied' },
        });
        setting.row = { status: 'off' } as MemoryPromotionsSetting['row'];
        expect(await reopen(referralId)).toMatchObject({ error: { code: 'promotions.disabled' } });
        expect(referralOf(FRIEND).status).toBe('REJECTED');
        expect(stepUp.fresh).toBe(true);
      });
    });

    it('is not for one of the two people, a customer, or a referral that is not held', async () => {
      const referralId = await held();
      const input = { referralId, reason: 'NOT_GENUINE', seenCheckAt: null };
      const all = [requestReferralRelease, compareReferralAgain, refuseReferral];
      for (const [answer, error] of [
        ['own', 'promotions.own-account'],
        ['unknown', 'promotions.unavailable'],
      ] as const) {
        p3.customerAccounts.own = answer;
        for (const act of all) {
          expect(await act(deps, admin, input)).toEqual({ ok: false, error: { code: error } });
        }
      }
      p3.customerAccounts.own = 'other';
      for (const act of all) {
        expect(await act(deps, as('customer', REFERRER), input)).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
        expect(await act(deps, admin, { ...input, referralId: id(0x999) })).toEqual({
          ok: false,
          error: { code: 'promotions.not-found' },
        });
      }
    });
  });

  describe('the list', () => {
    const list = async (query: Record<string, string> = {}) => {
      const result = await listReferralPage(deps, admin, { query });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    beforeEach(async () => {
      await publish();
      await joined(FRIEND);
      await joined(FRIEND_2);
      await joined(FRIEND_3);
      await deliver(FRIEND);
      p3.referralSignals.matches = { ...CLEAR, address: 'same' };
      await deliver(FRIEND_2);
    });

    it('shows the tabs with their counts, and an overdue one as expired', async () => {
      expect((await list()).items).toHaveLength(3);
      expect((await list({ view: 'review' })).items).toMatchObject([
        { id: referralOf(FRIEND_2).id, holdReasons: ['SAME_ADDRESS'], terms: { version: 1 } },
      ]);
      expect(await countReferralList(deps, admin, { query: {} })).toEqual({
        ok: true,
        value: {
          all: 3,
          waiting: 1,
          'return-period': 0,
          review: 1,
          rewarded: 1,
          refused: 0,
          expired: 0,
        },
      });
      clock.advance(Temporal.Duration.from({ hours: 241 }));
      expect((await list({ view: 'expired' })).items).toMatchObject([{ status: 'EXPIRED' }]);
      expect((await list({ view: 'waiting' })).items).toEqual([]);
    });

    it('sorts, filters, searches by id and pages', async () => {
      expect((await list({ sort: 'held' })).items[0]!.id).toBe(referralOf(FRIEND_2).id);
      expect((await list({ reason: 'SAME_ADDRESS' })).total).toBe(1);
      expect((await list({ refusal: 'NOT_GENUINE' })).total).toBe(0);
      expect((await list({ customer: FRIEND })).total).toBe(1);
      expect((await list({ q: REFERRER })).total).toBe(3);
      expect((await list({ q: referralOf(FRIEND).qualifyingOrderId! })).total).toBe(1);
      expect((await list({ q: 'somebody' })).items).toEqual([]);
      expect(await list({ pageSize: '2', paging: 'prev-next' })).toMatchObject({
        total: null,
        hasNext: true,
        items: [{}, {}],
      });
    });

    it('names nobody to a caller who may not see customers', async () => {
      seesCustomers = false;
      expect((await list()).items.map((one) => one.people)).toEqual([null, null, null]);
      expect((await list({ q: REFERRER })).total).toBe(0);
      const denied = { ok: false, error: { code: 'access.denied' } };
      expect(await listReferralPage(deps, admin, { query: { customer: FRIEND } })).toEqual(denied);
      expect(await countReferralList(deps, admin, { query: { customer: FRIEND } })).toEqual(denied);
      expect(await exportReferralList(deps, admin, { query: { columns: 'people' } })).toEqual(
        denied,
      );
    });

    it('exports the chosen rows or what the tab holds', async () => {
      const read = async (query: Record<string, string>) => {
        const file = await exportReferralList(deps, admin, { query });
        if (!file.ok) return file.error.code;
        const parts: Buffer[] = [];
        for await (const chunk of file.value.chunks) parts.push(Buffer.from(chunk));
        return Buffer.concat(parts).toString('utf8').trim().split('\r\n');
      };
      const rows = await read({ view: 'review', columns: 'people,status,reasons,cost' });
      expect(rows).toHaveLength(2);
      expect(rows[1]).toContain(`${REFERRER},${FRIEND_2},Needs review,Same delivery address`);
      expect(await read({ ids: referralOf(FRIEND).id, columns: 'status' })).toHaveLength(2);
      expect(await read({ ids: id(0x999) })).toBe('promotions.not-found');
    });

    it('refuses what it does not know', async () => {
      const bad = await listReferralPage(deps, admin, { query: { view: 'mine' } });
      expect(bad).toMatchObject({ error: { fields: [{ path: 'view' }] } });
      const unknown = await listReferralPage(deps, admin, { query: { status: 'HELD' } });
      expect(unknown).toMatchObject({ error: { fields: [{ code: 'unknown-field' }] } });
    });
  });
});
