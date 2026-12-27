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
    const edited = async (promotionId: string, extra: object = {}, by = admin) =>
      value(await editPromotion(deps, by, { promotionId, ...draft(extra) }, 'admin'));
    const approval = async (promotionId: string, by = second) =>
      value(await viewOne(deps, by, { promotionId })).openApproval;
    const approve = async (approvalId: string, by = second) => {
      stepUp.fresh = true;
      return approvePromotion(deps, by, { approvalId });
    };
    const statusOf = (promotionId: string) => promotions.records.get(promotionId)!.status;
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
      const more = { reward: { kind: 'FIXED', amountMinor: String(LIMIT + 2n) } };
      expect((await edited(promotionId, more, third)).status).toBe('PENDING_APPROVAL');
      const next = (await approval(promotionId))!;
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

    it('asks again for every way to raise it, and for nothing else', async () => {
      const { id: promotionId } = await created(within);
      expect((await edited(promotionId, { ...within, name: 'Other' })).status).toBe('ACTIVE');
      const raised = await edited(promotionId, { ...within, maxUsesPerCustomer: 2 });
      expect(raised.status).toBe('PENDING_APPROVAL');
      // Taken back below the limit it needs nobody.
      expect((await edited(promotionId, within)).status).toBe('ACTIVE');
      expect(await approval(promotionId)).toBeNull();

      const percent = {
        code: 'PERCENT',
        reward: { kind: 'PERCENT', bps: 1000 },
        budgetMinor: String(LIMIT),
      };
      const open = await created(percent);
      expect(open.status).toBe('ACTIVE');
      const budget = { promotionId: open.id, budgetMinor: String(LIMIT + 1n) };
      expect(value(await setBudget(deps, admin, budget)).status).toBe('PENDING_APPROVAL');

      const test = await created({ code: 'TESTING', testMode: true });
      expect(test.status).toBe('ACTIVE');
      expect((await edited(test.id, { code: 'TESTING' })).status).toBe('PENDING_APPROVAL');
    });

    it('cannot be put live by pausing and resuming, and a paused one that is raised waits', async () => {
      const waiting = await created();
      for (const pause of [true, false]) {
        expect(await changePause(deps, admin, { promotionId: waiting.id }, 'admin', pause)).toEqual(
          { ok: false, error: { code: 'promotions.invalid-state' } },
        );
      }
      const paused = await created({ ...within, code: 'PAUSED' });
      value(await changePause(deps, admin, { promotionId: paused.id }, 'admin', true));
      const raised = await edited(paused.id, { code: 'PAUSED' });
      expect(raised).toMatchObject({ status: 'PENDING_APPROVAL', pausedBy: null });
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
