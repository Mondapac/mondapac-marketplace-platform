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
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { generateBatchCodes } from './batch-code-flow';
import { approvePromotion, declinePromotion } from './promotion-approval-flow';
import type { PromotionListDependencies } from './promotions-dependencies';
import { quote } from './quote-flow';
import { viewOne } from './read-flow';
import { changePause, createPromotion, editPromotion, setBudget } from './write-flow';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// A platform promotion that can give one buyer more than a gift coupon may waits for a second admin,
// in both Market fixtures (AU: 20.00; ZZ: 30.00). What one buyer can get is in person-worth.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SECOND = id<'Account'>(0xae);
const THIRD = id<'Account'>(0xaf);
const BUYER = id<'Account'>(0xc1);

describe.each([['AU'], ['ZZ']] as const)(
  'a promotion above the limit for one buyer in market %s',
  (code) => {
    const market = testMarketContext(code, 'default');
    const settings = policy.settings(market)!;
    const { currency } = settings;
    const giftLimits = settings.giftLimits!;
    const LIMIT = giftLimits.perCustomerMonthlyMinor;
    const TOGETHER = giftLimits.monthlyPerStaffMinor;
    const as = (accountId: Id<'Account'>) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId,
          sessionId: id<'Session'>(0x64),
          sellerId: null,
        }),
        'promotion-approval-abcdef',
      );
    const admin = as(ADMIN);
    const second = as(SECOND);
    const third = as(THIRD);
    const system = testCallContext(market, 'system', 'promotion-approval-system');

    let clock: FixedClock;
    let promotions: MemoryPromotions;
    let coupons: MemoryCoupons;
    let redemptions: MemoryRedemptions;
    let setting: MemoryPromotionsSetting;
    let stepUp: FakeStepUp;
    let audited: { action: string; after?: unknown }[];
    let phase3: ReturnType<typeof phase3Fakes>;
    let deps: PromotionListDependencies;

    beforeEach(() => {
      clock = new FixedClock(T0);
      promotions = new MemoryPromotions();
      setting = new MemoryPromotionsSetting();
      setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
      stepUp = new FakeStepUp(() => clock.now());
      audited = [];
      phase3 = phase3Fakes();
      coupons = phase3.coupons;
      promotions.approved = (promotionId) =>
        phase3.promotionApprovals.rows.some(
          (row) => row.promotionId === promotionId && row.status === 'APPROVED',
        );
      redemptions = new MemoryRedemptions(promotions, coupons.codes);
      deps = {
        unitOfWork: new FakeUnitOfWork(),
        promotions,
        optIns: new MemoryOptIns(),
        reviews: new MemoryReviewQueue(),
        settings: setting,
        firstOrder: new MemoryFirstOrder(),
        thresholds: new MemoryThresholds(),
        freeShipping: new MemoryFreeShipping(),
        policy: {
          ...policy,
          settings: (m: typeof market) => ({ ...policy.settings(m)!, giftLimits }),
          openTopics: everyTaxTopicOpen,
        },
        batchCodes: coupons.codes,
        codeCrypto: new FakeBatchCodeCrypto(),
        flashSales: new FakeFlashSales(),
        sellerActivity: new FakeSellerActivity(),
        priceHistory: new FakePriceHistory(),
        sellerCommission: new FakeSellerCommission(),
        generalCommission: { rateBps: () => Promise.resolve(1500) },
        sellerCatalogue: new FakeSellerCatalogue(),
        productNames: new FakeProductNames(),
        ...phase3,
        redemptions,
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
      } as unknown as PromotionListDependencies;
    });

    const draft = (extra: object = {}) => ({
      type: 'CART_CODE',
      name: 'Spring code',
      funding: 'PLATFORM',
      combinable: true,
      code: 'SPRING',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      reward: { kind: 'FIXED', amountMinor: String(LIMIT + 1n) },
      maxUsesPerCustomer: 1,
      budgetMinor: String(LIMIT * 10n),
      ...extra,
    });
    const within = { reward: { kind: 'FIXED', amountMinor: String(LIMIT) } };
    const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const created = async (extra: object = {}, by = admin) =>
      value(await createPromotion(deps, by, draft(extra), 'admin'));
    const edited = async (promotionId: Id<'Promotion'>, extra: object = {}, by = admin) =>
      value(await editPromotion(deps, by, { promotionId, ...draft(extra) }, 'admin'));
    const approval = async (promotionId: Id<'Promotion'>, by = second) =>
      value(await viewOne(deps, by, { promotionId })).openApproval;
    const approve = async (approvalId: string, by = second) => {
      stepUp.fresh = true;
      return approvePromotion(deps, by, { approvalId });
    };
    const statusOf = (promotionId: Id<'Promotion'>) => promotions.records.get(promotionId)!.status;
    const saves = async (text: string) => {
      const answer = value(
        await quote(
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
            code: text,
            isFirstOrder: false,
            customerAccountId: BUYER,
            testMode: false,
            orderCommission: money(1_000_000n, currency),
          },
          false,
        ),
      );
      return answer.totals.goodsDiscount;
    };
    const actions = () => audited.map((entry) => entry.action);

    it('is live at once at the limit, and gives nothing above it until a second admin approves', async () => {
      const small = await created({ ...within, code: 'SMALL' });
      expect(small.status).toBe('ACTIVE');
      expect(await saves('SMALL')).toBe(LIMIT);

      const large = await created();
      expect(large.status).toBe('PENDING_APPROVAL');
      expect(await saves('SPRING')).toBe(0n);
      const entry = (await approval(large.id))!;
      expect(entry).toMatchObject({
        worthMinor: LIMIT + 1n,
        limitMinor: LIMIT,
        isOwnRequest: false,
      });
      expect((await approval(large.id, admin))!.isOwnRequest).toBe(true);

      expect(value(await approve(entry.id))).toEqual({ promotionId: large.id, status: 'ACTIVE' });
      expect(await saves('SPRING')).toBe(LIMIT + 1n);
      expect(stepUp.subjects).toEqual([`promotion:${entry.id}:${String(LIMIT + 1n)}`]);
      expect(await approval(large.id)).toBeNull();
      expect(actions().slice(-2)).toEqual([
        'promotions.promotion.approval-requested',
        'promotions.promotion.approved',
      ]);
      // Once only.
      expect(await approve(entry.id)).toEqual({
        ok: false,
        error: { code: 'promotions.invalid-state' },
      });
    });

    it('holds generated codes and an offer for a group made by hand to the same limit', async () => {
      const batch = await created({ type: 'BATCH_CODE', code: null });
      expect(batch.status).toBe('PENDING_APPROVAL');
      // Codes can be made while it waits; they give nothing.
      const made = value(
        await generateBatchCodes(deps, admin, { promotionId: batch.id, count: 1 }),
      );
      expect(await saves(made.codes[0]!)).toBe(0n);
      // Without a limit for each customer one buyer could use every code.
      const open = await created({
        ...within,
        type: 'BATCH_CODE',
        code: null,
        maxUsesPerCustomer: null,
      });
      expect(open.status).toBe('PENDING_APPROVAL');
      const group = { segment: { kind: 'MANUAL_GROUP', groupId: id<'Group'>(0x6001) } };
      const forGroup = await created({ type: 'CUSTOMER_GROUP', code: null, ...group });
      expect(forGroup.status).toBe('PENDING_APPROVAL');
      expect(
        (await created({ type: 'CART_DISCOUNT', code: null, maxUsesPerCustomer: null })).status,
      ).toBe('ACTIVE');
    });

    it('needs a fresh code for this entry, and names it', async () => {
      const { id: promotionId } = await created();
      const entry = (await approval(promotionId))!;
      stepUp.fresh = false;
      expect(await approvePromotion(deps, second, { approvalId: entry.id })).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'promotions.coupon.approve',
          subject: `promotion:${entry.id}:${String(LIMIT + 1n)}`,
        },
      });
      expect(statusOf(promotionId)).toBe('PENDING_APPROVAL');
    });

    it('is never decided by somebody who made or changed it since it was approved last', async () => {
      const { id: promotionId } = await created();
      const first = (await approval(promotionId))!;
      const own = { ok: false, error: { code: 'promotions.approver-is-requester' } };
      expect(await approve(first.id, admin)).toEqual(own);
      expect(await declinePromotion(deps, admin, { approvalId: first.id })).toEqual(own);

      await edited(promotionId, { name: 'Another name' }, second);
      // What the second admin read before the change is no longer there to approve.
      expect(await approve(first.id, third)).toEqual({
        ok: false,
        error: { code: 'promotions.invalid-state' },
      });
      const now = (await approval(promotionId))!;
      expect(await approve(now.id, second)).toEqual(own);
      expect(await approve(now.id, admin)).toEqual(own);
      expect((await approve(now.id, third)).ok).toBe(true);

      // A new round: the one who approved the last one may ask, and the first may approve.
      const open = await created({ code: 'OPEN', maxUsesPerCustomer: null });
      value(await approve((await approval(open.id))!.id, third));
      value(
        await setBudget(deps, third, { promotionId: open.id, budgetMinor: String(LIMIT * 11n) }),
      );
      const next = (await approval(open.id))!;
      expect(await approve(next.id, third)).toEqual(own);
      expect((await approve(next.id, admin)).ok).toBe(true);
    });

    it('refuses an admin who is too new, on either side, and an unknown answer', async () => {
      const { id: promotionId } = await created();
      const entry = (await approval(promotionId))!;
      phase3.settledAdmins.fresh.add(SECOND);
      expect(await approve(entry.id)).toMatchObject({
        error: { code: 'promotions.approver-not-settled' },
      });
      phase3.settledAdmins.fresh.clear();
      phase3.settledAdmins.fresh.add(ADMIN);
      expect(await approve(entry.id)).toMatchObject({
        error: { code: 'promotions.requester-not-settled' },
      });
      phase3.settledAdmins.down = true;
      expect(await approve(entry.id)).toMatchObject({ error: { code: 'promotions.unavailable' } });
      expect(stepUp.spent).toEqual([]);
      expect(statusOf(promotionId)).toBe('PENDING_APPROVAL');
    });

    it('asks for one that nobody could use yet however it is raised, and for nothing else', async () => {
      const test = await created({ testMode: true });
      expect(test.status).toBe('ACTIVE');
      const { id: promotionId } = test;
      expect((await edited(promotionId)).status).toBe('PENDING_APPROVAL');
      expect((await edited(promotionId, { maxUsesPerCustomer: 2 })).status).toBe(
        'PENDING_APPROVAL',
      );
      const budget = { promotionId, budgetMinor: String(LIMIT * 9n) };
      expect(value(await setBudget(deps, admin, budget)).status).toBe('PENDING_APPROVAL');
      expect(await approval(promotionId)).toMatchObject({ raisedBudgetMinor: null });
      // Taken back below the limit it needs nobody.
      expect((await edited(promotionId, within)).status).toBe('ACTIVE');
      expect(await approval(promotionId)).toBeNull();
      expect((await edited(promotionId, { ...within, name: 'Other' })).status).toBe('ACTIVE');
    });

    const REFUSED = { ok: false, error: { code: 'promotions.raise-needs-approval' } };
    const edit = (promotionId: Id<'Promotion'>, extra: object) =>
      editPromotion(deps, admin, { promotionId, ...draft(extra) }, 'admin');

    it('never stops one that runs or is paused: an edit that raises it is refused', async () => {
      const { id: promotionId } = await created(within);
      expect(await edit(promotionId, { ...within, maxUsesPerCustomer: 2 })).toEqual(REFUSED);
      expect(await edit(promotionId, {})).toEqual(REFUSED);
      expect(await saves('SPRING')).toBe(LIMIT);
      value(await changePause(deps, admin, { promotionId }, 'admin', true));
      expect(await edit(promotionId, {})).toEqual(REFUSED);
      expect(promotions.records.get(promotionId)).toMatchObject({
        status: 'PAUSED',
        pausedBy: 'ADMIN',
      });
      expect(await approval(promotionId)).toBeNull();
    });

    it('runs on with its budget while a larger one waits, and after it is declined', async () => {
      const percent = {
        code: 'PERCENT',
        reward: { kind: 'PERCENT', bps: 1000 },
        budgetMinor: String(LIMIT),
      };
      const { id: promotionId } = await created(percent);
      const ask = async (budget: bigint) =>
        value(await setBudget(deps, admin, { promotionId, budgetMinor: String(budget) }));
      const stands = () => {
        const { status, budgetMinor } = promotions.records.get(promotionId)!;
        return { status, budgetMinor };
      };
      expect((await ask(LIMIT + 1n)).budgetMinor).toBe(LIMIT);
      expect(stands()).toEqual({ status: 'ACTIVE', budgetMinor: LIMIT });
      const first = (await approval(promotionId))!;
      expect(first).toMatchObject({ worthMinor: LIMIT + 1n, raisedBudgetMinor: LIMIT + 1n });
      expect(value(await declinePromotion(deps, second, { approvalId: first.id })).status).toBe(
        'ACTIVE',
      );
      expect(stands()).toEqual({ status: 'ACTIVE', budgetMinor: LIMIT });

      // A paused one stays paused, with the larger budget.
      value(await changePause(deps, admin, { promotionId }, 'admin', true));
      await ask(LIMIT + 2n);
      expect(value(await approve((await approval(promotionId))!.id)).status).toBe('PAUSED');
      expect(stands()).toEqual({ status: 'PAUSED', budgetMinor: LIMIT + 2n });
      expect(actions().slice(-2)).toEqual([
        'promotions.promotion.budget-changed',
        'promotions.promotion.approved',
      ]);

      // A change that needs nobody drops the request.
      await ask(LIMIT + 3n);
      await ask(LIMIT);
      expect(await approval(promotionId)).toBeNull();
    });

    it('counts all codes one admin made without a second admin together', async () => {
      const many = Number(TOGETHER / LIMIT);
      const made = [];
      for (let n = 0; n < many; n++) made.push(await created({ ...within, code: `CODE${n}` }));
      expect(made.map((one) => one.status)).toEqual(made.map(() => 'ACTIVE'));
      const over = await created({ ...within, code: 'OVER' });
      expect(over.status).toBe('PENDING_APPROVAL');
      expect(await approval(over.id)).toMatchObject({
        worthMinor: LIMIT,
        togetherMinor: LIMIT * BigInt(many + 1),
        togetherLimitMinor: TOGETHER,
      });
      // Another admin has their own; an approved one no longer counts for the first.
      expect((await created({ ...within, code: 'OTHER' }, second)).status).toBe('ACTIVE');
      value(await approve((await approval(over.id))!.id));
      expect((await created({ ...within, code: 'NEXT' })).status).toBe('PENDING_APPROVAL');
      // One that ended this month still counts, one of a month before does not.
      const ended = { ...promotions.records.get(made[0]!.id)! };
      promotions.records.set(ended.id, { ...ended, endsAt: T0.subtract({ hours: 1 }) });
      expect((await created({ ...within, code: 'LATER' })).status).toBe('PENDING_APPROVAL');
      const old = T0.subtract({ hours: 24 * 32 });
      promotions.records.set(ended.id, { ...ended, endsAt: old, updatedAt: old });
      expect((await created({ ...within, code: 'FREED' })).status).toBe('ACTIVE');
    });

    it('counts what a buyer got already when an edit gives uses back', async () => {
      const { id: promotionId } = await created(within);
      const half = LIMIT / 2n;
      const twice = {
        reward: { kind: 'FIXED', amountMinor: String(half) },
        maxUsesPerCustomer: 2,
      };
      redemptions.rows.push({
        promotionId,
        customerAccountId: BUYER,
        status: 'CONFIRMED',
        platformShare: LIMIT,
      } as unknown as (typeof redemptions.rows)[number]);
      expect(await edit(promotionId, twice)).toEqual(REFUSED);
      redemptions.rows.length = 0;
      expect((await edited(promotionId, twice)).status).toBe('ACTIVE');
    });

    it('counts what a buyer got already when a larger budget lets them go on', async () => {
      const many = { maxUsesPerCustomer: 10 };
      const { id: promotionId } = await created({
        ...within,
        ...many,
        budgetMinor: String(LIMIT),
      });
      const smaller = {
        ...many,
        reward: { kind: 'FIXED', amountMinor: String(LIMIT / 10n) },
        budgetMinor: String(LIMIT * 2n),
      };
      redemptions.rows.push({
        promotionId,
        customerAccountId: BUYER,
        status: 'CONFIRMED',
        platformShare: LIMIT,
      } as unknown as (typeof redemptions.rows)[number]);
      expect(await edit(promotionId, smaller)).toEqual(REFUSED);
      // A larger budget of a code whose uses bound it gives one buyer nothing more.
      const plain = await created({ ...within, code: 'PLAIN' });
      redemptions.rows.push({ ...redemptions.rows[0]!, promotionId: plain.id });
      const budget = { promotionId: plain.id, budgetMinor: String(LIMIT * 50n) };
      expect(value(await setBudget(deps, admin, budget)).budgetMinor).toBe(LIMIT * 50n);
    });

    it('counts it too when the amount is lowered first and the budget raised later', async () => {
      const smaller = {
        maxUsesPerCustomer: 10,
        reward: { kind: 'FIXED', amountMinor: String(LIMIT / 10n) },
      };
      const { id: promotionId } = await created({
        ...within,
        maxUsesPerCustomer: 10,
        budgetMinor: String(LIMIT),
      });
      redemptions.rows.push({
        promotionId,
        customerAccountId: BUYER,
        status: 'CONFIRMED',
        platformShare: LIMIT,
      } as unknown as (typeof redemptions.rows)[number]);
      const lowered = await edited(promotionId, { ...smaller, budgetMinor: String(LIMIT) });
      expect(lowered.status).toBe('ACTIVE');
      const raised = String(LIMIT * 2n);
      expect(await edit(promotionId, { ...smaller, budgetMinor: raised })).toEqual(REFUSED);
      // Change budget: it runs on with the budget it has, and the larger one waits.
      const asked = value(await setBudget(deps, admin, { promotionId, budgetMinor: raised }));
      expect(asked.budgetMinor).toBe(LIMIT);
      expect(await approval(promotionId)).toMatchObject({
        worthMinor: LIMIT + (LIMIT / 10n) * 9n,
        raisedBudgetMinor: LIMIT * 2n,
      });
    });

    it('asks when an offer for everybody that was used becomes one for a hand-made group', async () => {
      const offer = (segment: object) => ({
        type: 'CUSTOMER_GROUP',
        code: null,
        maxUsesPerCustomer: null,
        segment,
      });
      const { id: promotionId, status } = await created(offer({ kind: 'RETURNING_CUSTOMER' }));
      expect(status).toBe('ACTIVE');
      redemptions.rows.push({
        promotionId,
        customerAccountId: BUYER,
        status: 'CONFIRMED',
        platformShare: LIMIT,
      } as unknown as (typeof redemptions.rows)[number]);
      const byHand = offer({ kind: 'MANUAL_GROUP', groupId: id<'Group'>(0x6001) });
      expect(await edit(promotionId, byHand)).toEqual(REFUSED);
    });

    it('keeps the test mode and the hand-made group of one that ran', async () => {
      const fixed = (path: string) => ({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path, code: 'immutable' }] },
      });
      const { id: promotionId } = await created(within);
      expect(await edit(promotionId, { ...within, testMode: true })).toEqual(fixed('testMode'));
      const forGroup = (n: number) => ({
        type: 'CUSTOMER_GROUP',
        code: null,
        segment: { kind: 'MANUAL_GROUP', groupId: id<'Group'>(n) },
      });
      const { id: grouped } = await created(forGroup(0x6001));
      value(await approve((await approval(grouped))!.id));
      expect((await edited(grouped, { ...forGroup(0x6001), name: 'Same' })).status).toBe('ACTIVE');
      expect(await edit(grouped, forGroup(0x6002))).toEqual(fixed('segment'));
      const everybody = { ...forGroup(0x6001), segment: { kind: 'RETURNING_CUSTOMER' } };
      expect(await edit(grouped, everybody)).toEqual(fixed('segment'));
    });

    it('counts one that ended a month before again when it is made to run on', async () => {
      const first = await created({ ...within, code: 'FIRST' });
      const old = T0.subtract({ hours: 24 * 32 });
      const ended = { startsAt: old.subtract({ hours: 1 }), endsAt: old, updatedAt: old };
      promotions.records.set(first.id, { ...promotions.records.get(first.id)!, ...ended });
      for (let n = 0; n < Number(TOGETHER / LIMIT); n++) {
        expect((await created({ ...within, code: `CODE${n}` })).status).toBe('ACTIVE');
      }
      expect(await edit(first.id, { ...within, code: 'FIRST' })).toEqual(REFUSED);
    });

    it('cannot be put live by pausing and resuming', async () => {
      const waiting = await created();
      for (const pause of [true, false]) {
        expect(await changePause(deps, admin, { promotionId: waiting.id }, 'admin', pause)).toEqual(
          { ok: false, error: { code: 'promotions.invalid-state' } },
        );
      }
    });

    it('is stopped for good when a second admin declines it', async () => {
      const { id: promotionId } = await created();
      const entry = (await approval(promotionId))!;
      expect(value(await declinePromotion(deps, second, { approvalId: entry.id }))).toEqual({
        promotionId,
        status: 'REJECTED',
      });
      expect(actions().at(-1)).toBe('promotions.promotion.approval-declined');
      expect(await editPromotion(deps, admin, { promotionId, ...draft(within) }, 'admin')).toEqual({
        ok: false,
        error: { code: 'promotions.not-editable' },
      });
    });
  },
);
