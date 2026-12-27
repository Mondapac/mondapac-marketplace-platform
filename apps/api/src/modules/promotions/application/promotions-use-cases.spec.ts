import { QuoteOwnDiscounts } from './use-cases/quote-own-discounts.use-case';
import { RedeemOwnDiscounts } from './use-cases/redeem-own-discounts.use-case';
import { ListStaleRedemptions } from './use-cases/list-stale-redemptions.use-case';
import { SettleRedemptions } from './use-cases/settle-redemptions.use-case';
import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import { CREATABLE_TYPES, type PromotionRecord } from '../domain/promotion';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeChangeActors, InMemoryAuditTrail } from '../../../../test/support/change-trail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  FakeBatchCodeCrypto,
  FakeFlashSales,
  MemoryBatchCodes,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeSellerActivity,
  FakeStepUp,
  MemoryFirstOrder,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryReviewQueue,
  MemoryThresholds,
  FakeFreeDeliveryTargets,
  freeDeliveryOn,
  MemoryFreeShipping,
  phase3Fakes,
  type FakeGoodsGroups,
  withShopOffers,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { areaTargetId } from '../../../platform/market-config/area-target-id';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PROMOTIONS_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { PromotionsFacadeImplementation } from '../presentation/promotions.facade';
import type { PromotionListDependencies, PromotionsDependencies } from './promotions-dependencies';
import { ListAdminPromotions } from './use-cases/list-admin-promotions.use-case';
import { CountAdminPromotions } from './use-cases/count-admin-promotions.use-case';
import { ExportAdminPromotions } from './use-cases/export-admin-promotions.use-case';
import { CountReviewQueue } from './use-cases/count-review-queue.use-case';
import { ExportReviewQueue } from './use-cases/export-review-queue.use-case';
import { ListReviewQueue } from './use-cases/list-review-queue.use-case';
import { ViewPromotionReview } from './use-cases/view-promotion-review.use-case';
import type { ReviewEntry } from './ports/review-queue.repository';
import type { PromotionView } from './views';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { setOptIn, decideReview } from './review-flow';
import { canPreview } from './quote-flow';
import { setStatus } from './settings-flow';
import { createPromotion } from './write-flow';
import { DescribeOffer } from './use-cases/describe-offer.use-case';
import { DescribeSiteOffers } from './use-cases/describe-site-offers.use-case';
import { ListAdvertisableOffers } from './use-cases/list-advertisable-offers.use-case';
import { ListPublicOffers } from './use-cases/list-public-offers.use-case';
import { CheckWasPrice } from './use-cases/check-was-price.use-case';
import { CreateOwnPromotion } from './use-cases/create-own-promotion.use-case';
import { CreatePromotion } from './use-cases/create-promotion.use-case';
import { DecidePromotionReview } from './use-cases/decide-promotion-review.use-case';
import { CampaignPlatformSpendQuery } from './use-cases/campaign-platform-spend.use-case';
import { StopCampaignOffers } from './use-cases/stop-campaign-offers.use-case';
import { DescribeCampaignOffers } from './use-cases/describe-campaign-offers.use-case';
import { EditOwnPromotion } from './use-cases/edit-own-promotion.use-case';
import { EditPromotion } from './use-cases/edit-promotion.use-case';
import { ListSellerCampaigns } from './use-cases/list-seller-campaigns.use-case';
import { PreviewSellerPayout } from './use-cases/preview-seller-payout.use-case';
import { ListOwnPromotions } from './use-cases/list-own-promotions.use-case';
import { CountPromotionReviews } from './use-cases/count-promotion-reviews.use-case';
import { ViewCampaignMembers } from './use-cases/view-campaign-members.use-case';
import { ViewPromotionActivity } from './use-cases/view-promotion-activity.use-case';
import { ListPromotionReviews } from './use-cases/list-promotion-reviews.use-case';
import { ListPromotionsFull } from './use-cases/list-promotions-full.use-case';
import { ListSaleScopes } from './use-cases/list-sale-scopes.use-case';
import { ListSalePrices } from './use-cases/list-sale-prices.use-case';
import { ViewAutomaticDiscount } from './use-cases/view-automatic-discount.use-case';
import { ListStoreOffers } from './use-cases/list-store-offers.use-case';
import { ListPromotions } from './use-cases/list-promotions.use-case';
import { MAX_SALE_RUNS } from './was-price-flow';
import { PauseOwnPromotion } from './use-cases/pause-own-promotion.use-case';
import { PausePromotion } from './use-cases/pause-promotion.use-case';
import { PreviewQuote } from './use-cases/preview-quote.use-case';
import { QuoteDiscounts } from './use-cases/quote-discounts.use-case';
import { RedeemDiscounts } from './use-cases/redeem-discounts.use-case';
import { ResumeOwnPromotion } from './use-cases/resume-own-promotion.use-case';
import { ResumePromotion } from './use-cases/resume-promotion.use-case';
import { SetCoFundingOptIn } from './use-cases/set-co-funding-opt-in.use-case';
import { SetFirstOrderSettings } from './use-cases/set-first-order-settings.use-case';
import { SetFreeDeliverySettings } from './use-cases/set-free-delivery-settings.use-case';
import { ViewFreeDeliverySettings } from './use-cases/view-free-delivery-settings.use-case';
import { ViewFreeShippingThreshold } from './use-cases/view-free-shipping-threshold.use-case';
import { SetPromotionBudget } from './use-cases/set-promotion-budget.use-case';
import { SetPromotionsStatus } from './use-cases/set-promotions-status.use-case';
import { ViewFirstOrderSettings } from './use-cases/view-first-order-settings.use-case';
import { ViewPromotion } from './use-cases/view-promotion.use-case';
import { ViewPromotionFormOptions } from './use-cases/view-promotion-form-options.use-case';
import { ViewPromotionsSettings } from './use-cases/view-promotions-settings.use-case';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// The promotions core in memory on both Market fixtures (AU: step-up at 200 000, new seller under
// 30 days, review above 50%; ZZ: 300 000, 14 days, 40%, its tax ruling confirmed): the switch (off
// by default), who may do what, the review queue, the fresh-code rule, test-mode gating, the
// quote through the switch and the fail-closed adapters. The pure calculation has its own spec; the
// tables' guards have their database spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x5e1);
const SELLER_2 = id<'Seller'>(0x5e2);
const SELLER_ACCOUNT = id<'Account'>(0xa1);
const SELLER_2_ACCOUNT = id<'Account'>(0xa2);
const product = (n: number) => id<'Product'>(0x1000 + n);
const unit = (n: number) => ({
  offerId: id<'Offer'>(0x2000 + n),
  variantId: id<'Variant'>(0x3000 + n),
});

const ACTIONS = new Set<string>(PROMOTIONS_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

/** The Market's starting was-price rule. */
const WAS_PRICE = { windowDays: 90, minDaysAtPrice: 28 };

describe.each([['AU'], ['ZZ']] as const)('promotions core in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const config = markets.get(market.marketId);
  const rules = config.promotions!;
  const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const currency = policy.settings(market)!.currency;
  const DAY = { hours: 24 };

  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let optIns: MemoryOptIns;
  let reviewQueue: MemoryReviewQueue;
  let setting: MemoryPromotionsSetting;
  let firstOrder: MemoryFirstOrder;
  let thresholds: MemoryThresholds;
  let freeShipping: MemoryFreeShipping;
  let batchCodes: MemoryBatchCodes;
  let codeCrypto: FakeBatchCodeCrypto;
  let flashSales: FakeFlashSales;
  let activity: FakeSellerActivity;
  let history: FakePriceHistory;
  let wasPriceRules: FakeWasPriceRules;
  let stepUp: FakeStepUp;
  let audit: RecordingAudit;
  let units: FakeUnitOfWork;
  let deps: PromotionsDependencies;
  let gate: ReturnType<typeof createUseCaseGate>;

  const admin = (label = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      `promo-${label}-abcdef`,
    );
  const seller = (sellerId = SELLER, accountId = SELLER_ACCOUNT) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId,
        sessionId: id<'Session'>(0x63),
        sellerId,
      }),
      'promo-seller-abcdef',
    );
  const customer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: id<'Account'>(0xc1),
      sessionId: id<'Session'>(0x64),
      sellerId: null,
    }),
    'promo-customer-abcdef',
  );
  const system = testCallContext(market, 'system', 'promo-system-abcdef');
  const anonymous = testCallContext(market, 'anonymous', 'promo-anon-abcdef');
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;

  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);
  /** A join of the terms as they are stored now. */
  const joinOf = (promotionId: Id<'Promotion'>) => ({
    promotionId,
    optIn: true,
    expectedUpdatedAt: promotions.records.get(promotionId)?.updatedAt.toString(),
  });
  type ListUseCase<U> = new (g: typeof gate, d: PromotionListDependencies) => U;
  /** The use case as a manager's or a Viewer's session meets it. */
  const makeList = <U>(type: ListUseCase<U>, manager = true): U =>
    new type(gate, {
      ...deps,
      manageProbe: { execute: () => Promise.resolve({ ok: manager }) },
      sellerNames: {
        storeNames: (_context, ids) =>
          Promise.resolve(
            new Map(ids.map((one) => [one, one === SELLER ? 'Shop one' : null] as const)),
          ),
      },
      productNames: {
        productNames: () => Promise.resolve(new Map([[product(2), 'Rice']])),
      },
      sheetWriter: new ExceljsSheetWriter(),
    });

  beforeEach(() => {
    clock = new FixedClock(T0);
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
    });
    promotions = new MemoryPromotions();
    optIns = new MemoryOptIns();
    reviewQueue = new MemoryReviewQueue();
    setting = new MemoryPromotionsSetting();
    firstOrder = new MemoryFirstOrder();
    thresholds = new MemoryThresholds();
    freeShipping = new MemoryFreeShipping();
    batchCodes = new MemoryBatchCodes();
    codeCrypto = new FakeBatchCodeCrypto();
    flashSales = new FakeFlashSales();
    activity = new FakeSellerActivity();
    history = new FakePriceHistory();
    wasPriceRules = new FakeWasPriceRules();
    stepUp = new FakeStepUp(() => clock.now());
    audit = new RecordingAudit();
    units = new FakeUnitOfWork();
    deps = {
      unitOfWork: units,
      promotions,
      optIns,
      reviews: reviewQueue,
      settings: setting,
      firstOrder,
      thresholds,
      freeShipping,
      policy,
      batchCodes,
      codeCrypto,
      flashSales,
      sellerActivity: activity,
      priceHistory: history,
      wasPriceRules,
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      stepUp,
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    // A long-standing seller and a brand-new one.
    activity.since.set(SELLER, T0.subtract({ hours: 24 * 400 }));
    activity.since.set(SELLER_2, T0.subtract({ hours: 24 * 2 }));
  });

  const switchOn = async () => {
    const result = await make(SetPromotionsStatus).execute(admin(), { status: 'active' });
    expect(result.ok).toBe(true);
  };

  const startsAt = () => T0.subtract(DAY).toString();
  const sale = (extra: Record<string, unknown> = {}) => ({
    type: 'SELLER_SALE',
    name: 'Spring sale',
    funding: 'SELLER',
    startsAt: startsAt(),
    reward: { kind: 'PERCENT', bps: 1000 },
    productIds: [product(1)],
    ...extra,
  });
  const platformCart = (extra: Record<string, unknown> = {}) => ({
    type: 'CART_DISCOUNT',
    name: 'Platform cart',
    funding: 'PLATFORM',
    startsAt: startsAt(),
    reward: { kind: 'PERCENT', bps: 500 },
    budgetMinor: '100000',
    // A Market whose tax ruling is open keeps platform money in test mode.
    testMode: !taxAnswered,
    ...extra,
  });

  describe('the Market switch', () => {
    it('is off until an admin turns it on, and every write is refused meanwhile', async () => {
      const view = await make(ViewPromotionsSettings).execute(admin(), {});
      expect(view.ok && view.value.status).toBe('off');

      const created = await make(CreatePromotion).execute(admin(), platformCart());
      expect(created).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
      const own = await make(CreateOwnPromotion).execute(seller(), sale());
      expect(own).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
      expect(promotions.records.size).toBe(0);
    });

    it('a quote with the switch off is the cart with no discount', async () => {
      const result = await new PromotionsFacadeImplementation(
        make(QuoteDiscounts),
        make(RedeemDiscounts),
        make(CheckWasPrice),
        make(QuoteOwnDiscounts),
        make(RedeemOwnDiscounts),
        make(ListStaleRedemptions),
        make(SettleRedemptions),
        make(DescribeOffer),
        make(ViewFreeShippingThreshold),
      ).quote(system, {
        lines: [
          {
            id: 'l1',
            sellerId: SELLER,
            productId: product(1),
            unitPrice: money(10000n, currency),
            quantity: 2,
          },
        ],
        shipping: [],
        code: null,
        isFirstOrder: true,
        testMode: false,
        orderCommission: money(1000n, currency),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.enabled).toBe(false);
      expect(result.value.applied).toEqual([]);
      expect(result.value.totals.goodsDiscount).toBe(0n);
    });

    it('is moved by an admin only, audited, idempotent, and refused in an acting-as session', async () => {
      expect(await setStatus(deps, actingAs(admin()), { status: 'active' })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await make(SetPromotionsStatus).execute(admin(), { status: 'maybe' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      await switchOn();
      await switchOn();
      expect(audit.entries.map((e) => e.action)).toEqual(['promotions.market-status.changed']);
      expect(setting.row?.status).toBe('active');
    });
  });

  describe('the admin list, the activity of a promotion and the sellers of a campaign', () => {
    beforeEach(switchOn);

    const FUTURE = () => T0.add({ hours: 24 * 3 });
    /** A copy of a stored promotion with other facts, as a row the tables could hold. */
    const clone = (
      from: Id<'Promotion'>,
      n: number,
      change: Partial<PromotionRecord>,
      spent = 0n,
    ) => {
      const record = {
        ...promotions.records.get(from)!,
        id: id<'Promotion'>(0x7000 + n),
        code: null,
        createdAt: T0.add({ hours: n }),
        ...change,
      };
      promotions.records.set(record.id, record);
      promotions.usage.set(record.id, {
        usesCount: 0,
        spentMinor: spent,
        sellerShareMinor: 0n,
        platformShareMinor: 0n,
      });
      return record;
    };
    const seed = async () => {
      const base = await make(CreatePromotion).execute(
        admin(),
        platformCart({ name: 'Base cart' }),
      );
      if (!base.ok) throw new Error('seed');
      const live = base.value.id;
      clone(live, 1, { name: 'Winter shipping', type: 'FREE_SHIPPING' });
      clone(live, 2, { name: 'Future cart', startsAt: FUTURE() });
      clone(live, 3, {
        name: 'Old cart',
        startsAt: T0.subtract({ hours: 48 }),
        endsAt: T0.subtract({ hours: 24 }),
      });
      clone(live, 4, { name: 'Used up', budgetMinor: 5000n }, 5000n);
      clone(live, 5, {
        name: 'Seller sale',
        funding: 'SELLER',
        ownerSellerId: SELLER,
        budgetMinor: null,
      });
      clone(live, 6, { name: 'Held', status: 'PAUSED', pausedBy: 'ADMIN' });
      clone(live, 7, {
        name: 'Waiting',
        status: 'PENDING_APPROVAL',
        ownerSellerId: SELLER_2,
        funding: 'SELLER',
      });
      return live;
    };
    const rows = async (query: Record<string, unknown>, full = true) => {
      const result = full
        ? await make(ListPromotionsFull).execute(admin(), query)
        : await make(ListPromotions).execute(admin(), query);
      if (!result.ok) throw new Error(`list refused: ${JSON.stringify(result.error)}`);
      return result.value;
    };

    it('derives Scheduled, Ended, Budget used up and counts every tab', async () => {
      await seed();
      const all = await rows({ limit: 100 });
      const byName = new Map(all.items.map((p) => [p.name, p.displayStatus]));
      expect(Object.fromEntries(byName)).toEqual({
        'Base cart': 'ACTIVE',
        'Winter shipping': 'ACTIVE',
        'Future cart': 'SCHEDULED',
        'Old cart': 'ENDED',
        'Used up': 'BUDGET_USED_UP',
        'Seller sale': 'ACTIVE',
        Held: 'PAUSED',
        Waiting: 'PENDING_APPROVAL',
      });
      expect(all.total).toBe(8);
      expect(all.counts).toMatchObject({
        ALL: 8,
        ACTIVE: 3,
        SCHEDULED: 1,
        PAUSED: 1,
        ENDED: 1,
        PENDING_APPROVAL: 1,
        BUDGET_USED_UP: 1,
        REJECTED: 0,
        NEEDS_REVIEW: 0,
      });
      expect((await rows({ view: 'SCHEDULED' })).items.map((p) => p.name)).toEqual(['Future cart']);
      expect((await rows({ status: 'BUDGET_USED_UP' })).items.map((p) => p.name)).toEqual([
        'Used up',
      ]);
      expect((await rows({ view: 'ENDED' })).total).toBe(1);
    });

    it('keeps the counts of the other tabs while one tab is open', async () => {
      await seed();
      const tab = await rows({ view: 'PAUSED' });
      expect(tab.total).toBe(1);
      expect(tab.counts.ACTIVE).toBe(3);
      expect(tab.counts.ALL).toBe(8);
      // The counts follow the search, so a filter narrows every tab together.
      const sellers = await rows({ view: 'PAUSED', owner: 'SELLER' });
      expect(sellers.counts).toMatchObject({ ALL: 2, ACTIVE: 1, PAUSED: 0, PENDING_APPROVAL: 1 });
    });

    it('searches by name and code, and filters by type, owner and funding', async () => {
      const live = await seed();
      await promotions.update(market, { ...promotions.records.get(live)!, code: 'SPRING10' });
      expect((await rows({ text: 'winter' })).items.map((p) => p.name)).toEqual([
        'Winter shipping',
      ]);
      expect((await rows({ text: 'spring' })).items.map((p) => p.name)).toEqual(['Base cart']);
      expect((await rows({ text: 'zzz' })).total).toBe(0);
      expect((await rows({ type: 'FREE_SHIPPING' })).total).toBe(1);
      expect((await rows({ type: 'FREE_SHIPPING,SELLER_SALE' })).total).toBe(1);
      expect((await rows({ owner: 'PLATFORM' })).total).toBe(6);
      expect((await rows({ owner: 'SELLER' })).total).toBe(2);
      expect((await rows({ funding: 'SELLER' })).total).toBe(2);
      expect((await rows({ funding: 'CO_FUNDED' })).total).toBe(0);
    });

    it('sorts, pages with a total that does not depend on the page, and orders ties by id', async () => {
      await seed();
      const names = (await rows({ sort: 'NAME', limit: 100 })).items.map((p) => p.name);
      expect(names).toEqual([...names].sort());
      const first = await rows({ sort: 'NAME', limit: 3, page: 1 });
      const second = await rows({ sort: 'NAME', limit: 3, page: 2 });
      const third = await rows({ sort: 'NAME', limit: 3, page: 3 });
      expect([...first.items, ...second.items, ...third.items].map((p) => p.name)).toEqual(names);
      expect([first.total, second.total, third.total]).toEqual([8, 8, 8]);
      expect(third.items).toHaveLength(2);
      expect((await rows({ sort: 'NAME', order: 'desc', limit: 1 })).items[0]!.name).toBe(
        names.at(-1),
      );
    });

    it('puts promotions with an open review on the Needs review tab', async () => {
      await seed();
      const waiting = id<'Promotion'>(0x7007);
      await reviewQueue.open(market, {
        id: id<'PromotionReview'>(0x8001),
        promotionId: waiting,
        sellerId: SELLER_2,
        reason: 'NEW_SELLER',
        status: 'OPEN',
        openedAt: T0,
        decidedAt: null,
        rejection: null,
      });
      const tab = await rows({ view: 'NEEDS_REVIEW' });
      expect(tab.items.map((p) => p.id)).toEqual([waiting]);
      expect(tab.counts.NEEDS_REVIEW).toBe(1);
      const count = await make(CountPromotionReviews).execute(admin(), {});
      expect(count).toEqual({ ok: true, value: { open: 1 } });
    });

    it('refuses a bad query whole, with the field named', async () => {
      const bad = async (query: Record<string, unknown>, path: string) =>
        expect(await make(ListPromotionsFull).execute(admin(), query)).toMatchObject({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: expect.arrayContaining([expect.objectContaining({ path })]) as unknown,
          },
        });
      await bad({ type: 'NOPE' }, 'type');
      await bad({ owner: 'nobody' }, 'owner');
      await bad({ funding: 'x' }, 'funding');
      await bad({ status: 'DONE' }, 'status');
      await bad({ view: 'SOON' }, 'view');
      await bad({ view: 'ACTIVE', status: 'ENDED' }, 'status');
      await bad({ sort: 'MONEY' }, 'sort');
      await bad({ order: 'up' }, 'order');
      await bad({ page: 0 }, 'page');
      await bad({ page: 40_001 }, 'page');
      await bad({ limit: 101 }, 'limit');
      await bad({ text: 'x'.repeat(101) }, 'text');
    });

    it('gives the Viewer usage counts only, with the same statuses and tabs', async () => {
      await seed();
      const view = await rows({ limit: 100 }, false);
      expect(view.total).toBe(8);
      expect(view.counts.SCHEDULED).toBe(1);
      const json = JSON.stringify(view, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
      for (const money of ['budgetMinor', 'capMinor', 'spentMinor', 'platformShareMinor']) {
        expect(json).not.toContain(money);
      }
      expect(view.items.every((p) => 'usesCount' in p)).toBe(true);
    });

    it('shows the Viewer no budget state and no review queue', async () => {
      await seed();
      const view = await rows({ limit: 100 }, false);
      // A promotion whose budget is spent is simply active to a Viewer, on the tab and in the count.
      expect(view.items.find((p) => p.name === 'Used up')?.displayStatus).toBe('ACTIVE');
      expect(view.items.some((p) => p.displayStatus === 'BUDGET_USED_UP')).toBe(false);
      expect(view.counts).toMatchObject({ ACTIVE: 4, BUDGET_USED_UP: 0, NEEDS_REVIEW: 0 });
      expect((await rows({ view: 'ACTIVE' }, false)).items.map((p) => p.name)).toContain('Used up');
      for (const query of [{ status: 'BUDGET_USED_UP' }, { view: 'NEEDS_REVIEW' }]) {
        expect(await make(ListPromotions).execute(admin(), query)).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
      // The manager still sees both.
      expect((await rows({})).counts).toMatchObject({ BUDGET_USED_UP: 1 });
      expect(await make(ListPromotions).execute(actingAs(admin()), {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('answers a page past the end with no rows and the true total, and shows an ended paused promotion only as Ended', async () => {
      const live = await seed();
      const past = await rows({ page: 3, limit: 5 });
      expect(past.items).toEqual([]);
      expect(past.total).toBe(8);
      clone(live, 10, {
        name: 'Paused and over',
        status: 'PAUSED',
        pausedBy: 'ADMIN',
        startsAt: T0.subtract({ hours: 48 }),
        endsAt: T0.subtract({ hours: 24 }),
      });
      expect((await rows({ view: 'ENDED' })).items.map((p) => p.name).sort()).toEqual([
        'Old cart',
        'Paused and over',
      ]);
      expect((await rows({ view: 'PAUSED' })).items.map((p) => p.name)).toEqual(['Held']);
    });

    it('lets only an admin manager session read the manager list, activity and sellers', async () => {
      const live = await seed();
      for (const context of [seller(), customer, anonymous, actingAs(admin())]) {
        expect(await make(ListPromotionsFull).execute(context, {})).toMatchObject({ ok: false });
        expect(
          await make(ViewPromotionActivity).execute(context, { promotionId: live }),
        ).toMatchObject({ ok: false });
        expect(
          await make(ViewCampaignMembers).execute(context, { promotionId: live }),
        ).toMatchObject({ ok: false });
        expect(await make(CountPromotionReviews).execute(context, {})).toMatchObject({
          ok: false,
        });
      }
    });

    it('answers promotions.disabled for every read while the switch is off', async () => {
      await setting.save(market, {
        status: 'off',
        updatedAt: T0,
        updatedByAccountId: ADMIN,
      } as never);
      expect(await make(ListPromotionsFull).execute(admin(), {})).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
      expect(await make(CountPromotionReviews).execute(admin(), {})).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
    });

    it('reads one promotion with its state now and the store that owns it', async () => {
      const live = await seed();
      const one = async (promotionId: Id<'Promotion'>) => {
        const result = await makeList(ViewPromotion).execute(admin(), { promotionId });
        if (!result.ok) throw new Error(`view refused: ${JSON.stringify(result.error)}`);
        return result.value;
      };
      expect(await one(live)).toMatchObject({ displayStatus: 'ACTIVE', seller: null });
      expect(await one(id<'Promotion'>(0x7002))).toMatchObject({ displayStatus: 'SCHEDULED' });
      expect(await one(id<'Promotion'>(0x7003))).toMatchObject({ displayStatus: 'ENDED' });
      expect(await one(id<'Promotion'>(0x7004))).toMatchObject({ displayStatus: 'BUDGET_USED_UP' });
      expect(await one(id<'Promotion'>(0x7005))).toMatchObject({
        seller: { id: SELLER, storeName: 'Shop one' },
      });
      // A name that cannot be read is null, never a refusal.
      expect(await one(id<'Promotion'>(0x7007))).toMatchObject({
        displayStatus: 'PENDING_APPROVAL',
        seller: { id: SELLER_2, storeName: null },
      });
    });

    describe('the super list', () => {
      const page = async (query: Record<string, string> = {}, manager = true) => {
        const result = await makeList(ListAdminPromotions, manager).execute(admin(), { query });
        if (!result.ok) throw new Error(`list refused: ${JSON.stringify(result.error)}`);
        return result.value;
      };
      const names = async (query: Record<string, string>) =>
        (await page(query)).items.map((row) => row.name).sort();
      const fileText = async (query: Record<string, string>, manager = true) => {
        const result = await makeList(ExportAdminPromotions, manager).execute(admin(), { query });
        if (!result.ok) throw new Error(`export refused: ${JSON.stringify(result.error)}`);
        let text = '';
        for await (const chunk of result.value.chunks) text += String(chunk);
        return {
          ...result.value,
          lines: text
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split('\r\n'),
        };
      };

      it('lists the tabs, filters and both paging modes, newest first', async () => {
        await seed();
        const first = await page({ pageSize: '3' });
        expect(first).toMatchObject({ view: 'all', total: 8, page: 1, pageSize: 3, hasNext: true });
        expect(first.items.map((row) => row.name)).toEqual(['Waiting', 'Held', 'Seller sale']);
        const next = await page({ pageSize: '3', page: '3', paging: 'prev-next' });
        expect(next).toMatchObject({ total: null, hasNext: false });
        expect(next.items).toHaveLength(2);
        expect(await names({ view: 'paused' })).toEqual(['Held']);
        expect(await names({ view: 'ended' })).toEqual(['Old cart']);
        expect(await names({ status: 'BUDGET_USED_UP' })).toEqual(['Used up']);
        expect(await names({ view: 'paused', status: 'ACTIVE' })).toEqual([]);
        expect(await names({ owner: 'SELLER' })).toEqual(['Seller sale', 'Waiting']);
        expect(await names({ funding: 'SELLER', view: 'active' })).toEqual(['Seller sale']);
        expect(await names({ type: 'FREE_SHIPPING' })).toEqual(['Winter shipping']);
        expect(await names({ q: 'winter' })).toEqual(['Winter shipping']);
        const sale = (await page({ q: 'Seller sale' })).items[0]!;
        expect(sale.seller).toEqual({ id: SELLER, storeName: 'Shop one' });
        expect(sale.money).toMatchObject({ budgetMinor: null, budgetUse: null });
        // A name that is not known does not hide the seller.
        expect((await page({ q: 'Waiting' })).items[0]!.seller).toEqual({
          id: SELLER_2,
          storeName: null,
        });
        expect((await page({ sort: 'name' })).items[0]!.name).toBe('Base cart');
      });

      it('warns from exactly 80% of the budget, for running promotions only', async () => {
        const live = await seed();
        clone(live, 20, { name: 'At 79', budgetMinor: 10_000n }, 7_999n);
        clone(live, 21, { name: 'At 80', budgetMinor: 10_000n }, 8_000n);
        clone(live, 22, { name: 'Paused at 90', budgetMinor: 10_000n, status: 'PAUSED' }, 9_000n);
        const warned = await page({ budget: 'warning', sort: 'name' });
        expect(warned.items.map((row) => row.name)).toEqual(['At 80', 'Used up']);
        expect(warned.items.map((row) => row.money?.budgetUse)).toEqual([
          { percent: 80, level: 'warning' },
          { percent: 100, level: 'used-up' },
        ]);
        expect((await page({ q: 'At 79' })).items[0]!.money?.budgetUse).toEqual({
          percent: 79,
          level: 'ok',
        });
        const counted = await makeList(CountAdminPromotions).execute(admin(), {
          query: { q: 'At 79' },
        });
        // The tabs follow the search; the warning is about the whole Market.
        expect(counted).toMatchObject({
          ok: true,
          value: {
            counts: { all: 1, active: 1 },
            budgetWarnings: 2,
            testMode: !taxAnswered,
          },
        });
      });

      it('counts the credits of a wallet-credit promotion as its spend', async () => {
        const live = await seed();
        const cashback = clone(live, 23, { name: 'Back', type: 'CASHBACK', budgetMinor: 1_000n });
        deps = {
          ...deps,
          credits: Object.assign(Object.create(deps.credits) as typeof deps.credits, {
            reservedTotal: (_market: unknown, promotionId: Id<'Promotion'>) =>
              Promise.resolve(promotionId === cashback.id ? 850n : 0n),
          }),
        };
        expect(await names({ budget: 'warning' })).toEqual(['Back', 'Used up']);
      });

      it('gives a Viewer no money, no review tab and no way to ask for them', async () => {
        await seed();
        const view = await page({}, false);
        expect(view.items.every((row) => row.money === null)).toBe(true);
        expect(view.items.find((row) => row.name === 'Used up')?.status).toBe('ACTIVE');
        const counted = await makeList(CountAdminPromotions, false).execute(admin(), {});
        expect(counted.ok && counted.value.budgetWarnings).toBeNull();
        expect(counted.ok && counted.value.counts).not.toHaveProperty('needs-review');
        const denied = { ok: false, error: { code: 'access.denied' } };
        for (const query of [
          { view: 'needs-review' },
          { funding: 'SELLER' },
          { budget: 'warning' },
          { status: 'BUDGET_USED_UP' },
        ]) {
          for (const type of [ListAdminPromotions, ExportAdminPromotions] as const) {
            expect(
              await makeList<InstanceType<typeof type>>(type, false).execute(admin(), { query }),
            ).toEqual(denied);
          }
        }
        for (const columns of ['budget', 'status,funding']) {
          expect(
            await makeList(ExportAdminPromotions, false).execute(admin(), { query: { columns } }),
          ).toEqual(denied);
        }
        const { lines } = await fileText({ columns: 'status,uses' }, false);
        expect(lines).toHaveLength(9);
      });

      it('refuses anyone but an admin, an unknown key and a bad value, and answers disabled when off', async () => {
        await seed();
        const use = makeList(ListAdminPromotions);
        for (const context of [seller(), customer, anonymous, actingAs(admin())]) {
          expect(await use.execute(context, {})).toMatchObject({ ok: false });
        }
        for (const [query, path] of [
          [{ color: 'red' }, 'color'],
          [{ view: 'soon' }, 'view'],
          [{ type: 'CART_CODE,X' }, 'type'],
          [{ budget: 'low' }, 'budget'],
          [{ sort: 'money' }, 'sort'],
          [{ page: '0' }, 'page'],
          [{ q: 'x'.repeat(101) }, 'q'],
          [{ q: ['a', 'b'] }, 'q'],
        ] as const) {
          expect(await use.execute(admin(), { query })).toMatchObject({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path }] },
          });
        }
        await setting.save(market, {
          status: 'off',
          updatedAt: T0,
          updatedByAccountId: ADMIN,
        } as never);
        for (const type of [
          ListAdminPromotions,
          CountAdminPromotions,
          ExportAdminPromotions,
        ] as const) {
          expect(await makeList<InstanceType<typeof type>>(type).execute(admin(), {})).toEqual({
            ok: false,
            error: { code: 'promotions.disabled' },
          });
        }
      });

      it('writes the chosen rows or everything the filters match, with money as decimal text', async () => {
        const live = await seed();
        const used = [...promotions.records.values()].find((one) => one.name === 'Used up')!;
        clone(live, 30, { name: '=1+1' });
        const all = await fileText({ columns: 'type,status', sort: 'name' });
        expect(all.filename).toBe('promotions-2026-10-25.csv');
        expect(all.lines[0]).toBe('Promotion ID,Name,Code,Type,Status,Paused by,Test mode');
        expect(all.lines).toHaveLength(10);
        // A cell that starts like a formula is guarded.
        expect(all.lines.find((line) => line.includes('1+1'))).toContain(`'=1+1`);
        const one = await fileText({ ids: used.id, columns: 'budget,created-by', view: 'ended' });
        expect(one.lines).toHaveLength(2);
        const exponent = new Intl.NumberFormat('en', {
          style: 'currency',
          currency,
        }).resolvedOptions().maximumFractionDigits!;
        const amount = (5000 / 10 ** exponent).toFixed(exponent);
        expect(one.lines[1]).toContain(`,${amount},${amount},100,${currency},Platform,`);
        expect(
          await makeList(ExportAdminPromotions).execute(admin(), {
            query: { ids: `${used.id},${id<'Promotion'>(0xdead)}` },
          }),
        ).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
        expect((await fileText({ format: 'xlsx' })).filename).toBe('promotions-2026-10-25.xlsx');
      });
    });

    describe('activity', () => {
      let trail: InMemoryAuditTrail;
      let actors: FakeChangeActors;
      beforeEach(() => {
        trail = new InMemoryAuditTrail(clock);
        actors = new FakeChangeActors();
        actors.labels.set(ADMIN, { kind: 'member', displayName: 'Dana Admin' });
        deps = { ...deps, audit: trail, auditTrail: trail, actors };
      });

      it('lists create, pause, resume and budget change newest first, with who and what changed', async () => {
        const created = await make(CreatePromotion).execute(admin(), platformCart());
        if (!created.ok) throw new Error('create');
        clock.advance(Temporal.Duration.from({ hours: 1 }));
        await make(PausePromotion).execute(admin(), { promotionId: created.value.id });
        clock.advance(Temporal.Duration.from({ hours: 1 }));
        await make(ResumePromotion).execute(admin(), { promotionId: created.value.id });

        const page = await make(ViewPromotionActivity).execute(admin(), {
          promotionId: created.value.id,
        });
        expect(page.ok).toBe(true);
        if (!page.ok) return;
        expect(page.value.items.map((item) => item.kind)).toEqual(['resumed', 'paused', 'created']);
        expect(page.value.items.every((item) => item.byDisplayName === 'Dana Admin')).toBe(true);
        expect(page.value.items[1]!.changes).toEqual(
          expect.arrayContaining([{ field: 'status', before: 'active', after: 'paused' }]),
        );
        const text = JSON.stringify(page.value);
        expect(text).not.toContain('stepUp');
        // The name and the code of a promotion are never in an audit row, so never here.
        expect(text).not.toContain('Platform cart');
        expect(page.value.next).toBeNull();
      });

      it('pages with the id of the last row, refuses an unknown cursor and an unknown promotion', async () => {
        const created = await make(CreatePromotion).execute(admin(), platformCart());
        if (!created.ok) throw new Error('create');
        await make(PausePromotion).execute(admin(), { promotionId: created.value.id });
        await make(ResumePromotion).execute(admin(), { promotionId: created.value.id });
        const first = await make(ViewPromotionActivity).execute(admin(), {
          promotionId: created.value.id,
          limit: 2,
        });
        if (!first.ok) throw new Error('first');
        expect(first.value.items).toHaveLength(2);
        expect(first.value.next).toBe(first.value.items[1]!.id);
        const second = await make(ViewPromotionActivity).execute(admin(), {
          promotionId: created.value.id,
          limit: 2,
          after: first.value.next,
        });
        expect(second.ok && second.value.items.map((i) => i.kind)).toEqual(['created']);
        expect(
          await make(ViewPromotionActivity).execute(admin(), {
            promotionId: created.value.id,
            after: id<'Promotion'>(0x9999),
          }),
        ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
        expect(
          await make(ViewPromotionActivity).execute(admin(), { promotionId: id<'Promotion'>(0x1) }),
        ).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
        expect(
          await make(ViewPromotionActivity).execute(admin(), { promotionId: 'x', limit: 99 }),
        ).toMatchObject({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [
              { path: 'promotionId', code: 'value' },
              { path: 'limit', code: 'value' },
            ],
          },
        });
      });

      it('still lists the rows, unnamed, when identity cannot answer', async () => {
        const created = await make(CreatePromotion).execute(admin(), platformCart());
        if (!created.ok) throw new Error('create');
        actors.failure = new Error('identity down');
        const page = await make(ViewPromotionActivity).execute(admin(), {
          promotionId: created.value.id,
        });
        expect(page.ok && page.value.items[0]).toMatchObject({
          kind: 'created',
          byDisplayName: null,
          byKind: 'member',
        });
      });
    });

    describe('the offers of a marketing campaign', () => {
      const offersOf = (context: CallContext, promotionIds: readonly Id<'Promotion'>[]) =>
        make(DescribeCampaignOffers).execute(context, { promotionIds });

      it('are the named promotions with their state, spend and joined sellers', async () => {
        const live = await seed();
        const shared = clone(live, 9, { funding: 'CO_FUNDED', platformSplitBps: 4000 });
        const held = clone(live, 10, { status: 'PAUSED', pausedBy: 'ADMIN' });
        const own = clone(live, 11, { funding: 'SELLER', ownerSellerId: SELLER });
        await optIns.optIn(market, shared.id, SELLER, T0);
        await optIns.optIn(market, shared.id, SELLER_2, T0);
        await optIns.withdraw(market, shared.id, SELLER, T0);
        const unknown = id<'Promotion'>(0xdead);
        const answer = await offersOf(admin(), [shared.id, held.id, own.id, unknown, held.id]);
        if (!answer.ok) throw new Error(answer.error.code);
        const byId = new Map(answer.value.map((one) => [one.id, one]));
        expect(byId.size).toBe(3);
        expect(byId.get(shared.id)).toMatchObject({
          funding: 'CO_FUNDED',
          platformOwned: true,
          joinedSellers: 1,
          currency,
        });
        expect(byId.get(held.id)).toMatchObject({ status: 'PAUSED', joinedSellers: 0 });
        expect(byId.get(own.id)).toMatchObject({ platformOwned: false });
      });

      it('are refused to anyone but an admin as themselves, off, and outside 1 to 200 ids', async () => {
        const live = await seed();
        for (const context of [seller(), customer, anonymous, system, actingAs(admin())]) {
          expect(await offersOf(context, [live])).toMatchObject({ ok: false });
        }
        const many = Array.from({ length: 201 }, (_, n) => id<'Promotion'>(0x9000 + n));
        for (const ids of [[], many]) {
          expect(await offersOf(admin(), ids)).toEqual({
            ok: false,
            error: { code: 'validation.failed' },
          });
        }
        await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
        expect(await offersOf(admin(), [live])).toEqual({
          ok: false,
          error: { code: 'promotions.disabled' },
        });
      });
    });

    describe('the budget of a marketing campaign', () => {
      const campaignId = id<'Campaign'>(0xca);

      it('pauses the live promotions of the platform, once, as paused by an admin', async () => {
        const live = await seed();
        const active = clone(live, 12, { status: 'ACTIVE' });
        const held = clone(live, 13, { status: 'PAUSED', pausedBy: 'ADMIN' });
        const own = clone(live, 14, {
          status: 'ACTIVE',
          funding: 'SELLER',
          ownerSellerId: SELLER,
        });
        const promotionIds = [active.id, held.id, own.id, id<'Promotion'>(0xdead)];
        const stop = () => make(StopCampaignOffers).execute(system, { campaignId, promotionIds });
        expect(await stop()).toEqual({ ok: true, value: { stopped: 1 } });
        expect(await stop()).toEqual({ ok: true, value: { stopped: 0 } });
        const [after, sellers] = await promotions
          .findMany(market, [active.id, own.id])
          .then((rows) => [active.id, own.id].map((one) => rows.find((row) => row.id === one)!));
        expect(after).toMatchObject({ status: 'PAUSED', pausedBy: 'ADMIN' });
        expect(sellers).toMatchObject({ status: 'ACTIVE' });
        expect(
          audit.entries.filter((e) => e.action === 'promotions.promotion.stopped-for-budget'),
        ).toHaveLength(1);
      });

      it('pauses the others when one cannot be paused, then reports the failure', async () => {
        const live = await seed();
        const [first, second] = [clone(live, 4, {}), clone(live, 5, {})];
        const lock = jest
          .spyOn(promotions, 'findForUpdate')
          .mockRejectedValueOnce(new RangeError('broken'));
        const promotionIds = [first.id, second.id];
        await expect(
          make(StopCampaignOffers).execute(system, { campaignId, promotionIds }),
        ).rejects.toMatchObject({ cause: expect.any(RangeError) as unknown });
        lock.mockRestore();
        const rows = await promotions.findMany(market, promotionIds);
        expect(rows.find((row) => row.id === first.id)).toMatchObject({ status: 'ACTIVE' });
        expect(rows.find((row) => row.id === second.id)).toMatchObject({ status: 'PAUSED' });
      });

      it('is read and enforced by the system alone, and not while promotions are off', async () => {
        const live = await seed();
        const input = { campaignId, promotionIds: [live] };
        const spend = await make(CampaignPlatformSpendQuery).execute(system, input);
        expect(spend.ok && [...spend.value.keys()]).toEqual([live]);
        for (const context of [admin(), seller(), customer, anonymous]) {
          expect(await make(StopCampaignOffers).execute(context, input)).toMatchObject({
            ok: false,
          });
          expect(await make(CampaignPlatformSpendQuery).execute(context, input)).toMatchObject({
            ok: false,
          });
        }
        await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
        for (const type of [StopCampaignOffers, CampaignPlatformSpendQuery]) {
          const use = new (type as typeof StopCampaignOffers)(gate, deps);
          expect(await use.execute(system, input)).toEqual({
            ok: false,
            error: { code: 'promotions.disabled' },
          });
        }
      });
    });

    describe('sellers of a co-funded campaign', () => {
      it('lists the opt-ins oldest first with withdrawals, and refuses a promotion that is not co-funded', async () => {
        const live = await seed();
        const campaign = clone(live, 9, {
          name: 'Co-funded week',
          funding: 'CO_FUNDED',
          platformSplitBps: 4000,
        });
        await optIns.optIn(market, campaign.id, SELLER, T0);
        await optIns.optIn(market, campaign.id, SELLER_2, T0.add({ hours: 2 }));
        await optIns.withdraw(market, campaign.id, SELLER, T0.add({ hours: 5 }));

        const answer = await make(ViewCampaignMembers).execute(admin(), {
          promotionId: campaign.id,
        });
        expect(answer).toEqual({
          ok: true,
          value: {
            promotionId: campaign.id,
            platformSplitBps: 4000,
            liveCount: 1,
            members: [
              {
                promotionId: campaign.id,
                sellerId: SELLER,
                optedInAt: T0,
                withdrawnAt: T0.add({ hours: 5 }),
              },
              {
                promotionId: campaign.id,
                sellerId: SELLER_2,
                optedInAt: T0.add({ hours: 2 }),
                withdrawnAt: null,
              },
            ],
          },
        });
        expect(await make(ViewCampaignMembers).execute(admin(), { promotionId: live })).toEqual({
          ok: false,
          error: { code: 'promotions.invalid-state' },
        });
        expect(
          await make(ViewCampaignMembers).execute(admin(), { promotionId: id<'Promotion'>(0x2) }),
        ).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
      });
    });
  });

  describe('admin promotions', () => {
    beforeEach(switchOn);

    it('creates a platform promotion, audited, and lists it with and without the cost', async () => {
      const created = await make(CreatePromotion).execute(admin(), platformCart());
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.value.status).toBe('ACTIVE');
      expect(audit.entries.at(-1)?.action).toBe('promotions.promotion.created');

      const full = await make(ListPromotionsFull).execute(admin(), {});
      expect(full.ok && full.value.items.map((p) => p.id)).toEqual([created.value.id]);
      const usage = await make(ListPromotions).execute(admin(), {});
      expect(usage.ok).toBe(true);
      if (!usage.ok) return;
      // A Viewer's view carries usage counts only: no budget, no cap, no cost.
      expect(Object.keys(usage.value.items[0]!)).not.toEqual(
        expect.arrayContaining(['budgetMinor']),
      );
      expect(
        JSON.stringify(usage.value, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
      ).not.toContain('100000');
    });

    it('refuses a platform promotion without a budget, and a seller type from an admin', async () => {
      const noBudget = await make(CreatePromotion).execute(
        admin(),
        platformCart({ budgetMinor: undefined }),
      );
      expect(noBudget).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'budgetMinor', code: 'required' }] },
      });
      const wrongType = await make(CreatePromotion).execute(admin(), sale());
      expect(wrongType).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('refuses an acting-as admin and a non-admin', async () => {
      expect(await createPromotion(deps, actingAs(admin()), platformCart(), 'admin')).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await make(CreatePromotion).execute(seller(), platformCart())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await make(CreatePromotion).execute(customer, platformCart())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(promotions.records.size).toBe(0);
    });

    it('keeps platform money in test mode while the tax ruling is open', async () => {
      const live = await make(CreatePromotion).execute(admin(), platformCart({ testMode: false }));
      if (taxAnswered) expect(live.ok).toBe(true);
      else {
        expect(live).toMatchObject({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'testMode', code: 'required' }] },
        });
      }
    });

    it('asks for a fresh code above the Market step-up amount, and spends it once', async () => {
      const big = platformCart({
        budgetMinor: String(BigInt(rules.platformBudgetStepUpMinor) + 1n),
      });
      const refused = await make(CreatePromotion).execute(admin(), big);
      expect(refused).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'promotions.platform-funding.approve',
        },
      });
      expect(promotions.records.size).toBe(0);

      stepUp.fresh = true;
      const created = await make(CreatePromotion).execute(admin(), big);
      expect(created.ok).toBe(true);
      expect(stepUp.spent).toEqual(['promotions.platform-funding.approve']);
      expect(Object.keys(audit.entries.at(-1)?.after ?? {})).toContain('stepUpSessionId');
    });

    it('needs a fresh code to raise a budget past the step-up amount, not to lower one', async () => {
      const created = await make(CreatePromotion).execute(admin(), platformCart());
      if (!created.ok) throw new Error('create failed');
      const above = String(BigInt(rules.platformBudgetStepUpMinor) + 5n);
      expect(
        await make(SetPromotionBudget).execute(admin(), {
          promotionId: created.value.id,
          budgetMinor: above,
        }),
      ).toMatchObject({ ok: false, error: { code: 'second-factor.required' } });
      stepUp.fresh = true;
      const raised = await make(SetPromotionBudget).execute(admin(), {
        promotionId: created.value.id,
        budgetMinor: above,
      });
      expect(raised.ok).toBe(true);
      const lowered = await make(SetPromotionBudget).execute(admin(), {
        promotionId: created.value.id,
        budgetMinor: '5000',
      });
      expect(lowered.ok).toBe(true);
      expect(audit.entries.map((e) => e.action)).toContain('promotions.promotion.budget-changed');
    });

    it('needs a fresh code to flag a special campaign', async () => {
      const special = platformCart({ specialCampaign: true });
      expect(await make(CreatePromotion).execute(admin(), special)).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required' },
      });
      stepUp.fresh = true;
      const created = await make(CreatePromotion).execute(admin(), special);
      expect(created.ok && created.value.specialCampaign).toBe(true);
    });

    it('keeps a promotion code unique in the Market', async () => {
      const coded = platformCart({ type: 'CART_CODE', code: 'WELCOME-10' });
      expect((await make(CreatePromotion).execute(admin(), coded)).ok).toBe(true);
      expect(await make(CreatePromotion).execute(admin(), coded)).toEqual({
        ok: false,
        error: { code: 'promotions.code-taken' },
      });
    });

    it('pauses and resumes, idempotently, with an audit row for each change', async () => {
      const created = await make(CreatePromotion).execute(admin(), platformCart());
      if (!created.ok) throw new Error('create failed');
      const input = { promotionId: created.value.id };
      const paused = await make(PausePromotion).execute(admin(), input);
      expect(paused.ok && paused.value.status).toBe('PAUSED');
      await make(PausePromotion).execute(admin(), input);
      const resumed = await make(ResumePromotion).execute(admin(), input);
      expect(resumed.ok && resumed.value.status).toBe('ACTIVE');
      expect(audit.entries.map((e) => e.action).filter((a) => a.endsWith('paused'))).toHaveLength(
        1,
      );
      expect(await makeList(ViewPromotion).execute(admin(), { promotionId: 'nope' })).toMatchObject(
        {
          ok: false,
          error: { code: 'validation.failed' },
        },
      );
    });

    it('edits a platform promotion but never its type, funding or code', async () => {
      const created = await make(CreatePromotion).execute(admin(), platformCart());
      if (!created.ok) throw new Error('create failed');
      const edited = await make(EditPromotion).execute(admin(), {
        ...platformCart({ name: 'Renamed', reward: { kind: 'PERCENT', bps: 700 } }),
        promotionId: created.value.id,
      });
      expect(edited.ok && edited.value.name).toBe('Renamed');
      const retyped = await make(EditPromotion).execute(admin(), {
        ...platformCart({ type: 'CART_CODE', code: 'ABCD-1234' }),
        promotionId: created.value.id,
      });
      expect(retyped).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  describe('seller promotions', () => {
    beforeEach(switchOn);

    it('goes live at once for a long-standing seller with a modest discount', async () => {
      const created = await make(CreateOwnPromotion).execute(seller(), sale());
      expect(created.ok && created.value.status).toBe('ACTIVE');
      // It applies at once; a post-publication check is queued for an admin to look at later.
      expect([...reviewQueue.entries.values()].map((e) => e.reason)).toEqual(['POST_REVIEW']);
      expect(audit.entries.at(-1)?.action).toBe('promotions.promotion.created');
    });

    it('waits for an admin when the seller is new, and when the seller age is unknown', async () => {
      const fresh = await make(CreateOwnPromotion).execute(
        seller(SELLER_2, SELLER_2_ACCOUNT),
        sale(),
      );
      expect(fresh.ok && fresh.value.status).toBe('PENDING_APPROVAL');
      expect([...reviewQueue.entries.values()][0]?.reason).toBe('NEW_SELLER');

      // An unknown age (never approved, or the read failed) is treated as new (fail closed).
      deps = { ...deps, sellerActivity: new FakeSellerActivity() };
      const unknown = await make(CreateOwnPromotion).execute(seller(), sale());
      expect(unknown.ok && unknown.value.status).toBe('PENDING_APPROVAL');
    });

    it('waits for an admin above the Market high-discount threshold', async () => {
      const high = await make(CreateOwnPromotion).execute(
        seller(),
        sale({ reward: { kind: 'PERCENT', bps: rules.priorApprovalDiscountBps + 100 } }),
      );
      expect(high.ok && high.value.status).toBe('PENDING_APPROVAL');
      expect([...reviewQueue.entries.values()][0]?.reason).toBe('HIGH_DISCOUNT');
    });

    it('refuses what a seller may not do: over the maximum, test mode, platform money, a special campaign', async () => {
      const over = await make(CreateOwnPromotion).execute(
        seller(),
        sale({ reward: { kind: 'PERCENT', bps: rules.sellerMaxDiscountBps + 1 } }),
      );
      expect(over).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'reward.bps', code: 'exceeds-seller-maximum' }] },
      });
      for (const extra of [
        { testMode: true },
        { funding: 'PLATFORM', budgetMinor: '1000' },
        { specialCampaign: true },
        { type: 'FREE_SHIPPING', minSpendMinor: '1000' },
      ]) {
        const result = await make(CreateOwnPromotion).execute(seller(), sale(extra));
        expect(result).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      }
      expect(promotions.records.size).toBe(0);
    });

    it('is refused in an acting-as session and for a non-seller', async () => {
      expect(await createPromotion(deps, actingAs(seller()), sale(), 'seller')).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await make(CreateOwnPromotion).execute(admin(), sale())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('lets a seller see and change its own promotions only', async () => {
      const mine = await make(CreateOwnPromotion).execute(seller(), sale());
      if (!mine.ok) throw new Error('create failed');
      const theirs = seller(SELLER_2, SELLER_2_ACCOUNT);
      const input = { promotionId: mine.value.id };
      expect(await make(PauseOwnPromotion).execute(theirs, input)).toEqual({
        ok: false,
        error: { code: 'promotions.not-found' },
      });
      expect(
        await make(EditOwnPromotion).execute(theirs, { ...sale(), promotionId: mine.value.id }),
      ).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
      const listed = await make(ListOwnPromotions).execute(theirs, {});
      expect(listed.ok && listed.value).toEqual([]);
      const own = await make(ListOwnPromotions).execute(seller(), {});
      expect(own.ok && own.value.map((p) => p.id)).toEqual([mine.value.id]);
    });

    it('re-opens the review when a seller edits, and cannot lift an admin pause', async () => {
      const mine = await make(CreateOwnPromotion).execute(seller(), sale());
      if (!mine.ok) throw new Error('create failed');
      const edited = await make(EditOwnPromotion).execute(seller(), {
        ...sale({ name: 'Changed' }),
        promotionId: mine.value.id,
      });
      expect(edited.ok && edited.value.status).toBe('ACTIVE');
      expect([...reviewQueue.entries.values()].map((e) => e.reason)).toEqual(['POST_REVIEW']);

      await make(PausePromotion).execute(admin(), { promotionId: mine.value.id });
      expect(
        await make(ResumeOwnPromotion).execute(seller(), { promotionId: mine.value.id }),
      ).toEqual({ ok: false, error: { code: 'promotions.invalid-state' } });
      await make(ResumePromotion).execute(admin(), { promotionId: mine.value.id });
      await make(PauseOwnPromotion).execute(seller(), { promotionId: mine.value.id });
      const resumed = await make(ResumeOwnPromotion).execute(seller(), {
        promotionId: mine.value.id,
      });
      expect(resumed.ok && resumed.value.status).toBe('ACTIVE');
    });
  });

  describe('the review queue', () => {
    beforeEach(switchOn);

    it('approves a pending promotion once, then refuses a second decision', async () => {
      const pending = await make(CreateOwnPromotion).execute(
        seller(SELLER_2, SELLER_2_ACCOUNT),
        sale(),
      );
      if (!pending.ok) throw new Error('create failed');
      const queue = await make(ListPromotionReviews).execute(admin(), {});
      expect(queue.ok && queue.value).toHaveLength(1);
      if (!queue.ok) return;
      const reviewId = queue.value[0]!.review.id;

      expect(
        await decideReview(deps, actingAs(admin()), {
          reviewId,
          decision: 'APPROVE',
          promotionVersion: queue.value[0]!.promotion.updatedAt.toString(),
        }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      const approved = await make(DecidePromotionReview).execute(admin(), {
        reviewId,
        decision: 'APPROVE',
        promotionVersion: queue.value[0]!.promotion.updatedAt.toString(),
      });
      expect(approved.ok).toBe(true);
      expect(promotions.records.get(pending.value.id)?.status).toBe('ACTIVE');
      expect(audit.entries.at(-1)?.action).toBe('promotions.review.decided');
      expect(
        await make(DecidePromotionReview).execute(admin(), {
          reviewId,
          decision: 'REJECT',
          rejectionReason: 'MISLEADING',
          promotionVersion: queue.value[0]!.promotion.updatedAt.toString(),
        }),
      ).toEqual({ ok: false, error: { code: 'promotions.invalid-state' } });
    });

    it('rejecting ends the promotion', async () => {
      const pending = await make(CreateOwnPromotion).execute(
        seller(SELLER_2, SELLER_2_ACCOUNT),
        sale(),
      );
      if (!pending.ok) throw new Error('create failed');
      const reviewId = [...reviewQueue.entries.keys()][0]!;
      const rejected = await make(DecidePromotionReview).execute(admin(), {
        reviewId,
        decision: 'REJECT',
        rejectionReason: 'MISLEADING',
        promotionVersion: promotions.records.get(pending.value.id)!.updatedAt.toString(),
      });
      expect(rejected.ok).toBe(true);
      expect(promotions.records.get(pending.value.id)?.status).toBe('REJECTED');
    });

    describe('the queue as a super list', () => {
      const ADVANCE = Temporal.Duration.from({ hours: 1 });
      const ask = <T extends { execute: (context: CallContext, input: never) => unknown }>(
        use: T,
        query: Record<string, unknown> = {},
      ) => use.execute(admin(), { query } as never) as ReturnType<T['execute']>;
      const page = async (query: Record<string, unknown> = {}) => {
        const result = await makeList(ListReviewQueue).execute(admin(), { query });
        if (!result.ok) throw new Error(`list refused: ${JSON.stringify(result.error)}`);
        return result.value;
      };
      const names = async (query: Record<string, unknown> = {}) =>
        (await page(query)).items.map((row) => row.promotion.name);
      const file = async (query: Record<string, string>) => {
        const result = await makeList(ExportReviewQueue).execute(admin(), { query });
        if (!result.ok) throw new Error(`export refused: ${JSON.stringify(result.error)}`);
        let text = '';
        for await (const chunk of result.value.chunks) text += String(chunk);
        const lines = text
          .replace(/^\uFEFF/, '')
          .trimEnd()
          .split('\r\n');
        return { filename: result.value.filename, lines };
      };
      const decide = (row: { review: ReviewEntry; promotion: PromotionView }, extra: object) =>
        make(DecidePromotionReview).execute(admin(), {
          reviewId: row.review.id,
          promotionVersion: row.promotion.updatedAt.toString(),
          ...extra,
        });
      /** Four entries, an hour apart: two of the new seller, two of the old one. */
      const queue = async () => {
        reviewQueue.promotions = promotions;
        const later = T0.add({ hours: 48 }).toString();
        for (const [who, extra] of [
          [seller(SELLER_2, SELLER_2_ACCOUNT), { name: 'First of the new shop' }],
          [seller(), { name: 'Small sale', startsAt: later, endsAt: null }],
          [
            seller(),
            {
              name: 'Half price',
              reward: { kind: 'PERCENT', bps: rules.priorApprovalDiscountBps + 100 },
              productIds: [product(2), product(3)],
            },
          ],
          [
            seller(SELLER_2, SELLER_2_ACCOUNT),
            { name: '=Two off', reward: { kind: 'FIXED', amountMinor: '200' } },
          ],
        ] as const) {
          const made = await make(CreateOwnPromotion).execute(who, sale(extra));
          if (!made.ok) throw new Error(`create failed: ${JSON.stringify(made.error)}`);
          clock.advance(ADVANCE);
        }
      };

      it('lists the open entries, who waits longest first, with the terms, the store and the filter options', async () => {
        await queue();
        const first = await page();
        expect(first).toMatchObject({ view: 'open', total: 4, page: 1, hasNext: false });
        expect(first.items.map((row) => [row.promotion.name, row.review.reason])).toEqual([
          ['First of the new shop', 'NEW_SELLER'],
          ['Small sale', 'POST_REVIEW'],
          ['Half price', 'HIGH_DISCOUNT'],
          ['=Two off', 'NEW_SELLER'],
        ]);
        expect(first.items.map((row) => row.displayStatus)).toEqual([
          'PENDING_APPROVAL',
          'SCHEDULED',
          'PENDING_APPROVAL',
          'PENDING_APPROVAL',
        ]);
        expect(first.items[1]?.seller).toEqual({ id: SELLER, storeName: 'Shop one' });
        expect(first.items[0]?.seller).toEqual({ id: SELLER_2, storeName: null });
        expect(first.sellers.map((one) => one.id).sort()).toEqual([SELLER, SELLER_2].sort());
      });

      it('filters, searches, sorts and pages, and keeps the seller options whatever the filter', async () => {
        await queue();
        expect(await names({ reason: 'NEW_SELLER,HIGH_DISCOUNT' })).toHaveLength(3);
        expect(await names({ seller: SELLER })).toEqual(['Small sale', 'Half price']);
        expect(await names({ type: 'CART_CODE' })).toEqual([]);
        expect(await names({ q: 'half' })).toEqual(['Half price']);
        expect((await names({ sort: 'opened', direction: 'desc' }))[0]).toBe('=Two off');
        expect((await names({ sort: 'starts', direction: 'desc' }))[0]).toBe('Small sale');
        expect((await page({ q: 'half' })).sellers).toHaveLength(2);
        const second = await page({ pageSize: '3', page: '2', paging: 'prev-next' });
        expect(second).toMatchObject({ total: null, hasNext: false });
        expect(second.items).toHaveLength(1);
        expect((await page({ pageSize: '3', paging: 'prev-next' })).hasNext).toBe(true);
      });

      it('moves a decided entry to its tab, with the reason and the note of a rejection', async () => {
        await queue();
        const [first, second] = (await page()).items;
        expect((await decide(first!, { decision: 'APPROVE' })).ok).toBe(true);
        clock.advance(ADVANCE);
        const rejected = await decide(second!, {
          decision: 'REJECT',
          rejectionReason: 'WRONG_PRODUCTS',
          rejectionNote: '  Please leave the rice out.  ',
        });
        const rejection = { reason: 'WRONG_PRODUCTS', note: 'Please leave the rice out.' };
        expect(rejected.ok && rejected.value.review.rejection).toEqual(rejection);
        expect(await ask(makeList(CountReviewQueue))).toEqual({
          ok: true,
          value: { counts: { open: 2, approved: 1, rejected: 1, all: 4 } },
        });
        expect(await names({ view: 'approved' })).toEqual(['First of the new shop']);
        const all = await page({ view: 'all', sort: 'decided' });
        expect(all.items.map((row) => row.review.status)).toEqual([
          'REJECTED',
          'APPROVED',
          'OPEN',
          'OPEN',
        ]);
        // The audit row names the reason and never the note.
        const row = audit.entries.at(-1)!;
        expect(JSON.stringify(row)).toContain('wrong-products');
        expect(JSON.stringify(row)).not.toContain('rice');
        // The seller reads both beside its own promotion.
        const own = await make(ListOwnPromotions).execute(seller(), {});
        if (!own.ok) throw new Error('list failed');
        expect(own.value.find((one) => one.name === 'Small sale')?.rejection).toEqual(rejection);
        expect(own.value.find((one) => one.name === 'Half price')?.rejection).toBeNull();
        const detail = await makeList(ViewPromotion).execute(admin(), {
          promotionId: second!.promotion.id,
        });
        expect(detail.ok && detail.value).toMatchObject({ openReviewId: null, rejection });
      });

      it('wants a reason to reject, words with "other", and neither with an approval', async () => {
        await queue();
        const [row] = (await page()).items;
        for (const [extra, path, code] of [
          [{ decision: 'REJECT' }, 'rejectionReason', 'value'],
          [{ decision: 'REJECT', rejectionReason: 'BORING' }, 'rejectionReason', 'value'],
          [{ decision: 'REJECT', rejectionReason: 'OTHER' }, 'rejectionNote', 'required'],
          [
            { decision: 'REJECT', rejectionReason: 'OTHER', rejectionNote: '  ' },
            'rejectionNote',
            'required',
          ],
          [
            { decision: 'REJECT', rejectionReason: 'MISLEADING', rejectionNote: 'x'.repeat(501) },
            'rejectionNote',
            'length',
          ],
          [
            { decision: 'REJECT', rejectionReason: 'MISLEADING', rejectionNote: 'a\u202Eb' },
            'rejectionNote',
            'format',
          ],
          [
            { decision: 'REJECT', rejectionReason: 'MISLEADING', rejectionNote: 5 },
            'rejectionNote',
            'type',
          ],
          [{ decision: 'APPROVE', rejectionReason: 'MISLEADING' }, 'rejectionReason', 'value'],
          [{ decision: 'APPROVE', rejectionNote: 'Fine' }, 'rejectionNote', 'value'],
        ] as const) {
          expect(await decide(row!, extra)).toEqual({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path, code }] },
          });
        }
        expect(reviewQueue.entries.get(row!.review.id)?.status).toBe('OPEN');
      });

      it('shows one entry with its products, the past of the seller and since when it sells', async () => {
        await queue();
        const rows = (await page()).items;
        await decide(rows[1]!, { decision: 'REJECT', rejectionReason: 'DISCOUNT_TOO_HIGH' });
        const seen = await makeList(ViewPromotionReview).execute(admin(), {
          reviewId: rows[2]!.review.id,
        });
        if (!seen.ok) throw new Error('view failed');
        expect(seen.value.promotion.updatedAt).toEqual(rows[2]!.promotion.updatedAt);
        expect(seen.value.products).toEqual([
          { id: product(2), name: 'Rice' },
          { id: product(3), name: null },
        ]);
        expect(seen.value.sellerActiveSince).toEqual(T0.subtract({ hours: 24 * 400 }));
        expect(seen.value.history).toMatchObject({
          approved: 0,
          rejected: 1,
          latest: [
            { name: 'Small sale', status: 'REJECTED', rejectionReason: 'DISCOUNT_TOO_HIGH' },
          ],
        });
        for (const [reviewId, code] of [
          ['x', 'validation.failed'],
          [product(9), 'promotions.not-found'],
        ]) {
          expect(await makeList(ViewPromotionReview).execute(admin(), { reviewId })).toMatchObject({
            ok: false,
            error: { code },
          });
        }
      });

      it('names the open entry on the row and the page of the promotion, for a manager only', async () => {
        await queue();
        const [entry] = (await page()).items;
        const open = async (manager: boolean) => {
          const list = await makeList(ListAdminPromotions, manager).execute(admin(), {
            query: { q: 'First' },
          });
          return list.ok ? list.value.items[0]?.openReviewId : undefined;
        };
        expect(await open(true)).toBe(entry!.review.id);
        expect(await open(false)).toBeNull();
        const detail = await makeList(ViewPromotion).execute(admin(), {
          promotionId: entry!.promotion.id,
        });
        expect(detail.ok && detail.value.openReviewId).toBe(entry!.review.id);
      });

      it('writes the chosen entries or everything the filters match', async () => {
        await queue();
        const all = await file({ columns: 'seller,discount,reason', view: 'all' });
        expect(all.filename).toBe('promotion-reviews-2026-10-25.csv');
        expect(all.lines[0]).toBe(
          'Review ID,Promotion ID,Name,Code,Seller,Seller ID,Discount (%),Discount amount,Currency,Why it is here',
        );
        expect(all.lines).toHaveLength(5);
        // A cell that starts like a formula is guarded.
        expect(all.lines.at(-1)).toContain(`'=Two off`);
        expect(all.lines.at(-1)).toContain(currency);
        const [first] = (await page()).items;
        const one = await file({ ids: first!.review.id, view: 'approved' });
        expect(one.lines).toHaveLength(2);
        expect(
          await makeList(ExportReviewQueue).execute(admin(), { query: { ids: product(9) } }),
        ).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
      });

      it('refuses anyone but an admin and an unknown value, and answers disabled when off', async () => {
        await queue();
        const uses = [ListReviewQueue, CountReviewQueue, ExportReviewQueue] as const;
        for (const type of uses) {
          expect(type.access.rule).toEqual({
            kind: 'permissions',
            allOf: ['promotions.promotion.manage'],
          });
        }
        expect(ViewPromotionReview.access.rule).toEqual(ListReviewQueue.access.rule);
        for (const context of [seller(), customer, anonymous, actingAs(admin())]) {
          expect(await makeList(ListReviewQueue).execute(context, {})).toMatchObject({ ok: false });
          expect(
            await makeList(ViewPromotionReview).execute(context, { reviewId: product(1) }),
          ).toMatchObject({ ok: false });
        }
        for (const [query, path] of [
          [{ color: 'red' }, 'color'],
          [{ view: 'later' }, 'view'],
          [{ reason: 'BORED' }, 'reason'],
          [{ seller: 'x' }, 'seller'],
          [{ sort: 'name' }, 'sort'],
          [{ q: 'x'.repeat(101) }, 'q'],
        ] as const) {
          expect(await makeList(ListReviewQueue).execute(admin(), { query })).toMatchObject({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path }] },
          });
        }
        await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
        const off = { ok: false, error: { code: 'promotions.disabled' } };
        expect(await makeList(ListReviewQueue).execute(admin(), {})).toEqual(off);
        expect(await makeList(CountReviewQueue).execute(admin(), {})).toEqual(off);
        expect(await makeList(ExportReviewQueue).execute(admin(), {})).toEqual(off);
        expect(
          await makeList(ViewPromotionReview).execute(admin(), { reviewId: product(1) }),
        ).toEqual(off);
      });
    });
  });

  describe('co-funded campaigns', () => {
    beforeEach(switchOn);

    const campaign = (extra: Record<string, unknown> = {}) =>
      platformCart({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 5000,
        name: 'Big sale',
        ...extra,
      });

    it('a seller opts in and out; a campaign aimed at other sellers does not exist for it', async () => {
      const created = await make(CreatePromotion).execute(admin(), campaign());
      if (!created.ok) throw new Error('create failed');
      const input = joinOf(created.value.id);
      const opted = await make(SetCoFundingOptIn).execute(seller(), input);
      expect(opted).toEqual({ ok: true, value: { promotionId: created.value.id, optedIn: true } });
      expect((await optIns.liveSellers(market, [created.value.id])).get(created.value.id)).toEqual([
        SELLER,
      ]);
      // The campaign has started: leaving is no longer the seller's to do.
      expect(await make(SetCoFundingOptIn).execute(seller(), { ...input, optIn: false })).toEqual({
        ok: false,
        error: { code: 'promotions.invalid-state' },
      });
      expect((await optIns.liveSellers(market, [created.value.id])).get(created.value.id)).toEqual([
        SELLER,
      ]);

      // Before the start, leaving and joining again both work.
      const later = await make(CreatePromotion).execute(
        admin(),
        campaign({ name: 'Later', startsAt: T0.add({ hours: 48 }).toString() }),
      );
      if (!later.ok) throw new Error('create failed');
      const join = joinOf(later.value.id);
      await make(SetCoFundingOptIn).execute(seller(), join);
      await make(SetCoFundingOptIn).execute(seller(), { ...join, optIn: false });
      expect((await optIns.liveSellers(market, [later.value.id])).size).toBe(0);
      await make(SetCoFundingOptIn).execute(seller(), join);
      expect((await optIns.liveSellers(market, [later.value.id])).get(later.value.id)).toEqual([
        SELLER,
      ]);

      const aimed = await make(CreatePromotion).execute(
        admin(),
        campaign({ name: 'Aimed', sellerIds: [SELLER_2] }),
      );
      if (!aimed.ok) throw new Error('create failed');
      expect(await make(SetCoFundingOptIn).execute(seller(), joinOf(aimed.value.id))).toEqual({
        ok: false,
        error: { code: 'promotions.not-found' },
      });
    });

    it('joins only the terms the seller read', async () => {
      const created = await make(CreatePromotion).execute(admin(), campaign());
      if (!created.ok) throw new Error('create failed');
      const promotionId = created.value.id;
      const join = (expectedUpdatedAt: unknown) =>
        make(SetCoFundingOptIn).execute(seller(), { promotionId, optIn: true, expectedUpdatedAt });
      const read = created.value.updatedAt.toString();
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      const edited = await make(EditPromotion).execute(admin(), {
        ...campaign({ platformSplitBps: 1000 }),
        promotionId,
      });
      if (!edited.ok) throw new Error('edit failed');
      expect(await join(read)).toEqual({
        ok: false,
        error: { code: 'promotions.invalid-state' },
      });
      expect((await optIns.liveSellers(market, [promotionId])).size).toBe(0);
      expect(await join('yesterday')).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'expectedUpdatedAt', code: 'value' }],
        },
      });
      expect((await join(edited.value.updatedAt.toString())).ok).toBe(true);
    });

    it('refuses a join that names no terms, and records the terms of one that does', async () => {
      const created = await make(CreatePromotion).execute(
        admin(),
        campaign({ startsAt: T0.add({ hours: 48 }).toString() }),
      );
      if (!created.ok) throw new Error('create failed');
      const promotionId = created.value.id;
      expect(await make(SetCoFundingOptIn).execute(seller(), { promotionId, optIn: true })).toEqual(
        {
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'expectedUpdatedAt', code: 'value' }],
          },
        },
      );
      expect((await make(SetCoFundingOptIn).execute(seller(), joinOf(promotionId))).ok).toBe(true);
      const joined = audit.entries.at(-1)?.after as { termsUpdatedAt: unknown };
      expect(joined).toMatchObject({ optedIn: true, sellerId: SELLER });
      expect(String(joined.termsUpdatedAt)).toBe(created.value.updatedAt.toString());
      await make(SetCoFundingOptIn).execute(seller(), { promotionId, optIn: false });
      expect(audit.entries.at(-1)?.after).toEqual({
        optedIn: false,
        sellerId: SELLER,
        termsUpdatedAt: null,
      });
    });

    it('refuses an opt-in from an acting-as seller', async () => {
      const created = await make(CreatePromotion).execute(admin(), campaign());
      if (!created.ok) throw new Error('create failed');
      expect(await setOptIn(deps, actingAs(seller()), joinOf(created.value.id))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });

  describe('seller campaigns (PB2)', () => {
    beforeEach(switchOn);

    const campaign = (extra: Record<string, unknown> = {}) =>
      platformCart({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 3334,
        reward: { kind: 'PERCENT', bps: 1500 },
        name: 'Local week',
        ...extra,
      });
    const create = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreatePromotion).execute(admin(), campaign(extra));
      if (!created.ok) throw new Error('create failed');
      return created.value.id;
    };
    const commission = () => deps.sellerCommission as FakeSellerCommission;
    const catalogue = () => deps.sellerCatalogue as FakeSellerCatalogue;
    const list = (context = seller()) => make(ListSellerCampaigns).execute(context, {});
    const preview = (input: Record<string, unknown>, context = seller()) =>
      make(PreviewSellerPayout).execute(context, input);

    it('lists open campaigns with the split, and nothing the seller may not see', async () => {
      const open = await create();
      const aimed = await create({ name: 'Aimed', sellerIds: [SELLER_2] });
      await create({ name: 'Ended', endsAt: T0.subtract({ hours: 1 }).toString() });
      const result = await list();
      if (!result.ok) throw new Error('list failed');
      expect(result.value.map((view) => view.id)).toEqual([open]);
      expect(result.value.map((view) => view.id)).not.toContain(aimed);
      const view = result.value[0]!;
      expect(view.optedIn).toBe(false);
      expect(view.started).toBe(true);
      expect(view.sellerPaysBps).toBe(1000);
      expect(view.platformPaysBps).toBe(500);
      expect(view.eligible).toEqual({ scope: 'ALL', count: null, productIds: [], groupIds: [] });
      expect(view).not.toHaveProperty('budgetMinor');
      expect(view).not.toHaveProperty('usage');
    });

    it('marks the campaigns the seller joined, and counts the products it sells', async () => {
      const id1 = await create({ productIds: [product(1), product(2), product(3)] });
      const id2 = await create({ name: 'Second' });
      await make(SetCoFundingOptIn).execute(seller(), joinOf(id1));
      catalogue().sells = new Set([product(1), product(3)]);
      const result = await list();
      if (!result.ok) throw new Error('list failed');
      const joined = result.value.find((view) => view.id === id1)!;
      expect(joined.optedIn).toBe(true);
      expect(joined.optedInAt).not.toBeNull();
      expect(joined.eligible).toEqual({
        scope: 'LISTED',
        count: 2,
        productIds: [product(1), product(3)],
        groupIds: [],
      });
      expect(result.value.find((view) => view.id === id2)!.optedIn).toBe(false);
      // The other seller did not join anything.
      const other = await list(seller(SELLER_2, SELLER_2_ACCOUNT));
      expect(other.ok && other.value.every((view) => !view.optedIn)).toBe(true);
    });

    it('says since when a seller is out: it left, or the terms changed', async () => {
      const promotionId = await create({ startsAt: T0.add({ hours: 48 }).toString() });
      const own = async () => {
        const result = await list();
        if (!result.ok) throw new Error('list failed');
        return result.value[0]!;
      };
      expect(await own()).toMatchObject({ optedIn: false, optedInAt: null, leftAt: null });
      await make(SetCoFundingOptIn).execute(seller(), joinOf(promotionId));
      expect(await own()).toMatchObject({ optedIn: true, leftAt: null });
      await make(SetCoFundingOptIn).execute(seller(), { promotionId, optIn: false });
      const out = await own();
      expect(out).toMatchObject({ optedIn: false, optedInAt: null });
      expect(out.leftAt).not.toBeNull();
      // Another seller is told nothing about it.
      const other = await list(seller(SELLER_2, SELLER_2_ACCOUNT));
      expect(other.ok && other.value[0]!.leftAt).toBeNull();
    });

    it('says "unknown" when the catalogue cannot be read', async () => {
      await create({ productIds: [product(1)] });
      catalogue().sells = null;
      const result = await list();
      expect(result.ok && result.value[0]!.eligible).toEqual({
        scope: 'LISTED',
        count: null,
        productIds: [],
        groupIds: [],
      });
    });

    it('lists a campaign with no end, and says "not started" before it starts', async () => {
      const id = await create({
        startsAt: T0.add({ hours: 5 }).toString(),
        endsAt: null,
      });
      const result = await list();
      if (!result.ok) throw new Error('list failed');
      const view = result.value.find((v) => v.id === id)!;
      expect(view.started).toBe(false);
      expect(view.endsAt).toBeNull();
    });

    it('refuses a customer, an admin and an acting-as seller; is off with the switch off', async () => {
      await create();
      expect((await list(customer)).ok).toBe(false);
      expect((await list(admin())).ok).toBe(false);
      expect(await list(actingAs(seller()))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await list()).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
    });

    // The commission base the ledger would use: the amount, less provisional tax when prices
    // include tax (the fake works it out the way the ledger does).
    const baseOf = (amount: bigint) =>
      policy.settings(market)!.pricesIncludeTax
        ? (amount * 20000n + (10000n + 1000n)) / ((10000n + 1000n) * 2n)
        : amount;
    const commissionOf = (base: bigint) => (base * 1500n * 2n + 10000n) / 20000n;

    it('previews a campaign: A$20.00, 15% off split 10/5, commission 15% on the price after the seller part', async () => {
      const id = await create();
      const result = await preview({ promotionId: id, priceMinor: '2000' });
      if (!result.ok) throw new Error('preview failed');
      const base = baseOf(1800n);
      expect(result.value).toMatchObject({
        discount: 300n,
        sellerFunded: 200n,
        platformFunded: 100n,
        shopperPays: 1700n,
        commissionBase: base,
        commission: commissionOf(base),
        sellerGets: base - commissionOf(base),
        commissionRateBps: 1500,
        currency,
        wasPrice: null,
      });
      // The commission was asked on the full price (the engine's commission limit) and on the
      // price after the seller part, with the Market's price convention.
      const asked = (deps.sellerCommission as FakeSellerCommission).asked;
      expect(asked.map((a) => a.amount)).toEqual([2000n, 1800n]);
      expect(asked.map((a) => a.taxRateBps)).toEqual([1000, 1000]);
      expect(result.value).toMatchObject({
        taxRateBps: 1000,
        taxRateEstimated: true,
        sellerReceives: 1800n - commissionOf(base),
        sellerReceivesWithout: 2000n - commissionOf(baseOf(2000n)),
      });
      expect(asked.every((a) => a.taxInclusive === policy.settings(market)!.pricesIncludeTax)).toBe(
        true,
      );
    });

    it('does not let a large price reveal what is left of the platform budget', async () => {
      const id = await create({ budgetMinor: '500' });
      const result = await preview({ promotionId: id, priceMinor: '100000' });
      if (!result.ok) throw new Error('preview failed');
      expect(result.value.discount).toBeGreaterThan(500n);
    });

    it('applies the per-order cap of a campaign', async () => {
      const id = await create({ maxPerOrderMinor: '120' });
      const result = await preview({ promotionId: id, priceMinor: '2000' });
      if (!result.ok) throw new Error('preview failed');
      expect(result.value.discount).toBe(120n);
      expect(result.value.sellerFunded + result.value.platformFunded).toBe(120n);
    });

    it('previews a fixed-amount campaign', async () => {
      const id = await create({ reward: { kind: 'FIXED', amountMinor: '400' } });
      const result = await preview({ promotionId: id, priceMinor: '2000' });
      if (!result.ok) throw new Error('preview failed');
      expect(result.value.discount).toBe(400n);
      expect(result.value.shopperPays).toBe(1600n);
    });

    it("previews the seller's own percentage sale and refuses a rate above the Market limit", async () => {
      const ok = await preview({ discountBps: 2000, priceMinor: '1000' });
      if (!ok.ok) throw new Error('preview failed');
      expect(ok.value.sellerFunded).toBe(200n);
      expect(ok.value.platformFunded).toBe(0n);
      const base = baseOf(800n);
      expect(ok.value.commissionBase).toBe(base);
      expect(ok.value.sellerGets).toBe(base - commissionOf(base));
      const over = await preview({
        discountBps: rules.sellerMaxDiscountBps + 1,
        priceMinor: '1000',
      });
      expect(over).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'discountBps', code: 'value' }] },
      });
    });

    it('fails closed: no commission rate means no money', async () => {
      commission().rate = null;
      expect(await preview({ discountBps: 1000, priceMinor: '1000' })).toEqual({
        ok: false,
        error: { code: 'promotions.unavailable' },
      });
    });

    it('validates the input', async () => {
      const id = await create();
      for (const bad of [
        {},
        { priceMinor: '1000' },
        { promotionId: id, discountBps: 1000, priceMinor: '1000' },
        { promotionId: id, priceMinor: '0' },
        { promotionId: id, priceMinor: '12.5' },
        { promotionId: id, priceMinor: ['1000', '2000'] },
        { promotionId: 'x', priceMinor: '1000' },
        { discountBps: 1000, priceMinor: '1000', offerId: unit(1).offerId },
      ]) {
        const result = await preview(bad);
        expect(result.ok ? 'ok' : result.error.code).toBe('validation.failed');
      }
    });

    it('does not preview a campaign aimed at other sellers, or one that is unknown', async () => {
      const aimed = await create({ sellerIds: [SELLER_2] });
      expect(await preview({ promotionId: aimed, priceMinor: '1000' })).toEqual({
        ok: false,
        error: { code: 'promotions.not-found' },
      });
      expect(await preview({ promotionId: unit(9).offerId, priceMinor: '1000' })).toEqual({
        ok: false,
        error: { code: 'promotions.not-found' },
      });
    });

    it('says whether the was-price shows, only for the seller own sell unit', async () => {
      const u = unit(1);
      commission().offerTaxBps.set(u.offerId, 1000);
      const input = { discountBps: 1000, priceMinor: '1000', ...u };
      history.days = WAS_PRICE.minDaysAtPrice;
      const yes = await preview(input);
      expect(yes.ok && yes.value.wasPrice).toEqual({ eligible: true });
      history.days = WAS_PRICE.minDaysAtPrice - 1;
      const no = await preview(input);
      expect(no.ok && no.value.wasPrice).toEqual({ eligible: false });
      history.days = null;
      const unknown = await preview(input);
      expect(unknown.ok && unknown.value.wasPrice).toEqual({ eligible: false });
      // Someone else's Offer is "not found", and neither its tax rate nor the history is asked.
      catalogue().owns = false;
      history.days = 90;
      const taxAsked = commission().taxAsked.length;
      expect(await preview(input)).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
      expect(commission().taxAsked).toHaveLength(taxAsked);
    });

    describe("on the line's own tax rate", () => {
      const inclusive = () => policy.settings(market)!.pricesIncludeTax;
      // The ledger's rule at a given rate: tax off an inclusive amount, then the commission.
      const ledger = (amount: bigint, taxBps: number) => {
        const base = inclusive()
          ? (amount * 20000n + (10000n + BigInt(taxBps))) / ((10000n + BigInt(taxBps)) * 2n)
          : amount;
        const fee = commissionOf(base);
        return { base, fee, receives: amount - fee };
      };

      it('takes nothing off a GST-free Offer: the commission the ledger posts (15.90 -> 2.39)', async () => {
        const u = unit(2);
        commission().offerTaxBps.set(u.offerId, 0);
        const result = await preview({ discountBps: 100, priceMinor: '1606', ...u });
        if (!result.ok) throw new Error('preview failed');
        // 16.06 less the seller's 1 % (0.16) = 15.90, with no tax taken off.
        const { fee } = ledger(1590n, 0);
        expect(fee).toBe(239n);
        expect(result.value).toMatchObject({
          taxRateBps: 0,
          taxRateEstimated: false,
          commissionBase: 1590n,
          commission: 239n,
          sellerGets: 1590n - 239n,
          sellerReceives: 1590n - 239n,
        });
        expect(commission().taxAsked).toEqual([u.offerId]);
        expect(commission().asked.map((a) => a.taxRateBps)).toEqual([0, 0]);
      });

      it("uses a taxable Offer's own rate, above the provisional one, for both commissions", async () => {
        const u = unit(3);
        commission().offerTaxBps.set(u.offerId, 1500);
        const id = await create();
        const result = await preview({ promotionId: id, priceMinor: '2300', ...u });
        if (!result.ok) throw new Error('preview failed');
        const net = 2300n - result.value.sellerFunded;
        const { base, fee, receives } = ledger(net, 1500);
        expect(result.value).toMatchObject({
          taxRateBps: 1500,
          taxRateEstimated: false,
          commissionBase: base,
          commission: fee,
          sellerGets: base - fee,
          sellerReceives: receives,
        });
        // sellerReceives includes the tax the seller owes; sellerGets does not.
        expect(result.value.sellerReceives - result.value.sellerGets).toBe(net - base);
        expect(commission().asked.map((a) => [a.amount, a.taxRateBps])).toEqual([
          [2300n, 1500],
          [net, 1500],
        ]);
      });

      it('without an Offer uses the rate of a line in no category and marks it an estimate', async () => {
        commission().taxBps = 700;
        const result = await preview({ discountBps: 1000, priceMinor: '1000' });
        if (!result.ok) throw new Error('preview failed');
        const { base, fee, receives } = ledger(900n, 700);
        expect(result.value).toMatchObject({
          taxRateBps: 700,
          taxRateEstimated: true,
          commissionBase: base,
          commission: fee,
          sellerReceives: receives,
        });
        expect(commission().taxAsked).toEqual([null]);
      });

      it('fails closed when the rate cannot be read: no category, or tax refused', async () => {
        // The seller's own Offer whose product has no published tax category.
        const u = unit(4);
        expect(await preview({ discountBps: 1000, priceMinor: '1000', ...u })).toEqual({
          ok: false,
          error: { code: 'promotions.unavailable' },
        });
        commission().taxBps = null;
        expect(await preview({ discountBps: 1000, priceMinor: '1000' })).toEqual({
          ok: false,
          error: { code: 'promotions.unavailable' },
        });
        // No commission was asked without a tax rate.
        expect(commission().asked).toEqual([]);
      });

      it('never takes a tax rate from the request', async () => {
        const result = await preview({
          discountBps: 1000,
          priceMinor: '1000',
          taxRateBps: 0,
        });
        expect(result.ok && result.value.taxRateBps).toBe(1000);
      });
    });
  });

  describe('quotes', () => {
    beforeEach(switchOn);

    const request = (extra: Record<string, unknown> = {}) => ({
      lines: [
        {
          id: 'l1',
          sellerId: SELLER,
          productId: product(1),
          unitPrice: money(10000n, currency),
          quantity: 2,
        },
      ],
      shipping: [],
      code: null,
      isFirstOrder: false,
      testMode: false,
      orderCommission: money(5000n, currency),
      ...extra,
    });

    it('applies a live seller sale and nothing else on a cart without a promotion', async () => {
      const facade = new PromotionsFacadeImplementation(
        make(QuoteDiscounts),
        make(RedeemDiscounts),
        make(CheckWasPrice),
        make(QuoteOwnDiscounts),
        make(RedeemOwnDiscounts),
        make(ListStaleRedemptions),
        make(SettleRedemptions),
        make(DescribeOffer),
        make(ViewFreeShippingThreshold),
      );
      const before = await facade.quote(system, request());
      expect(before.ok && before.value.applied).toEqual([]);

      await make(CreateOwnPromotion).execute(seller(), sale());
      const quoted = await facade.quote(system, request());
      expect(quoted.ok).toBe(true);
      if (!quoted.ok) return;
      expect(quoted.value.enabled).toBe(true);
      expect(quoted.value.applied).toHaveLength(1);
      expect(quoted.value.lines[0]?.discount).toBe(2000n);
    });

    it('does not apply a paused promotion, or one that has not started yet', async () => {
      const facade = new PromotionsFacadeImplementation(
        make(QuoteDiscounts),
        make(RedeemDiscounts),
        make(CheckWasPrice),
        make(QuoteOwnDiscounts),
        make(RedeemOwnDiscounts),
        make(ListStaleRedemptions),
        make(SettleRedemptions),
        make(DescribeOffer),
        make(ViewFreeShippingThreshold),
      );
      const created = await make(CreateOwnPromotion).execute(seller(), sale());
      if (!created.ok) throw new Error('create failed');
      await make(PauseOwnPromotion).execute(seller(), { promotionId: created.value.id });
      const paused = await facade.quote(system, request());
      expect(paused.ok && paused.value.applied).toEqual([]);
      await make(ResumeOwnPromotion).execute(seller(), { promotionId: created.value.id });
      const live = await facade.quote(system, request());
      expect(live.ok && live.value.applied).toHaveLength(1);
    });

    it('starts a promotion at its start time and ends it at its end time', async () => {
      const facade = new PromotionsFacadeImplementation(
        make(QuoteDiscounts),
        make(RedeemDiscounts),
        make(CheckWasPrice),
        make(QuoteOwnDiscounts),
        make(RedeemOwnDiscounts),
        make(ListStaleRedemptions),
        make(SettleRedemptions),
        make(DescribeOffer),
        make(ViewFreeShippingThreshold),
      );
      await make(CreateOwnPromotion).execute(
        seller(),
        sale({
          startsAt: T0.add({ hours: 24 }).toString(),
          endsAt: T0.add({ hours: 48 }).toString(),
        }),
      );
      const early = await facade.quote(system, request());
      expect(early.ok && early.value.applied).toEqual([]);
      clock.advance(Temporal.Duration.from({ hours: 25 }));
      const during = await facade.quote(system, request());
      expect(during.ok && during.value.applied).toHaveLength(1);
      clock.advance(Temporal.Duration.from({ hours: 24 }));
      const after = await facade.quote(system, request());
      expect(after.ok && after.value.applied).toEqual([]);
    });

    it('applies a test-mode promotion to a test order only', async () => {
      const facade = new PromotionsFacadeImplementation(
        make(QuoteDiscounts),
        make(RedeemDiscounts),
        make(CheckWasPrice),
        make(QuoteOwnDiscounts),
        make(RedeemOwnDiscounts),
        make(ListStaleRedemptions),
        make(SettleRedemptions),
        make(DescribeOffer),
        make(ViewFreeShippingThreshold),
      );
      await make(CreatePromotion).execute(
        admin(),
        platformCart({ testMode: true, name: 'Test only' }),
      );
      const real = await facade.quote(system, request());
      expect(real.ok && real.value.applied).toEqual([]);
      const test = await facade.quote(system, request({ testMode: true }));
      expect(test.ok && test.value.applied).toHaveLength(1);
    });

    it('is a system call: no browser actor may run it', async () => {
      const result = await make(QuoteDiscounts).execute(customer, request());
      expect(result.ok).toBe(false);
    });

    it('previews for an admin, with test mode as the default, and refuses an acting-as admin', async () => {
      await make(CreatePromotion).execute(admin(), platformCart({ testMode: true }));
      const body = {
        lines: [
          {
            id: 'l1',
            sellerId: SELLER,
            productId: product(1),
            unitPriceMinor: '10000',
            quantity: 2,
          },
        ],
        orderCommissionMinor: '5000',
      };
      const preview = await make(PreviewQuote).execute(admin(), body);
      expect(preview.ok && preview.value.applied).toHaveLength(1);
      expect(canPreview(actingAs(admin()))).toBe(false);
      expect(canPreview(admin())).toBe(true);
      expect(await make(PreviewQuote).execute(admin(), { lines: [] })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    describe('an unsaved promotion in the test cart', () => {
      const cart = (unitPriceMinor = '10000', quantity = 2) => ({
        lines: [{ id: 'l1', sellerId: SELLER, productId: product(1), unitPriceMinor, quantity }],
      });
      const tryIt = (promotion: object, extra: object = {}) =>
        make(PreviewQuote).execute(admin(), { ...cart(), promotion, ...extra });
      const discountOf = async (promotion: object, extra: object = {}) => {
        const result = await tryIt(promotion, extra);
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        const { draft, applied } = result.value;
        return applied.find((one) => one.promotionId === draft?.promotionId)?.amount ?? 0n;
      };

      it('prices the cart as if the draft were live, and saves nothing', async () => {
        const later = T0.add({ hours: 24 * 30 }).toString();
        expect(await discountOf(platformCart({ startsAt: later }))).toBe(1000n);
        expect(
          await discountOf(platformCart({ type: 'CART_CODE', code: 'WELCOME5', name: 'Code' })),
        ).toBe(1000n);
        expect(await discountOf(platformCart({ type: 'BATCH_CODE' }))).toBe(1000n);
        expect(promotions.records.size).toBe(0);
        // Only switching promotions on is in the audit trail.
        expect(audit.entries).toHaveLength(1);
      });

      it('counts the stores of the cart as joined in a co-funded campaign', async () => {
        const result = await tryIt(
          platformCart({
            type: 'CO_FUNDED_CAMPAIGN',
            funding: 'CO_FUNDED',
            platformSplitBps: 5000,
          }),
        );
        expect(result.ok && result.value.totals).toMatchObject({
          sellerShare: 500n,
          platformShare: 500n,
        });
      });

      it('holds the discount to the standard commission of the Market, and says so', async () => {
        const standard = {
          rateBps: 1500,
          taxRateBps: policy.settings(market)!.provisionalTaxRateBps!,
        };
        const big = await tryIt(platformCart({ reward: { kind: 'PERCENT', bps: 5000 } }));
        const base = policy.settings(market)!.pricesIncludeTax
          ? (20000 * 10000) / (10000 + standard.taxRateBps)
          : 20000;
        expect(big.ok && big.value.totals.platformShare).toBe(
          BigInt(Math.round((Math.round(base) * standard.rateBps) / 10000)),
        );
        expect(big.ok && big.value.draft?.limitedByCommission).toBe(true);
        const small = await tryIt(platformCart());
        expect(small.ok && small.value.draft?.limitedByCommission).toBe(false);
      });

      it('replaces the saved version when an edit is tried, and keeps what it spent', async () => {
        const saved = await make(CreatePromotion).execute(admin(), platformCart());
        if (!saved.ok) throw new Error('not saved');
        const edit = platformCart({ reward: { kind: 'PERCENT', bps: 800 } });
        const extra = { promotionId: saved.value.id };
        expect(await discountOf(edit, extra)).toBe(1600n);
        promotions.usage.set(saved.value.id, {
          usesCount: 1,
          spentMinor: 99900n,
          sellerShareMinor: 0n,
          platformShareMinor: 99900n,
        });
        expect(await discountOf(edit, extra)).toBe(100n);
      });

      it('finds no seller promotion and no unknown one to replace', async () => {
        const own = await make(CreateOwnPromotion).execute(seller(), sale());
        if (!own.ok) throw new Error('not saved');
        for (const promotionId of [own.value.id, id<'Promotion'>(0xdead)]) {
          expect(await tryIt(platformCart(), { promotionId })).toEqual({
            ok: false,
            error: { code: 'promotions.not-found' },
          });
        }
      });

      it('reports the problems of the draft under its own path, and refuses an acting-as admin', async () => {
        expect(await tryIt(platformCart({ budgetMinor: undefined }))).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'promotion.budgetMinor', code: 'required' }],
          },
        });
        expect(
          await make(PreviewQuote).execute(actingAs(admin()), {
            ...cart(),
            promotion: platformCart(),
          }),
        ).toEqual({ ok: false, error: { code: 'access.denied' } });
      });
    });
  });

  describe('the admin form of a promotion', () => {
    beforeEach(switchOn);

    it('reads the limits of the Market, and refuses while promotions are off', async () => {
      const options = await make(ViewPromotionFormOptions).execute(admin(), {});
      expect(options.ok && options.value).toEqual({
        currency,
        timeZone: config.timezone,
        testModeOnly: !taxAnswered,
        testModeTypes: taxAnswered ? [] : [...CREATABLE_TYPES],
        gifts: false,
        stepUpAbove: BigInt(rules.platformBudgetStepUpMinor),
        sellerMaxDiscountBps: rules.sellerMaxDiscountBps,
        codeWarningBps: 1000,
        returningDays: rules.customerGroup?.defaultReturningDays ?? null,
        batchCodes: rules.batchCodes
          ? {
              maxPerBatch: rules.batchCodes.maxPerBatch,
              maxPerPromotion: rules.batchCodes.maxPerPromotion,
            }
          : null,
      });
      expect((await make(ViewPromotionFormOptions).execute(actingAs(admin()), {})).ok).toBe(false);
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await make(ViewPromotionFormOptions).execute(admin(), {})).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
    });

    it('refuses to call a promotion with an exclusion sitewide', async () => {
      const limited = platformCart({ name: 'Site-wide spring', productIds: [product(1)] });
      expect(await make(CreatePromotion).execute(admin(), limited)).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'name', code: 'whole-site-claim' }],
        },
      });
      const open = platformCart({ name: 'Site-wide spring' });
      expect((await make(CreatePromotion).execute(admin(), open)).ok).toBe(true);
    });

    it('does not overwrite a promotion that changed since the form was opened', async () => {
      const saved = await make(CreatePromotion).execute(admin(), platformCart());
      if (!saved.ok) throw new Error('not saved');
      const edit = (expectedUpdatedAt: string) =>
        make(EditPromotion).execute(admin(), {
          ...platformCart({ name: 'Renamed' }),
          promotionId: saved.value.id,
          expectedUpdatedAt,
        });
      const opened = saved.value.updatedAt.toString();
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      expect((await edit(opened)).ok).toBe(true);
      expect(await edit(opened)).toEqual({
        ok: false,
        error: { code: 'promotions.invalid-state' },
      });
      expect(await edit('yesterday')).toMatchObject({
        error: { fields: [{ path: 'expectedUpdatedAt', code: 'value' }] },
      });
    });

    it('does not lower the budget below what is spent', async () => {
      const saved = await make(CreatePromotion).execute(admin(), platformCart());
      if (!saved.ok) throw new Error('not saved');
      promotions.usage.set(saved.value.id, {
        usesCount: 3,
        spentMinor: 5000n,
        sellerShareMinor: 0n,
        platformShareMinor: 5000n,
      });
      const edit = (budgetMinor: string) =>
        make(EditPromotion).execute(admin(), {
          ...platformCart({ budgetMinor }),
          promotionId: saved.value.id,
        });
      expect(await edit('4999')).toMatchObject({
        error: { fields: [{ path: 'budgetMinor', code: 'below-spent' }] },
      });
      expect((await edit('5000')).ok).toBe(true);
    });
  });

  describe('first-order and free-shipping settings', () => {
    beforeEach(switchOn);

    it('reads the Market defaults, then the edited setting, audited', async () => {
      const first = await make(ViewFirstOrderSettings).execute(admin(), {});
      expect(first.ok && first.value.source).toBe(rules.firstOrder ? 'config' : 'none');

      const saved = await make(SetFirstOrderSettings).execute(admin(), {
        enabled: true,
        kind: 'PERCENT',
        percentBps: 500,
        capMinor: '2000',
        minSpendMinor: '3000',
        monthlyBudgetMinor: '50000',
      });
      expect(saved.ok).toBe(true);
      const again = await make(ViewFirstOrderSettings).execute(admin(), {});
      expect(again.ok && again.value.source).toBe('stored');
      expect(audit.entries.at(-1)?.action).toBe('promotions.first-order-settings.changed');
      expect(
        await make(SetFirstOrderSettings).execute(admin(), {
          enabled: true,
          kind: 'PERCENT',
          minSpendMinor: '0',
          monthlyBudgetMinor: '1',
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  describe('the free-delivery threshold a page may show', () => {
    const view = (zoneCode: unknown, sellerIds?: unknown) =>
      make(ViewFreeShippingThreshold).execute(anonymous, {
        zoneCode: zoneCode as string,
        ...(sellerIds === undefined ? {} : { sellerIds: sellerIds as never }),
      });
    const wholeCart = (amount: bigint) => ({
      ok: true,
      value: { mode: 'whole-cart', threshold: { amount, currency } },
    });

    it('is null with promotions off, and refuses a malformed zone', async () => {
      expect(await view('metro')).toEqual({ ok: true, value: null });
      await switchOn();
      expect(await view('')).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(await view(5)).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('gives the Market default, the zone number, and nothing before the tax ruling', async () => {
      await switchOn();
      const marketDefault = policy.settings(market)!.freeShippingThresholdMinor;
      // Off until an admin turns it on.
      expect(await view('metro')).toEqual({ ok: true, value: null });
      freeShipping.row = freeDeliveryOn({ defaultThresholdMinor: marketDefault });
      const answer = await view('metro');
      if (!taxAnswered) {
        expect(answer).toEqual({ ok: true, value: null });
        return;
      }
      expect(answer).toEqual(
        marketDefault > 0n ? wholeCart(marketDefault) : { ok: true, value: null },
      );
      thresholds.rows.set('metro', {
        zoneCode: 'metro',
        thresholdMinor: 9900n,
      } as never);
      expect(await view('metro')).toEqual(wholeCart(9900n));
      // A zone number of zero is free delivery for every order in the quote; there is no amount to
      // work towards, so the page gets no progress card.
      thresholds.rows.set('metro', { zoneCode: 'metro', thresholdMinor: 0n } as never);
      expect(await view('metro')).toEqual({ ok: true, value: null });
    });

    it("gives each asked seller's own number, or the default, in the per-seller mode", async () => {
      await switchOn();
      freeShipping.row = freeDeliveryOn({ mode: 'PER_SELLER', sellerDefaultMinor: 4000n });
      freeShipping.sellers.set(SELLER, {
        id: 'x' as never,
        sellerId: SELLER,
        thresholdMinor: 2500n,
      });
      const answer = await view('metro', [SELLER, SELLER_2]);
      if (!taxAnswered) {
        expect(answer).toEqual({ ok: true, value: null });
        return;
      }
      expect(answer).toEqual({
        ok: true,
        value: {
          mode: 'per-seller',
          sellers: new Map([
            [SELLER, { amount: 2500n, currency }],
            [SELLER_2, { amount: 4000n, currency }],
          ]),
        },
      });
    });

    it('refuses a malformed or too long seller list', async () => {
      await switchOn();
      for (const bad of ['x', ['not-an-id'], [5], Array.from({ length: 101 }, () => SELLER)]) {
        expect(await view('metro', bad)).toMatchObject({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'sellerIds' }] },
        });
      }
    });
  });

  describe('the was-price check', () => {
    const [PRODUCT, OTHER_PRODUCT] = [unit(71).offerId, unit(72).offerId];
    const sold = () => ({ ...unit(1), sellerId: SELLER, productId: PRODUCT });
    it('is fail-closed while no price history exists', async () => {
      await switchOn();
      deps = { ...deps, priceHistory: { daysSoldAtPrice: () => Promise.resolve([null]) } };
      const result = await make(CheckWasPrice).execute(anonymous, {
        asks: [{ ...sold(), price: { amountMinor: 10000n, currency } }],
      });
      expect(result).toEqual({ ok: true, value: [false] });
    });

    it('answers yes only on enough days at that price', async () => {
      await switchOn();
      const ask = () =>
        make(CheckWasPrice).execute(anonymous, {
          asks: [{ ...sold(), price: { amountMinor: 10000n, currency } }],
        });
      history.days = WAS_PRICE.minDaysAtPrice - 1;
      expect(await ask()).toEqual({ ok: true, value: [false] });
      history.days = WAS_PRICE.minDaysAtPrice;
      expect(await ask()).toEqual({ ok: true, value: [true] });
    });

    it('follows the rule in force, and says no without one', async () => {
      await switchOn();
      const ask = () =>
        make(CheckWasPrice).execute(anonymous, {
          asks: [{ ...sold(), price: { amountMinor: 10000n, currency } }],
        });
      history.days = 40;
      wasPriceRules.rule = { windowDays: 365, minDaysAtPrice: 41 };
      expect(await ask()).toEqual({ ok: true, value: [false] });
      wasPriceRules.rule = { windowDays: 365, minDaysAtPrice: 40 };
      expect(await ask()).toEqual({ ok: true, value: [true] });
      wasPriceRules.rule = null;
      expect(await ask()).toEqual({ ok: true, value: [false] });
    });

    it('answers a whole list in order, with one read of the history and one of each seller', async () => {
      await switchOn();
      const reads: Id<'Seller'>[] = [];
      const inner = promotions.listSaleRuns.bind(promotions);
      promotions.listSaleRuns = (market, scope, limit) => {
        reads.push(scope.sellerId);
        return inner(market, scope, limit);
      };
      const { minDaysAtPrice } = WAS_PRICE;
      const days = [minDaysAtPrice, minDaysAtPrice - 1, null, minDaysAtPrice, minDaysAtPrice];
      const asked: number[] = [];
      deps = {
        ...deps,
        priceHistory: {
          daysSoldAtPrice: (_context, asks) => {
            asked.push(asks.length);
            return Promise.resolve(
              days.map((n) => (n === null ? null : { days: n, during: history.during })),
            );
          },
        },
      };
      const price = { amountMinor: 10000n, currency };
      const result = await make(CheckWasPrice).execute(anonymous, {
        asks: days.map((_, n) => ({
          ...sold(),
          ...(n === 4 ? { sellerId: SELLER_2 } : {}),
          price,
        })),
      });
      expect(result).toEqual({ ok: true, value: [true, false, false, true, true] });
      expect(asked).toEqual([5]);
      expect(reads).toEqual([SELLER, SELLER_2].sort());
    });

    it('refuses a list that is too long, and reads nothing for an empty one', async () => {
      await switchOn();
      const price = { amountMinor: 10000n, currency };
      const long = Array.from({ length: 201 }, () => ({ ...sold(), price }));
      expect(await make(CheckWasPrice).execute(anonymous, { asks: long })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'asks', code: 'size' }] },
      });
      expect(await make(CheckWasPrice).execute(anonymous, { asks: [] })).toEqual({
        ok: true,
        value: [],
      });
      expect(history.asked).toEqual([]);
    });

    describe('and the days a sale ran', () => {
      const ask = async () => {
        const answer = await make(CheckWasPrice).execute(anonymous, {
          asks: [{ ...sold(), price: { amountMinor: 10000n, currency } }],
        });
        return answer.ok && answer.value[0] === true;
      };
      const sale = async (over: Record<string, unknown> = {}) => {
        const created = await make(CreateOwnPromotion).execute(seller(), {
          type: 'SELLER_SALE',
          name: 'Always on',
          funding: 'SELLER',
          startsAt: clock.now().toString(),
          reward: { kind: 'PERCENT', bps: 1000 },
          productIds: [PRODUCT],
          ...over,
        });
        if (!created.ok || created.value.status !== 'ACTIVE') throw new Error('create failed');
        return created.value.id;
      };
      const pass = (days: number) => clock.advance(Temporal.Duration.from({ hours: days * 24 }));
      beforeEach(async () => {
        await switchOn();
        // Pricing knows nothing of the sale: to it the unit sold at its price all the time.
        history.days = WAS_PRICE.windowDays;
      });

      it('is no after a whole window on sale, and yes for a fresh sale', async () => {
        await sale();
        pass(1);
        expect(await ask()).toBe(true);
        pass(WAS_PRICE.windowDays);
        expect(await ask()).toBe(false);
      });

      it('needs the minimum of days without a sale', async () => {
        await sale();
        pass(WAS_PRICE.windowDays - WAS_PRICE.minDaysAtPrice);
        expect(await ask()).toBe(true);
        pass(1);
        expect(await ask()).toBe(false);
      });

      /** Days that hold for the rule of either Market: past its window, and enough at the price. */
      const [PAST_WINDOW, ENOUGH] = [91, 28];
      it('asks from the start of the window, and takes off no sale that ended before it', async () => {
        const id = await sale();
        pass(PAST_WINDOW);
        await make(PauseOwnPromotion).execute(seller(), { promotionId: id });
        // The window starts after the sale ended; the unit could be bought long before both.
        pass(PAST_WINDOW);
        history.days = ENOUGH;
        expect(await ask()).toBe(true);
        const { windowDays, from } = history.windows.at(-1)!;
        expect(from).toEqual(clock.now().subtract({ hours: windowDays * 24 }));
      });

      it('still counts a sale that was paused and replaced a moment ago', async () => {
        const id = await sale();
        pass(WAS_PRICE.windowDays);
        await make(PauseOwnPromotion).execute(seller(), { promotionId: id });
        await sale();
        expect(await ask()).toBe(false);
      });

      it('takes off no day of a sale that ended before buyers could see the product', async () => {
        const id = await sale();
        pass(PAST_WINDOW);
        await make(PauseOwnPromotion).execute(seller(), { promotionId: id });
        // Published a day later, and at the price ever since.
        pass(1);
        const published = clock.now();
        history.during = [{ from: published, to: null }];
        history.days = ENOUGH;
        pass(ENOUGH);
        expect(await ask()).toBe(true);
        // On sale before the sale ended: its last days count against the price.
        history.during = [{ from: published.subtract({ hours: 12 * 24 }), to: null }];
        expect(await ask()).toBe(false);
      });

      it('is not touched by a sale of another product', async () => {
        await sale({ productIds: [OTHER_PRODUCT] });
        pass(WAS_PRICE.windowDays);
        expect(await ask()).toBe(true);
      });

      it('is no when the sales cannot be read, or are too many to read', async () => {
        const { promotions } = deps;
        promotions.listSaleRuns = () => Promise.reject(new Error('down'));
        expect(await ask()).toBe(false);
        const run = { productIds: [OTHER_PRODUCT] } as unknown as PromotionRecord;
        promotions.listSaleRuns = () => Promise.resolve(Array(MAX_SALE_RUNS + 1).fill(run));
        expect(await ask()).toBe(false);
      });
    });
  });
  describe('the public facts of an offer', () => {
    beforeEach(switchOn);

    const describeOffer = (ref: unknown) => make(DescribeOffer).execute(anonymous, ref);
    const create = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreatePromotion).execute(admin(), platformCart(extra));
      if (!created.ok) throw new Error('create failed');
      return created.value.id;
    };

    it('says what a platform promotion is, and whether a customer can use it now', async () => {
      const id = await create({
        endsAt: T0.add(DAY).toString(),
        minSpendMinor: '3500',
        capMinor: '2000',
      });
      const answer = await describeOffer({ kind: 'promotion', id });
      expect(answer.ok).toBe(true);
      if (!answer.ok || answer.value === null) throw new Error('no offer');
      expect(answer.value).toMatchObject({
        ref: { kind: 'promotion', id },
        reward: { kind: 'percent', bps: 500 },
        audience: 'everyone',
        minSpend: { amount: 3500n, currency },
        cap: { amount: 2000n, currency },
        oncePerCustomer: false,
        limitedAreas: false,
        limitedItems: false,
        live: taxAnswered,
      });
      expect(answer.value.endsAt?.toString()).toBe(T0.add(DAY).toString());
      // Never a budget, a code or a funding split.
      expect(Object.keys(answer.value)).not.toContain('budgetMinor');
      expect(Object.keys(answer.value)).not.toContain('funding');
    });

    it('is not live once its end has passed, and says nothing of a seller sale or an unknown id', async () => {
      const id = await create({ endsAt: T0.add(DAY).toString() });
      clock.set(T0.add({ hours: 48 }));
      const ended = await describeOffer({ kind: 'promotion', id });
      expect(ended.ok && ended.value?.live).toBe(false);
      const own = await make(CreateOwnPromotion).execute(seller(), sale());
      if (!own.ok) throw new Error('own failed');
      expect(await describeOffer({ kind: 'promotion', id: own.value.id })).toEqual({
        ok: true,
        value: null,
      });
      expect(await describeOffer({ kind: 'promotion', id: unit(9).offerId })).toEqual({
        ok: true,
        value: null,
      });
    });

    it('says when an offer is for chosen sellers only, and does not advertise a code', async () => {
      const aimed = await create({ sellerIds: [SELLER] });
      const answer = await describeOffer({ kind: 'promotion', id: aimed });
      expect(answer.ok && answer.value?.limitedItems).toBe(true);
      // A buyer cannot use a code the popup does not give, so a code is never advertised.
      const code = await create({ type: 'CART_CODE', code: 'SPRING10' });
      expect(await describeOffer({ kind: 'promotion', id: code })).toEqual({
        ok: true,
        value: null,
      });
    });

    it('describes the first-order discount only while it is switched on', async () => {
      await make(SetFirstOrderSettings).execute(admin(), {
        enabled: false,
        kind: 'FIXED',
        amountMinor: '1000',
        minSpendMinor: '3500',
        monthlyBudgetMinor: '50000',
      });
      expect(await describeOffer({ kind: 'first-order' })).toEqual({ ok: true, value: null });
      const saved = await make(SetFirstOrderSettings).execute(admin(), {
        enabled: true,
        kind: 'FIXED',
        amountMinor: '1000',
        minSpendMinor: '3500',
        monthlyBudgetMinor: '50000',
      });
      expect(saved.ok).toBe(true);
      const answer = await describeOffer({ kind: 'first-order' });
      expect(answer.ok && answer.value).toMatchObject({
        ref: { kind: 'first-order' },
        reward: { kind: 'fixed', amount: { amount: 1000n, currency } },
        minSpend: { amount: 3500n, currency },
        audience: 'first-order',
        oncePerCustomer: true,
        live: taxAnswered,
      });
    });

    it('is not live once the budget of the month cannot pay a whole discount', async () => {
      const save = (extra: object) =>
        make(SetFirstOrderSettings).execute(admin(), {
          enabled: true,
          minSpendMinor: '3500',
          monthlyBudgetMinor: '50000',
          ...extra,
        });
      const liveWith = async (spent: bigint) => {
        const spy = jest.spyOn(deps.redemptions, 'firstOrderSpent').mockResolvedValue(spent);
        const answer = await describeOffer({ kind: 'first-order' });
        spy.mockRestore();
        return answer.ok && answer.value?.live;
      };
      await save({ kind: 'FIXED', amountMinor: '1000' });
      expect(await liveWith(49_000n)).toBe(taxAnswered);
      expect(await liveWith(49_001n)).toBe(false);
      await save({ kind: 'PERCENT', percentBps: 500, capMinor: '2000' });
      expect(await liveWith(48_000n)).toBe(taxAnswered);
      expect(await liveWith(48_001n)).toBe(false);
    });

    it('refuses a malformed reference, and answers disabled with the switch off', async () => {
      expect(await describeOffer({ kind: 'promotion', id: 'x' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await describeOffer({ kind: 'nothing' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await describeOffer({ kind: 'first-order' })).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
    });
  });

  describe('the offers buyer-site slides follow (slider PR 1.5)', () => {
    beforeEach(switchOn);

    const siteOffers = (refs: unknown) => make(DescribeSiteOffers).execute(anonymous, { refs });
    const create = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreatePromotion).execute(admin(), platformCart(extra));
      if (!created.ok) throw new Error('create failed');
      return created.value.id;
    };
    const standingOf = async (ref: { kind: string; id?: string }) => {
      const answer = await siteOffers([ref]);
      if (!answer.ok) throw new Error(`refused: ${answer.error.code}`);
      return answer.value.get(ref.kind === 'first-order' ? 'first-order' : ref.id!) ?? null;
    };
    // A Market whose GST ruling is open keeps platform promotions in test mode: a slide may not
    // follow a test one (Mohammad, PR 1.5 must 4), so those Markets are checked with the first-order
    // discount, which is held for the ruling instead.
    const ruled = taxAnswered;

    it('stands a platform promotion with its name and facts, never a code or a budget', async () => {
      const id = await create({ endsAt: T0.add(DAY).toString(), capMinor: '2000' });
      const standing = await standingOf({ kind: 'promotion', id });
      if (!ruled) {
        expect(standing).toBeNull();
        return;
      }
      expect(standing).toMatchObject({
        ref: { kind: 'promotion', id },
        name: 'Platform cart',
        offer: { reward: { kind: 'percent', bps: 500 }, cap: { amount: 2000n, currency } },
        standing: 'open',
        heldBy: null,
      });
      expect(
        JSON.stringify(standing, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
      ).not.toMatch(/budget|funding|code/iu);
    });

    it('says a paused one is held; the window is compared by the caller', async () => {
      const paused = await create();
      await make(PausePromotion).execute(admin(), { promotionId: paused });
      const ending = await create({ endsAt: T0.add(DAY).toString() });
      clock.set(T0.add({ hours: 48 }));
      if (!ruled) {
        expect(await standingOf({ kind: 'promotion', id: paused })).toBeNull();
        return;
      }
      expect(await standingOf({ kind: 'promotion', id: paused })).toMatchObject({
        standing: 'held',
        heldBy: 'paused',
      });
      expect((await standingOf({ kind: 'promotion', id: ending }))?.offer?.endsAt?.toString()).toBe(
        T0.add(DAY).toString(),
      );
    });

    it('holds the first-order discount for the GST ruling while it is not confirmed', async () => {
      await make(SetFirstOrderSettings).execute(admin(), {
        enabled: true,
        kind: 'FIXED',
        amountMinor: '1000',
        minSpendMinor: '3500',
        monthlyBudgetMinor: '50000',
      });
      expect(await standingOf({ kind: 'first-order' })).toMatchObject({
        name: 'First order discount',
        offer: { audience: 'first-order', minSpend: { amount: 3500n, currency } },
        ...(ruled
          ? { standing: 'open', heldBy: null }
          : { standing: 'held', heldBy: 'tax-ruling' }),
      });
    });

    it('holds the first-order discount once the budget of the month is used up, after the ruling', async () => {
      await make(SetFirstOrderSettings).execute(admin(), {
        enabled: true,
        kind: 'FIXED',
        amountMinor: '1000',
        minSpendMinor: '3500',
        monthlyBudgetMinor: '50000',
      });
      jest.spyOn(deps.redemptions, 'firstOrderSpent').mockResolvedValue(49_500n);
      expect(await standingOf({ kind: 'first-order' })).toMatchObject({
        standing: 'held',
        heldBy: ruled ? 'budget-used-up' : 'tax-ruling',
      });
    });

    it('says that a budget of less than one discount pays none in any month', async () => {
      await make(SetFirstOrderSettings).execute(admin(), {
        enabled: true,
        kind: 'FIXED',
        amountMinor: '1000',
        minSpendMinor: '3500',
        monthlyBudgetMinor: '999',
      });
      expect(await standingOf({ kind: 'first-order' })).toMatchObject({
        standing: 'held',
        heldBy: ruled ? 'budget-too-small' : 'tax-ruling',
      });
    });

    it('leaves out what a slide may not follow: a code, a seller sale, an unknown id', async () => {
      const code = await create({ type: 'CART_CODE', code: 'SPRING10' });
      const own = await make(CreateOwnPromotion).execute(seller(), sale());
      if (!own.ok) throw new Error('own failed');
      for (const id of [code, own.value.id, unit(9).offerId]) {
        expect(await standingOf({ kind: 'promotion', id })).toBeNull();
      }
    });

    it('holds the first-order discount while it is off, and every offer while promotions are off', async () => {
      const id = await create();
      await make(SetFirstOrderSettings).execute(admin(), {
        enabled: false,
        kind: 'FIXED',
        amountMinor: '1000',
        minSpendMinor: '3500',
        monthlyBudgetMinor: '50000',
      });
      expect(await standingOf({ kind: 'first-order' })).toMatchObject({
        standing: 'held',
        heldBy: 'first-order-off',
      });
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await standingOf({ kind: 'first-order' })).toMatchObject({ heldBy: 'promotions-off' });
      expect(await standingOf({ kind: 'promotion', id })).toEqual(
        ruled ? expect.objectContaining({ standing: 'held', heldBy: 'promotions-off' }) : null,
      );
    });

    it('refuses a malformed or too long list', async () => {
      expect(await siteOffers([{ kind: 'promotion', id: 'x' }])).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await siteOffers('x')).toMatchObject({ ok: false });
      expect(
        await siteOffers(Array.from({ length: 51 }, () => ({ kind: 'first-order' }))),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  describe('the platform promotions a popup may advertise (popup upgrade 2.2)', () => {
    beforeEach(switchOn);

    const list = (text: unknown = null) => make(ListAdvertisableOffers).execute(admin(), { text });
    const create = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreatePromotion).execute(admin(), platformCart(extra));
      if (!created.ok) throw new Error(`create failed: ${created.error.code}`);
      return created.value.id;
    };
    const ruled = taxAnswered;

    it('lists them with why one is not shown, never a code, an ended one or a seller sale', async () => {
      const open = await create({ name: 'Spring cart' });
      const paused = await create({ name: 'Winter cart' });
      await make(PausePromotion).execute(admin(), { promotionId: paused });
      const ending = await create({ endsAt: T0.add(DAY).toString() });
      await create({ type: 'CART_CODE', code: 'SPRING10' });
      await make(CreateOwnPromotion).execute(seller(), sale());
      clock.set(T0.add({ hours: 48 }));
      const answer = await list();
      if (!answer.ok) throw new Error(answer.error.code);
      const found = new Map(
        answer.value.offers.map((offer) => [
          offer.ref.kind === 'promotion' ? offer.ref.id : '',
          offer.heldBy,
        ]),
      );
      expect(answer.value.more).toBe(false);
      expect(found.has(ending)).toBe(false);
      // While the tax ruling is open a platform promotion is a test one, and the panel says so.
      expect([...found].sort()).toEqual(
        [
          [open, ruled ? null : 'test-mode'],
          [paused, 'paused'],
        ].sort(),
      );
      const searched = await list('spring');
      expect(searched.ok && searched.value.offers.map((offer) => offer.name)).toEqual([
        'Spring cart',
      ]);
      expect(await list(7)).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('answers a test promotion as held only when asked, and disabled with the switch off', async () => {
      const id = await create();
      const refs = [{ kind: 'promotion', id }];
      const plain = await make(DescribeSiteOffers).execute(anonymous, { refs });
      expect(plain.ok && plain.value.has(id)).toBe(ruled);
      const withTest = await make(DescribeSiteOffers).execute(anonymous, {
        refs,
        includeTest: true,
      });
      expect(withTest.ok && withTest.value.get(id)?.heldBy).toBe(ruled ? null : 'test-mode');
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await list()).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
    });
  });

  describe('the live automatic offers (buyer assistant stage 4)', () => {
    beforeEach(switchOn);

    const list = (sellerId?: unknown) =>
      make(ListPublicOffers).execute(anonymous, sellerId === undefined ? {} : { sellerId });
    const create = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreatePromotion).execute(admin(), platformCart(extra));
      if (!created.ok) throw new Error('create failed');
      return created.value.id;
    };

    it('lists the live platform discounts with no code, never a code, a seller sale or an ended one', async () => {
      const open = await create({ endsAt: T0.add(DAY).toString() });
      await create({ type: 'CART_CODE', code: 'SPRING10' });
      await create({ startsAt: T0.add(DAY).toString() });
      const own = await make(CreateOwnPromotion).execute(seller(), sale());
      expect(own.ok).toBe(true);
      const answer = await list();
      expect(answer.ok).toBe(true);
      if (!answer.ok) return;
      // The platform's money is advertised only once the Market's tax ruling allows it.
      expect(answer.value.map((offer) => offer.ref)).toEqual(
        taxAnswered ? [{ kind: 'promotion', id: open }] : [],
      );
      expect(answer.value.every((offer) => offer.live)).toBe(true);
      clock.set(T0.add({ hours: 48 }));
      const later = await list();
      expect(later.ok && later.value.map((offer) => offer.ref)).not.toContainEqual({
        kind: 'promotion',
        id: open,
      });
    });

    it('lists for one store only the offers that can apply to its products', async () => {
      const everyone = await create();
      const aimed = await create({ sellerIds: [SELLER] });
      const other = await create({ sellerIds: [SELLER_2] });
      const answer = await list(SELLER);
      expect(answer.ok).toBe(true);
      if (!answer.ok) return;
      const ids = answer.value.flatMap((offer) =>
        offer.ref.kind === 'promotion' ? [offer.ref.id] : [],
      );
      expect(ids).not.toContain(other);
      if (taxAnswered) expect(ids.sort()).toEqual([everyone, aimed].sort());
    });

    it('refuses a malformed store id, and answers disabled with the switch off', async () => {
      expect(await list('x')).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await list()).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
    });
  });

  describe('the stores with an offer of their own (storefront sellers page, phase 3)', () => {
    beforeEach(switchOn);

    const list = async () => {
      const answer = await make(ListStoreOffers).execute(anonymous, {});
      if (!answer.ok) throw new Error(answer.error.code);
      return answer.value;
    };
    const own = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreateOwnPromotion).execute(seller(), sale(extra));
      if (!created.ok) throw new Error('create failed');
      return created.value.id;
    };
    const platform = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreatePromotion).execute(admin(), platformCart(extra));
      if (!created.ok) throw new Error('create failed');
      return created.value.id;
    };

    it("answers the store and products of a seller's live automatic sale, and nothing else of it", async () => {
      await own();
      expect(await list()).toEqual([
        { sellerId: SELLER, productIds: [product(1)], needsEveryProduct: false, terms: null },
      ]);
    });

    it("tells a seller's own offer in words, unless the price of the product already does", async () => {
      const noLimits = {
        cap: null,
        minSpend: null,
        buyQty: null,
        getQty: null,
        groupQty: null,
        setItems: [],
        maxShareBps: null,
        limitedUnits: false,
        usesPerCustomer: null,
        timesPerOrder: null,
        combinable: true,
        endsAt: null,
      };
      const told = async (extra: Record<string, unknown>) => {
        const id = await own({ endsAt: null, ...extra });
        const [offer] = await list();
        promotions.records.delete(id);
        return offer?.terms;
      };
      const percent = { kind: 'percent', bps: 1000 };
      expect(await told({ maxUsesPerCustomer: 1, capMinor: '900' })).toEqual({
        ...noLimits,
        kind: 'sale',
        reward: percent,
        cap: { amount: 900n, currency },
        usesPerCustomer: 1,
      });
      expect(await told({ combinable: false })).toMatchObject({ kind: 'sale', combinable: false });
      expect(await told({ type: 'CART_DISCOUNT', productIds: [], minSpendMinor: '5000' })).toEqual({
        ...noLimits,
        kind: 'cart',
        reward: percent,
        minSpend: { amount: 5000n, currency },
      });
      expect(await told({ type: 'BUY_X_GET_Y', buyQty: 2, getQty: 1 })).toEqual({
        ...noLimits,
        kind: 'buy-get',
        reward: percent,
        buyQty: 2,
        getQty: 1,
      });
      // The cart holds a different, cheaper item to the seller's share: the buyer is told.
      expect(
        await told({
          type: 'BUY_X_GET_Y',
          buyQty: 2,
          getQty: 1,
          reward: { kind: 'PERCENT', bps: 10_000 },
        }),
      ).toMatchObject({
        maxShareBps: Math.min(rules.sellerMaxDiscountBps, rules.priorApprovalDiscountBps),
      });
      expect(
        await told({
          type: 'MULTI_BUY',
          groupQty: 3,
          groupPriceMinor: '1000',
          reward: undefined,
          maxRepeatsPerOrder: 2,
        }),
      ).toEqual({
        ...noLimits,
        kind: 'multi-buy',
        reward: { kind: 'fixed', amount: { amount: 1000n, currency } },
        // A fixed amount never takes more than the seller's largest share of the price.
        maxShareBps: Math.min(rules.sellerMaxDiscountBps, rules.priorApprovalDiscountBps),
        groupQty: 3,
        timesPerOrder: 2,
      });
      // One that runs in some hours is told until they close.
      const local = T0.toZonedDateTimeISO(config.timezone);
      const at = (hours: number) =>
        local.add({ hours }).toPlainTime().toString({ smallestUnit: 'minute' });
      expect(
        await told({
          type: 'BUY_X_GET_Y',
          buyQty: 2,
          getQty: 1,
          hours: { weekdays: [1, 2, 3, 4, 5, 6, 7], from: at(-1), until: at(2) },
        }),
      ).toMatchObject({ endsAt: T0.add({ hours: 2 }) });
      // The platform's money or the platform's own offer is never told as the store's.
      await platform({ sellerIds: [SELLER_2] });
      expect((await list()).every((offer) => offer.terms === null)).toBe(true);
    });

    it('answers where the sales that are a price may apply, and nothing of the others', async () => {
      const scopes = async () => {
        const answer = await make(ListSaleScopes).execute(anonymous, {});
        if (!answer.ok) throw new Error(answer.error.code);
        return answer.value;
      };
      const goods = { sellerIds: [SELLER], categoryIds: [], brandIds: [], goodsKnown: true };
      await own({ maxUsesPerCustomer: 1 });
      await own({ combinable: false });
      await own({ type: 'CART_CODE', code: 'SPRING10', productIds: [] });
      await own({ startsAt: T0.add(DAY).toString() });
      expect(await scopes()).toEqual([]);
      const used = await own({ maxTotalUses: 2 });
      expect(await scopes()).toEqual([{ ...goods, productIds: [product(1)] }]);
      // One that is used up asks search to look at goods that cost no less.
      promotions.usage.set(used, { ...promotions.usage.get(used)!, usesCount: 2 });
      expect(await scopes()).toEqual([]);
      await own();
      await own({ productIds: [], categoryIds: [id<'Category'>(0xca01)] });
      expect(await scopes()).toContainEqual({
        ...goods,
        productIds: [],
        categoryIds: [id<'Category'>(0xca01)],
      });
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await make(ListSaleScopes).execute(anonymous, {})).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
    });

    it('never tells a near-expiry sale in words without its date, and drops it with its switch (PR 2.4)', async () => {
      const switchedOff = deps.policy;
      const made = await own({ maxUsesPerCustomer: 1 });
      const near = (extra: Partial<PromotionRecord>) =>
        promotions.records.set(made, {
          ...promotions.records.get(made)!,
          type: 'FLASH_SALE',
          flashUnitLimit: 3,
          flashTimeZone: 'UTC',
          packDate: { kind: 'USE_BY', date: '2026-12-31' },
          ...extra,
        });
      const scopes = async () => {
        const answer = await make(ListSaleScopes).execute(anonymous, {});
        return answer.ok ? answer.value.length : answer.error.code;
      };
      near({});
      flashSales.sold = new Map([[made, 0]]);
      expect([await list(), await scopes()]).toEqual([[], 0]);
      deps = { ...deps, policy: withShopOffers(deps.policy) };
      expect(await list()).toMatchObject([{ sellerId: SELLER, terms: null }]);
      near({ packDate: null });
      expect(await list()).toMatchObject([{ terms: { kind: 'sale', limitedUnits: true } }]);
      near({ maxUsesPerCustomer: null });
      expect(await scopes()).toBe(1);
      deps = { ...deps, policy: switchedOff };
      expect(await scopes()).toBe(0);
    });

    it('leaves out a code, a sale that has not started or has ended, and one that is used up', async () => {
      await own({ type: 'CART_CODE', code: 'SPRING10', productIds: [] });
      await own({ startsAt: T0.add(DAY).toString() });
      expect(await list()).toEqual([]);

      const limited = await own({ endsAt: T0.add(DAY).toString(), maxTotalUses: 2 });
      expect(await list()).toHaveLength(1);
      const usage = promotions.usage.get(limited)!;
      promotions.usage.set(limited, { ...usage, usesCount: 2 });
      expect(await list()).toEqual([]);
      promotions.usage.set(limited, usage);
      clock.set(T0.add({ hours: 25 }));
      expect((await list()).filter((offer) => offer.productIds.length > 0)).toHaveLength(1);
    });

    it('counts a platform discount only when it is aimed at chosen stores, and only where it is paid', async () => {
      await platform(); // every store: says nothing about one
      await platform({ sellerIds: [SELLER_2] });
      // A zone limit is not for every buyer (no such cart discount can be made; the read is defensive).
      const zoned = await platform({ sellerIds: [SELLER] });
      promotions.records.set(zoned, { ...promotions.records.get(zoned)!, zones: ['metro'] });
      const paid = taxAnswered;
      expect(await list()).toEqual(
        paid ? [{ sellerId: SELLER_2, productIds: [], needsEveryProduct: false, terms: null }] : [],
      );
    });

    it('counts a campaign for the stores that opted in', async () => {
      const id = await platform({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 5000,
      });
      expect(await list()).toEqual([]);
      const opted = await make(SetCoFundingOptIn).execute(seller(), joinOf(id));
      expect(opted.ok).toBe(true);
      expect((await list()).map((offer) => offer.sellerId)).toEqual(taxAnswered ? [SELLER] : []);
    });

    it('answers disabled with the switch off', async () => {
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await make(ListStoreOffers).execute(anonymous, {})).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
    });
  });

  describe('the sale price of one unit (marketing plan PR 2.5)', () => {
    beforeEach(switchOn);

    const priced = (n: number, amount = 1000n, sellerId = SELLER) => ({
      ...unit(n),
      sellerId,
      productId: product(n),
      price: money(amount, currency),
    });
    const ask = async (units = [priced(1), priced(2)]) => {
      const answer = await make(ListSalePrices).execute(anonymous, { units });
      if (!answer.ok) throw new Error(answer.error.code);
      return answer.value;
    };
    const priceOf = async (one = priced(1)) =>
      (await ask([one])).get(`${one.offerId}/${one.variantId}`)?.price.amount ?? null;
    const own = async (extra: Record<string, unknown> = {}) => {
      const created = await make(CreateOwnPromotion).execute(seller(), sale(extra));
      if (!created.ok) throw new Error(JSON.stringify(created.error));
      return created.value.id;
    };
    const change = (id: Id<'Promotion'>, extra: Partial<PromotionRecord>) =>
      promotions.records.set(id, { ...promotions.records.get(id)!, ...extra });

    it('answers the price and the end of a live sale for its units only, and nothing else of it', async () => {
      const ends = T0.add({ hours: 48 });
      await own({ endsAt: ends.toString() });
      const answer = await ask();
      expect([...answer.entries()]).toEqual([
        [
          `${unit(1).offerId}/${unit(1).variantId}`,
          { price: money(900n, currency), endsAt: ends, packDate: null },
        ],
      ]);
    });

    it('says the date on the pack of a near-expiry sale, and is gone with its switch (PR 2.4)', async () => {
      const id = await own({ endsAt: T0.add({ hours: 24 }).toString() });
      const packDate = { kind: 'BEST_BEFORE', date: '2026-12-31' } as const;
      change(id, { type: 'FLASH_SALE', flashUnitLimit: 3, flashTimeZone: 'UTC', packDate });
      flashSales.sold = new Map([[id, 0]]);
      expect((await ask()).size).toBe(0);
      deps = { ...deps, policy: withShopOffers(deps.policy) };
      expect([...(await ask()).values()]).toMatchObject([
        { price: money(900n, currency), packDate },
      ]);
    });

    describe('that runs only in some hours (PR 2.2)', () => {
      const local = T0.toZonedDateTimeISO(config.timezone);
      const at = (hours: number) =>
        local.add({ hours }).toPlainTime().toString({ smallestUnit: 'minute' });
      const today = local.dayOfWeek;

      it('is shown in them, until they close or the sale ends', async () => {
        const id = await own({
          hours: { weekdays: [1, 2, 3, 4, 5, 6, 7], from: at(-1), until: at(2) },
          endsAt: T0.add({ hours: 48 }).toString(),
        });
        const ends = async () => [...(await ask()).values()].map((found) => found.endsAt);
        expect(await ends()).toEqual([T0.add({ hours: 2 })]);
        change(id, { endsAt: null });
        expect(await ends()).toEqual([T0.add({ hours: 2 })]);
        change(id, { endsAt: T0.add({ hours: 1 }) });
        expect(await ends()).toEqual([T0.add({ hours: 1 })]);
      });

      it('is not shown outside them, on that day or on another', async () => {
        await own({ hours: { weekdays: [today], from: at(2), until: at(3) } });
        await own({ hours: { weekdays: [today === 7 ? 1 : today + 1] } });
        expect(await priceOf()).toBeNull();
      });
    });

    it('is the price the quote of a cart with one unit gives', async () => {
      await own({ reward: { kind: 'PERCENT', bps: 1234 } });
      await own({ reward: { kind: 'FIXED', amountMinor: '101' } });
      const lines = [
        {
          id: 'a',
          sellerId: SELLER,
          productId: product(1),
          unitPrice: money(999n, currency),
          quantity: 1,
        },
      ];
      const off = await make(ViewAutomaticDiscount).execute(anonymous, { lines });
      expect(off.ok && off.value?.amount).toBe(123n);
      expect(await priceOf(priced(1, 999n))).toBe(999n - 123n);
    });

    it("shows nothing for a sale that has not started, has ended, is used up or is another shop's", async () => {
      await own({ startsAt: T0.add(DAY).toString() });
      expect(await priceOf()).toBeNull();
      const id = await own({ endsAt: T0.add(DAY).toString(), maxTotalUses: 2 });
      expect(await priceOf()).toBe(900n);
      expect(await priceOf(priced(1, 1000n, SELLER_2))).toBeNull();
      const usage = promotions.usage.get(id)!;
      promotions.usage.set(id, { ...usage, usesCount: 2 });
      expect(await priceOf()).toBeNull();
    });

    describe('of a category, a brand or a collection (PR 2.1)', () => {
      const CATEGORY = unit(81).offerId as string as Id<'Category'>;
      const BRAND = unit(82).offerId as string as Id<'Brand'>;
      const COLLECTION = unit(83).offerId as string as Id<'StorefrontShowcase'>;
      const groups = () => deps.goodsGroups as FakeGoodsGroups;
      const listed = async () =>
        [...(await ask([priced(1), priced(2), priced(3)])).entries()].map(([key, found]) => [
          key,
          found.price.amount,
        ]);
      const keyOf = (n: number) => `${unit(n).offerId}/${unit(n).variantId}`;
      beforeEach(() => {
        groups().products.set(product(1), { categoryIds: [CATEGORY], brandIds: [] });
        groups().products.set(product(2), { categoryIds: [], brandIds: [BRAND] });
        groups().lists.set(COLLECTION, [product(3)]);
      });

      it.each([
        ['category', { categoryIds: [CATEGORY] }, 1],
        ['brand', { brandIds: [BRAND] }, 2],
      ])('is shown on the products of the %s only', async (_kind, target, n) => {
        await own({ productIds: [], ...target });
        expect(await listed()).toEqual([[keyOf(n), 900n]]);
      });

      it('is shown on the products of the collection only', async () => {
        const id = await own();
        change(id, { productIds: [], collectionIds: [COLLECTION] });
        expect(await listed()).toEqual([[keyOf(3), 900n]]);
      });

      it('tells a collection that cannot be read from one that is gone', async () => {
        const id = await own();
        change(id, { productIds: [], collectionIds: [COLLECTION] });
        const scopes = async () => {
          const answer = await make(ListSaleScopes).execute(anonymous, {});
          if (!answer.ok) throw new Error(answer.error.code);
          return answer.value.map(({ productIds, goodsKnown }) => ({ productIds, goodsKnown }));
        };
        expect(await scopes()).toEqual([{ productIds: [product(3)], goodsKnown: true }]);
        for (const fault of ['broken', 'throws'] as const) {
          groups()[fault] = true;
          expect(await scopes()).toEqual([{ productIds: [], goodsKnown: false }]);
          groups()[fault] = false;
        }
        groups().lists.clear();
        expect(await scopes()).toEqual([]);
      });

      it('is not shown when the products of the group cannot be read', async () => {
        await own({ productIds: [], categoryIds: [CATEGORY] });
        groups().broken = true;
        expect(await listed()).toEqual([]);
        groups().throws = true;
        expect(await listed()).toEqual([]);
      });

      it('asks nothing of the groups when no sale names one', async () => {
        await own();
        await ask();
        expect([groups().catalogReads, groups().collectionReads]).toEqual([0, 0]);
      });
    });

    it.each([
      ['a limit per customer', { maxUsesPerCustomer: 1 }],
      ['a cap', { capMinor: '500' }],
      ['a limit per order', { maxPerOrderMinor: '500' }],
      ['no use with other discounts', { combinable: false }],
    ])('leaves a sale with %s to the cart', async (_name, extra) => {
      await own(extra);
      expect(await priceOf()).toBeNull();
    });

    it('leaves offers for several units, sums and codes to the cart', async () => {
      await own({ type: 'BUY_X_GET_Y', buyQty: 1, getQty: 1 });
      await own({ type: 'CART_DISCOUNT', productIds: [] });
      await own({ type: 'CART_CODE', code: 'SPRING10', productIds: [] });
      expect(await priceOf()).toBeNull();
    });

    it('never promises a sale that a larger offer with a cap would take the place of', async () => {
      await own();
      const capped = await own({ reward: { kind: 'PERCENT', bps: 2000 }, capMinor: '150' });
      expect(await priceOf()).toBeNull();
      change(capped, { status: 'PAUSED' });
      expect(await priceOf()).toBe(900n);
    });

    it('keeps the sale price beside a larger offer that only some customers can use', async () => {
      await own();
      await own({ reward: { kind: 'PERCENT', bps: 2000 }, maxUsesPerCustomer: 1 });
      expect(await priceOf()).toBe(900n);
    });

    it('shows no price made by the last of a budget', async () => {
      const id = await own({ budgetMinor: '10000' });
      expect(await priceOf()).toBe(900n);
      const usage = promotions.usage.get(id)!;
      promotions.usage.set(id, { ...usage, spentMinor: 9950n });
      expect(await priceOf()).toBeNull();
    });

    it('shows a flash sale while units are left and known', async () => {
      const id = await own();
      change(id, { type: 'FLASH_SALE', flashUnitLimit: 3, flashTimeZone: 'UTC' });
      flashSales.sold = new Map([[id, 2]]);
      expect(await priceOf()).toBe(900n);
      flashSales.sold = new Map([[id, 3]]);
      expect(await priceOf()).toBeNull();
      flashSales.sold = null;
      expect(await priceOf()).toBeNull();
    });

    it('does not promise a campaign the commission of the order could make smaller', async () => {
      const created = await make(CreatePromotion).execute(
        admin(),
        platformCart({
          type: 'CO_FUNDED_CAMPAIGN',
          funding: 'CO_FUNDED',
          platformSplitBps: 5000,
          testMode: false,
          ...(taxAnswered ? {} : { testMode: true }),
        }),
      );
      if (!created.ok) throw new Error('create failed');
      const joined = await make(SetCoFundingOptIn).execute(seller(), {
        promotionId: created.value.id,
        optIn: true,
        expectedUpdatedAt: created.value.updatedAt.toString(),
      });
      expect(joined.ok).toBe(true);
      expect(await priceOf()).toBeNull();
      // One an admin set apart from the commission limit is shown, where the platform may pay.
      change(created.value.id, { specialCampaign: true });
      expect(await priceOf()).toBe(taxAnswered ? 950n : null);
    });

    it('ignores a unit in another currency, and refuses a list that is too long', async () => {
      await own();
      expect(await priceOf({ ...priced(1), price: money(1000n, 'EUR') })).toBeNull();
      const many = Array.from({ length: 201 }, () => priced(1));
      expect(await make(ListSalePrices).execute(anonymous, { units: many })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('answers disabled with the switch off; the cart then has no discount', async () => {
      await own();
      await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
      expect(await make(ListSalePrices).execute(anonymous, { units: [priced(1)] })).toEqual({
        ok: false,
        error: { code: 'promotions.disabled' },
      });
      const { price, ...line } = priced(1);
      expect(
        await make(ViewAutomaticDiscount).execute(anonymous, {
          lines: [{ ...line, id: 'a', unitPrice: price, quantity: 2 }],
        }),
      ).toEqual({ ok: true, value: null });
    });

    it('leaves an offer with a limit per customer out of the cart of a buyer nobody knows', async () => {
      await own({ maxUsesPerCustomer: 1, reward: { kind: 'PERCENT', bps: 2000 } });
      await own();
      const { price, ...line } = priced(1);
      const answer = await make(ViewAutomaticDiscount).execute(anonymous, {
        lines: [{ ...line, id: 'a', unitPrice: price, quantity: 3 }],
      });
      expect(answer).toEqual({ ok: true, value: money(300n, currency) });
    });
  });

  describe('after the security review', () => {
    beforeEach(switchOn);

    const campaign = (extra: Record<string, unknown> = {}) =>
      platformCart({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 5000,
        name: 'Big sale',
        ...extra,
      });
    const quoteRequest = (extra: Record<string, unknown> = {}) => ({
      lines: [
        {
          id: 'l1',
          sellerId: SELLER,
          productId: product(1),
          unitPrice: money(10000n, currency),
          quantity: 1,
        },
      ],
      shipping: [],
      code: null,
      isFirstOrder: false,
      testMode: false,
      orderCommission: money(5000n, currency),
      ...extra,
    });
    const liveOptIns = async (promotionId: Id<'Promotion'>) =>
      (await optIns.liveSellers(market, [promotionId])).get(promotionId) ?? [];

    describe('a co-funded campaign changed by an admin (M1)', () => {
      const optedIn = async () => {
        const created = await make(CreatePromotion).execute(admin(), campaign());
        if (!created.ok) throw new Error('create failed');
        for (const [who, account] of [
          [SELLER, SELLER_ACCOUNT],
          [SELLER_2, SELLER_2_ACCOUNT],
        ] as const) {
          const opted = await make(SetCoFundingOptIn).execute(
            seller(who, account),
            joinOf(created.value.id),
          );
          expect(opted.ok).toBe(true);
        }
        audit.entries.length = 0;
        return created.value.id;
      };
      const edit = (promotionId: Id<'Promotion'>, extra: Record<string, unknown>) =>
        make(EditPromotion).execute(admin(), { ...campaign(extra), promotionId });

      it('keeps the opt-ins when only the name or the schedule changes', async () => {
        const promotionId = await optedIn();
        expect((await edit(promotionId, { name: 'Renamed', combinable: false })).ok).toBe(true);
        expect(await liveOptIns(promotionId)).toHaveLength(2);
        expect(audit.entries.map((e) => e.action)).toEqual(['promotions.promotion.edited']);
      });

      it.each([
        ['reward', { reward: { kind: 'PERCENT', bps: 700 } }],
        ['platform split', { platformSplitBps: 6000 }],
        ['products', { productIds: [product(7)] }],
        ['sellers', { sellerIds: [SELLER, SELLER_2] }],
      ])(
        'withdraws every opt-in, audited, when the %s change; the sellers opt in again',
        async (_name, change) => {
          const promotionId = await optedIn();
          const edited = await edit(promotionId, change);
          expect(edited.ok).toBe(true);
          expect(await liveOptIns(promotionId)).toEqual([]);
          const withdrawals = audit.entries.filter(
            (e) => e.action === 'promotions.co-funding.changed',
          );
          expect(withdrawals).toHaveLength(2);
          expect(withdrawals.map((e) => (e.after as { sellerId: string }).sellerId).sort()).toEqual(
            [SELLER, SELLER_2].sort(),
          );
          for (const entry of withdrawals) {
            expect(entry.before).toEqual({ optedIn: true });
            expect(entry.after).toMatchObject({ optedIn: false });
          }
          const again = await make(SetCoFundingOptIn).execute(seller(), joinOf(promotionId));
          expect(again).toEqual({ ok: true, value: { promotionId, optedIn: true } });
          expect(await liveOptIns(promotionId)).toEqual([SELLER]);
        },
      );

      it.each([
        [
          'a later end',
          { endsAt: T0.add({ hours: 24 * 30 }).toString() },
          { endsAt: T0.add({ hours: 24 * 10 }).toString() },
        ],
        [
          'an earlier start',
          { startsAt: T0.subtract({ hours: 48 }).toString() },
          { startsAt: T0.subtract({ hours: 24 }).toString() },
        ],
        ['no end at all', { endsAt: undefined }, { endsAt: T0.add({ hours: 24 * 10 }).toString() }],
        ['a higher cap', { capMinor: '3000' }, { capMinor: '2000' }],
        ['no cap', { capMinor: undefined }, { capMinor: '2000' }],
        ['a higher per-order limit', { maxPerOrderMinor: '9000' }, { maxPerOrderMinor: '5000' }],
        ['a lower minimum spend', { minSpendMinor: '1000' }, { minSpendMinor: '2000' }],
        ['no minimum spend', { minSpendMinor: undefined }, { minSpendMinor: '2000' }],
        ['combinable', { combinable: true }, { combinable: false }],
        ['no commission limit', { specialCampaign: true }, { specialCampaign: false }],
      ])(
        'withdraws every opt-in when an edit widens the exposure: %s',
        async (_name, wider, base) => {
          const created = await make(CreatePromotion).execute(admin(), campaign(base));
          if (!created.ok) throw new Error('create failed');
          const promotionId = created.value.id;
          stepUp.fresh = true;
          await make(SetCoFundingOptIn).execute(seller(), joinOf(promotionId));
          audit.entries.length = 0;
          expect((await edit(promotionId, { ...base, ...wider })).ok).toBe(true);
          expect(await liveOptIns(promotionId)).toEqual([]);
          expect(
            audit.entries.filter((e) => e.action === 'promotions.co-funding.changed'),
          ).toHaveLength(1);
        },
      );

      it.each([
        [
          'an earlier end',
          { endsAt: T0.add({ hours: 24 * 5 }).toString() },
          { endsAt: T0.add({ hours: 24 * 10 }).toString() },
        ],
        [
          'a later start',
          { startsAt: T0.subtract({ hours: 12 }).toString() },
          { startsAt: T0.subtract({ hours: 24 }).toString() },
        ],
        ['a lower cap', { capMinor: '1000' }, { capMinor: '2000' }],
        ['a lower per-order limit', { maxPerOrderMinor: '4000' }, { maxPerOrderMinor: '5000' }],
        ['a higher minimum spend', { minSpendMinor: '3000' }, { minSpendMinor: '2000' }],
        ['not combinable', { combinable: false }, { combinable: true }],
        ['a lower budget', { budgetMinor: '50000' }, { budgetMinor: '100000' }],
      ])(
        'keeps the opt-ins when an edit narrows the exposure: %s',
        async (_name, narrower, base) => {
          const created = await make(CreatePromotion).execute(admin(), campaign(base));
          if (!created.ok) throw new Error('create failed');
          const promotionId = created.value.id;
          await make(SetCoFundingOptIn).execute(seller(), joinOf(promotionId));
          expect((await edit(promotionId, { ...base, ...narrower })).ok).toBe(true);
          expect(await liveOptIns(promotionId)).toEqual([SELLER]);
        },
      );

      it('withdraws every opt-in when test mode ends: the sellers joined a test, not the real thing', async () => {
        const created = await make(CreatePromotion).execute(admin(), campaign({ testMode: true }));
        if (!created.ok) throw new Error('create failed');
        const promotionId = created.value.id;
        await make(SetCoFundingOptIn).execute(seller(), joinOf(promotionId));
        const live = await edit(promotionId, { testMode: false });
        // Without the tax ruling test mode cannot end, so nobody is taken out.
        expect(live.ok).toBe(taxAnswered);
        expect(await liveOptIns(promotionId)).toEqual(taxAnswered ? [] : [SELLER]);
      });

      it('withdraws every opt-in when the budget of a co-funded campaign is raised, not lowered', async () => {
        const promotionId = await optedIn();
        const lowered = await make(SetPromotionBudget).execute(admin(), {
          promotionId,
          budgetMinor: '50000',
        });
        expect(lowered.ok).toBe(true);
        expect(await liveOptIns(promotionId)).toHaveLength(2);
        audit.entries.length = 0;
        const raised = await make(SetPromotionBudget).execute(admin(), {
          promotionId,
          budgetMinor: '90000',
        });
        expect(raised.ok).toBe(true);
        expect(await liveOptIns(promotionId)).toEqual([]);
        const withdrawals = audit.entries.filter(
          (e) => e.action === 'promotions.co-funding.changed',
        );
        expect(withdrawals).toHaveLength(2);
        expect(withdrawals.every((e) => (e.after as { optedIn: boolean }).optedIn === false)).toBe(
          true,
        );
      });

      it('does not touch opt-ins when the budget of a platform promotion changes', async () => {
        const created = await make(CreatePromotion).execute(admin(), platformCart());
        if (!created.ok) throw new Error('create failed');
        audit.entries.length = 0;
        await make(SetPromotionBudget).execute(admin(), {
          promotionId: created.value.id,
          budgetMinor: '90000',
        });
        expect(audit.entries.map((e) => e.action)).toEqual(['promotions.promotion.budget-changed']);
      });

      it('leaves a withdrawn opt-in alone and a refused edit changes nothing', async () => {
        const promotionId = await optedIn();
        // The campaign runs, so a seller can no longer leave it by itself (support does it).
        await optIns.withdraw(market, promotionId, SELLER_2, T0);
        audit.entries.length = 0;
        expect((await edit(promotionId, { platformSplitBps: 6000 })).ok).toBe(true);
        expect(
          audit.entries.filter((e) => e.action === 'promotions.co-funding.changed'),
        ).toHaveLength(1);
        // An edit refused for its terms withdraws nobody.
        const refused = await edit(promotionId, {
          platformSplitBps: 1000,
          reward: { kind: 'PERCENT', bps: 10000 },
        });
        expect(refused).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      });

      it('refuses a campaign whose seller share is over the seller maximum', async () => {
        const over = await make(CreatePromotion).execute(
          admin(),
          campaign({ platformSplitBps: 1000, reward: { kind: 'PERCENT', bps: 10000 } }),
        );
        expect(over).toMatchObject({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'reward.bps', code: 'exceeds-seller-maximum' }],
          },
        });
        const within = await make(CreatePromotion).execute(
          admin(),
          campaign({
            platformSplitBps: 10000 - rules.sellerMaxDiscountBps,
            reward: { kind: 'PERCENT', bps: 10000 },
          }),
        );
        expect(within.ok).toBe(true);
      });
    });

    describe('the review queue after a seller edit (M2)', () => {
      const pendingReview = async () => {
        const mine = await make(CreateOwnPromotion).execute(seller(), sale());
        if (!mine.ok) throw new Error('create failed');
        return mine.value.id;
      };

      it('updates the one open entry instead of dropping the new reason', async () => {
        const promotionId = await pendingReview();
        const [first] = [...reviewQueue.entries.values()];
        expect(first).toMatchObject({ reason: 'POST_REVIEW', status: 'OPEN' });

        clock.advance(Temporal.Duration.from({ hours: 3 }));
        const highBps = rules.priorApprovalDiscountBps + 100;
        const edited = await make(EditOwnPromotion).execute(seller(), {
          ...sale({ reward: { kind: 'PERCENT', bps: highBps } }),
          promotionId,
        });
        expect(edited.ok && edited.value.status).toBe('PENDING_APPROVAL');

        const entries = [...reviewQueue.entries.values()];
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          id: first!.id,
          reason: 'HIGH_DISCOUNT',
          status: 'OPEN',
          openedAt: clock.now(),
        });
      });

      it('refuses a decision on a promotion that changed after the admin looked', async () => {
        const promotionId = await pendingReview();
        const queue = await make(ListPromotionReviews).execute(admin(), {});
        if (!queue.ok) throw new Error('list failed');
        const item = queue.value[0]!;
        const seen = item.promotion.updatedAt.toString();

        clock.advance(Temporal.Duration.from({ hours: 1 }));
        await make(EditOwnPromotion).execute(seller(), {
          ...sale({ name: 'Changed after the admin looked' }),
          promotionId,
        });

        const stale = await make(DecidePromotionReview).execute(admin(), {
          reviewId: item.review.id,
          decision: 'APPROVE',
          promotionVersion: seen,
        });
        expect(stale).toEqual({ ok: false, error: { code: 'promotions.invalid-state' } });
        expect(reviewQueue.entries.get(item.review.id)?.status).toBe('OPEN');

        const refreshed = await make(ListPromotionReviews).execute(admin(), {});
        if (!refreshed.ok) throw new Error('list failed');
        const fresh = refreshed.value[0]!;
        expect(fresh.promotion.updatedAt.toString()).not.toBe(seen);
        const ok = await make(DecidePromotionReview).execute(admin(), {
          reviewId: fresh.review.id,
          decision: 'APPROVE',
          promotionVersion: fresh.promotion.updatedAt.toString(),
        });
        expect(ok.ok).toBe(true);
      });

      it('wants the promotion version in a decision', async () => {
        await pendingReview();
        const reviewId = [...reviewQueue.entries.keys()][0]!;
        for (const promotionVersion of [undefined, 'yesterday', 42]) {
          expect(
            await make(DecidePromotionReview).execute(admin(), {
              reviewId,
              decision: 'APPROVE',
              promotionVersion,
            }),
          ).toMatchObject({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path: 'promotionVersion' }] },
          });
        }
        expect(reviewQueue.entries.get(reviewId)?.status).toBe('OPEN');
      });
    });

    describe('the currency of a quote (L1)', () => {
      const foreign = (extra: Record<string, unknown> = {}) =>
        quoteRequest({
          lines: [
            {
              id: 'l1',
              sellerId: SELLER,
              productId: product(1),
              unitPrice: money(10000n, 'EUR'),
              quantity: 1,
            },
          ],
          ...extra,
        });
      const facade = () =>
        new PromotionsFacadeImplementation(
          make(QuoteDiscounts),
          make(RedeemDiscounts),
          make(CheckWasPrice),
          make(QuoteOwnDiscounts),
          make(RedeemOwnDiscounts),
          make(ListStaleRedemptions),
          make(SettleRedemptions),
          make(DescribeOffer),
          make(ViewFreeShippingThreshold),
        );
      const mismatch = {
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'currency', code: 'mismatch' }] },
      };

      it('is refused with the switch on', async () => {
        expect(await facade().quote(system, foreign())).toMatchObject(mismatch);
      });

      it('is refused with the switch off too, before the no-discount answer', async () => {
        await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
        expect(await facade().quote(system, foreign())).toMatchObject(mismatch);
        expect(
          await facade().quote(system, quoteRequest({ orderCommission: money(5000n, 'EUR') })),
        ).toMatchObject(mismatch);
        const wrongShipping = quoteRequest({
          shipping: [{ id: 's1', sellerId: null, zoneCode: 'Z1', amount: money(900n, 'EUR') }],
        });
        expect(await facade().quote(system, wrongShipping)).toMatchObject(mismatch);
        const right = await facade().quote(system, quoteRequest());
        expect(right.ok && right.value.enabled).toBe(false);
      });
    });

    describe('the free-delivery settings', () => {
      const marketDefault = policy.settings(market)!.freeShippingThresholdMinor;
      const ACTION = 'promotions.free-delivery.change';
      const needsCode = { ok: false, error: { code: 'second-factor.required', actionKey: ACTION } };
      let targets: FakeFreeDeliveryTargets;
      beforeEach(() => {
        targets = new FakeFreeDeliveryTargets();
      });
      const full = () => ({ ...deps, freeDeliveryTargets: targets });
      const view = () => new ViewFreeDeliverySettings(gate, full()).execute(admin(), {});
      const send = (input: Record<string, unknown>, caller = admin()) =>
        new SetFreeDeliverySettings(gate, full()).execute(caller, input);
      /** A change on the settings as they are now. */
      const change = (input: Record<string, unknown>) =>
        send({ expectedVersion: freeShipping.row?.version ?? 0, ...input });
      const withCode = async (input: Record<string, unknown>) => {
        stepUp.fresh = true;
        const result = await change(input);
        expect(stepUp.fresh).toBe(false);
        return result;
      };
      const zone = (thresholdMinor: string | null, zoneCode = 'metro') => ({
        zones: [{ zoneCode, thresholdMinor }],
      });
      const own = (thresholdMinor: string | null, sellerId: string = SELLER) => ({
        sellers: [{ sellerId, thresholdMinor }],
      });

      it('starts off, as whole cart with the Market amounts, and says what it waits for', async () => {
        expect(await view()).toEqual({
          ok: true,
          value: {
            currency,
            enabled: false,
            waitingFor: taxAnswered ? null : 'tax-ruling',
            mode: 'WHOLE_CART',
            defaultMinor: marketDefault,
            sellerDefaultMinor: marketDefault,
            version: 0,
            zones: [],
            sellers: [],
            areas: [
              { code: 'metro', names: { en: 'metro' }, region: null, deliveryEnabled: true },
              { code: 'remote', names: { en: 'remote' }, region: null, deliveryEnabled: false },
            ],
          },
        });
      });

      it('needs a fresh code to turn it on, for the version seen, and stores the amount', async () => {
        expect(await change({ enabled: true })).toMatchObject(needsCode);
        expect(freeShipping.row?.enabled ?? false).toBe(false);
        expect(await withCode({ enabled: true })).toMatchObject({
          ok: true,
          value: { enabled: true, version: 1 },
        });
        expect(stepUp.spent).toEqual([ACTION]);
        expect(stepUp.subjects).toEqual(['free-delivery-0']);
        // The amount in force is stored with it, so the Market file cannot lower a live amount.
        expect(freeShipping.row?.defaultThresholdMinor).toBe(marketDefault);
        const entry = audit.entries.at(-1);
        expect(entry?.action).toBe('promotions.free-shipping-mode.changed');
        expect(entry?.before).toMatchObject({ enabled: false, version: 0 });
        expect(entry?.after).toMatchObject({
          enabled: true,
          version: 1,
          stepUpSessionId: '01990000-0000-7000-8000-000000000061',
        });
        // Off needs none; on again does.
        expect((await change({ enabled: false })).ok).toBe(true);
        expect(await change({ enabled: true })).toMatchObject(needsCode);
      });

      it.each([
        ['on', true],
        ['off', false],
      ])('needs a code for every lower amount while it is %s', async (_name, enabled) => {
        const base = marketDefault + 1000n;
        const start = freeDeliveryOn({
          enabled,
          defaultThresholdMinor: base,
          sellerDefaultMinor: base,
        });
        const low = String(base - 1n);
        const high = String(base + 1n);
        for (const [input, code] of [
          [{ defaultMinor: low }, true],
          [{ defaultMinor: high }, false],
          [{ sellerDefaultMinor: low }, true],
          [{ sellerDefaultMinor: high }, false],
          [{ mode: 'PER_SELLER' }, true],
          [zone(low), true],
          [zone(high), false],
          [zone(String(base)), false],
          [own(low), true],
          [own(high), false],
          // One lower amount in a request that also raises, or turns it off.
          [{ defaultMinor: high, ...zone(low) }, true],
          [{ enabled: false, ...own(low) }, true],
        ] as const) {
          freeShipping.row = start;
          freeShipping.sellers.clear();
          thresholds.rows.clear();
          stepUp.fresh = false;
          const refused = await change(input);
          if (code) expect(refused).toMatchObject(needsCode);
          else expect(refused.ok).toBe(true);
          if (code) expect((await withCode(input)).ok).toBe(true);
        }
      });

      it('needs a code to clear an amount above the default, and none to clear one below', async () => {
        const above = String(marketDefault + 7000n);
        expect((await change({ ...zone(above), ...own(above) })).ok).toBe(true);
        expect(await change(zone(null))).toMatchObject(needsCode);
        expect(await change(own(null))).toMatchObject(needsCode);
        expect(thresholds.rows.size + freeShipping.sellers.size).toBe(2);
        // From one amount above the default to a lower one still above it: lower all the same.
        expect(await change(zone(String(marketDefault + 1n)))).toMatchObject(needsCode);
        expect((await withCode({ ...zone(null), ...own(null) })).ok).toBe(true);
        expect(thresholds.rows.size + freeShipping.sellers.size).toBe(0);
        const below = String(marketDefault - 1n);
        expect((await withCode({ ...zone(below), ...own(below) })).ok).toBe(true);
        expect((await change({ ...zone(null), ...own(null) })).ok).toBe(true);
      });

      it('takes one code for a whole change set, audited row by row', async () => {
        const low = String(marketDefault - 1n);
        const result = await withCode({
          enabled: true,
          mode: 'PER_SELLER',
          defaultMinor: low,
          sellerDefaultMinor: low,
          zones: [
            { zoneCode: 'metro', thresholdMinor: '100' },
            { zoneCode: 'remote', thresholdMinor: '200' },
          ],
          ...own('300'),
        });
        expect(result.ok && result.value.zones.map((row) => row.thresholdMinor)).toEqual([
          100n,
          200n,
        ]);
        expect(stepUp.spent).toEqual([ACTION]);
        expect(audit.entries.slice(-4).map((entry) => entry.action)).toEqual([
          'promotions.free-shipping-mode.changed',
          'promotions.free-shipping-threshold.changed',
          'promotions.free-shipping-threshold.changed',
          'promotions.seller-free-shipping-threshold.changed',
        ]);
        expect(audit.entries.at(-1)?.before).toMatchObject({
          threshold: null,
          effective: { amount: marketDefault, currency },
        });
        expect(audit.entries.at(-1)?.after).toMatchObject({
          sellerId: SELLER,
          effective: { amount: 300n, currency },
          stepUpSessionId: '01990000-0000-7000-8000-000000000061',
        });
      });

      it('changes nothing, and asks nothing, when the values are already so', async () => {
        const count = audit.entries.length;
        expect(await change({ enabled: false, mode: 'WHOLE_CART', ...zone(null) })).toMatchObject({
          ok: true,
          value: { version: 0 },
        });
        expect(audit.entries).toHaveLength(count);
      });

      it('refuses a change made on settings somebody changed since', async () => {
        expect((await change(zone(String(marketDefault + 1n)))).ok).toBe(true);
        stepUp.fresh = true;
        expect(await send({ expectedVersion: 0, enabled: true })).toEqual({
          ok: false,
          error: { code: 'promotions.free-delivery-changed' },
        });
        expect(stepUp.spent).toEqual([]);
        freeShipping.contended = true;
        expect(await change({ enabled: true })).toMatchObject({
          ok: false,
          error: { code: 'promotions.invalid-state' },
        });
      });

      it('refuses an amount for a zone that is no service area, and lets an old one go', async () => {
        expect(await change(zone('99999', 'metr'))).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'zones.0.zoneCode', code: 'unknown' }],
          },
        });
        thresholds.rows.set('metr', {
          id: 'x' as never,
          zoneCode: 'metr',
          thresholdMinor: marketDefault - 1n,
        });
        expect((await change(zone(null, 'metr'))).ok).toBe(true);
        expect(thresholds.rows.size).toBe(0);
      });

      it('refuses an amount for an id that is no seller, or while that cannot be told', async () => {
        targets.strangers.add(SELLER_2);
        expect(await change(own('99999', SELLER_2))).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'sellers.0.sellerId', code: 'unknown' }],
          },
        });
        targets.sellersFail = true;
        expect(await change(own('99999'))).toMatchObject({
          ok: false,
          error: { code: 'promotions.unavailable' },
        });
        expect(freeShipping.sellers.size).toBe(0);
      });

      it('refuses malformed input as a whole', async () => {
        for (const bad of [
          { expectedVersion: undefined },
          { expectedVersion: '0' },
          { enabled: 'yes' },
          { mode: 'BOTH' },
          { defaultMinor: '0' },
          { defaultMinor: null },
          { sellerDefaultMinor: '-1' },
          { zones: 'metro' },
          { zones: [zone('1').zones[0], zone('2').zones[0]] },
          { zones: [{ zoneCode: 'metro' }] },
          { zones: [{ zoneCode: 'bad zone', thresholdMinor: '1' }] },
          { zones: [{ zoneCode: 'metro', thresholdMinor: '1', enabled: true }] },
          { zones: Array.from({ length: 201 }, (_, n) => zone('1', `z${n}`).zones[0]) },
          own('0'),
          own('1', 'nope'),
        ]) {
          expect(await change(bad)).toMatchObject({
            ok: false,
            error: { code: 'validation.failed' },
          });
        }
        expect(freeShipping.row).toBeNull();
      });

      it('is refused, read and change, to everybody but an admin, and while acting as a seller', async () => {
        const denied = { ok: false, error: { code: 'access.denied' } };
        for (const context of [seller(), customer, actingAs(admin())]) {
          expect(await send({ expectedVersion: 0, enabled: false }, context)).toMatchObject(denied);
          expect(
            await new ViewFreeDeliverySettings(gate, full()).execute(context, {}),
          ).toMatchObject(denied);
        }
      });

      it('gives no free delivery while it is off, in a test order too', async () => {
        const request = quoteRequest({
          shipping: [{ id: 'a', sellerId: null, zoneCode: 'metro', amount: money(900n, currency) }],
          testMode: true,
        });
        const discount = async () => {
          const quoted = await make(QuoteDiscounts).execute(system, request);
          return quoted.ok ? quoted.value.shipping[0]!.discount : null;
        };
        freeShipping.row = freeDeliveryOn({ defaultThresholdMinor: 1n });
        expect(await discount()).toBe(900n);
        freeShipping.row = freeDeliveryOn({ enabled: false, defaultThresholdMinor: 1n });
        expect(await discount()).toBe(0n);
        freeShipping.row = null;
        expect(await discount()).toBe(0n);
      });

      it('needs a code to turn promotions back on while free delivery is on', async () => {
        const status = (value: string) =>
          make(SetPromotionsStatus).execute(admin(), { status: value });
        freeShipping.row = freeDeliveryOn();
        expect((await status('off')).ok).toBe(true);
        expect(await status('active')).toMatchObject({
          ok: false,
          error: {
            code: 'second-factor.required',
            actionKey: 'promotions.platform-funding.approve',
          },
        });
        stepUp.fresh = true;
        expect((await status('active')).ok).toBe(true);
        expect(audit.entries.at(-1)?.after).toMatchObject({
          status: 'active',
          stepUpSessionId: '01990000-0000-7000-8000-000000000061',
        });
        // With free delivery off there is nothing to pay for: no code.
        freeShipping.row = freeDeliveryOn({ enabled: false });
        await status('off');
        expect((await status('active')).ok).toBe(true);
      });

      it('names the area in the audit row, the same before and after its amount is gone', async () => {
        await change(zone(String(marketDefault + 1n)));
        await withCode(zone(null));
        const [added, cleared] = audit.entries.slice(-3).filter((_entry, index) => index !== 1);
        const areaId = areaTargetId(market, 'metro');
        expect(added?.after).toMatchObject({ areaId });
        expect(cleared?.before).toMatchObject({ areaId });
      });

      it('keeps the seller default a Market saved when the config amount is another', async () => {
        freeShipping.row = freeDeliveryOn({ sellerDefaultMinor: marketDefault + 5n });
        expect(await view()).toMatchObject({
          value: { sellerDefaultMinor: marketDefault + 5n },
        });
      });

      it('saves nothing when the service areas cannot be read', async () => {
        targets.areasOf = () => Promise.reject(new Error('no directory'));
        const count = audit.entries.length;
        await expect(change(zone(String(marketDefault + 1n)))).rejects.toThrow('no directory');
        expect(thresholds.rows.size).toBe(0);
        expect(audit.entries).toHaveLength(count);
      });

      it('answers nothing while promotions are off', async () => {
        await make(SetPromotionsStatus).execute(admin(), { status: 'off' });
        const disabled = { ok: false, error: { code: 'promotions.disabled' } };
        expect(await view()).toEqual(disabled);
        expect(await change({ enabled: false })).toEqual(disabled);
      });
    });

    describe('per-seller free delivery in the quote', () => {
      it('gives no free delivery in a real order before the tax ruling', async () => {
        freeShipping.row = freeDeliveryOn({ mode: 'PER_SELLER', sellerDefaultMinor: 100n });
        const quoted = await make(QuoteDiscounts).execute(
          system,
          quoteRequest({
            shipping: [
              { id: 'a', sellerId: SELLER, zoneCode: 'metro', amount: money(900n, currency) },
            ],
            testMode: false,
          }),
        );
        expect(quoted.ok).toBe(true);
        if (!quoted.ok) return;
        expect(quoted.value.shipping[0]!.discount).toBe(taxAnswered ? 900n : 0n);
      });

      it("frees only a seller's own delivery in the quote, from that seller's goods", async () => {
        freeShipping.row = freeDeliveryOn({ mode: 'PER_SELLER', sellerDefaultMinor: 15000n });
        freeShipping.sellers.set(SELLER, {
          id: 'x' as never,
          sellerId: SELLER,
          thresholdMinor: 8000n,
        });
        const request = quoteRequest({
          lines: [
            {
              id: 'l1',
              sellerId: SELLER,
              productId: product(1),
              unitPrice: money(10000n, currency),
              quantity: 1,
            },
            {
              id: 'l2',
              sellerId: SELLER_2,
              productId: product(2),
              unitPrice: money(10000n, currency),
              quantity: 1,
            },
          ],
          shipping: [
            { id: 'a', sellerId: SELLER, zoneCode: 'metro', amount: money(900n, currency) },
            { id: 'b', sellerId: SELLER_2, zoneCode: 'metro', amount: money(700n, currency) },
          ],
          testMode: true,
        });
        const quoted = await make(QuoteDiscounts).execute(system, request);
        expect(quoted.ok).toBe(true);
        if (!quoted.ok) return;
        // SELLER: 100.00 of its own 80.00, free. SELLER_2: 100.00 of the default 150.00, paid, though
        // the whole cart (200.00) would reach either number.
        expect(quoted.value.shipping.map((charge) => charge.discount)).toEqual([900n, 0n]);
        expect(quoted.value.applied.map((applied) => applied.promotionId)).toContain(
          'free-shipping:metro',
        );
        // Whole cart again: the zone's number against the whole order frees both.
        freeShipping.row = freeDeliveryOn({ sellerDefaultMinor: 15000n });
        thresholds.rows.set('metro', { zoneCode: 'metro', thresholdMinor: 15000n } as never);
        const whole = await make(QuoteDiscounts).execute(system, request);
        expect(whole.ok && whole.value.shipping.map((charge) => charge.discount)).toEqual([
          900n,
          700n,
        ]);
      });
    });

    describe('re-enabling the first-order discount (L4)', () => {
      const budget = String(BigInt(rules.platformBudgetStepUpMinor) + 1n);
      const save = (enabled: boolean, monthlyBudgetMinor = budget) =>
        make(SetFirstOrderSettings).execute(admin(), {
          enabled,
          kind: 'PERCENT',
          percentBps: 500,
          minSpendMinor: '3000',
          monthlyBudgetMinor,
        });

      it('needs a fresh code to switch it back on with a budget above the step-up amount', async () => {
        stepUp.fresh = true;
        expect((await save(false)).ok).toBe(true);
        expect(await save(true)).toMatchObject({
          ok: false,
          error: { code: 'second-factor.required' },
        });
        expect(firstOrder.row?.enabled).toBe(false);
        stepUp.fresh = true;
        expect((await save(true)).ok).toBe(true);
        expect(firstOrder.row?.enabled).toBe(true);
        // Already on with the same budget, a change of nothing else needs no code.
        expect((await save(true)).ok).toBe(true);
        // Switching it off never does.
        expect((await save(false)).ok).toBe(true);
      });

      it('needs no code to switch it on with a budget at or below the step-up amount', async () => {
        const small = String(BigInt(rules.platformBudgetStepUpMinor));
        expect((await save(false, small)).ok).toBe(true);
        expect((await save(true, small)).ok).toBe(true);
      });
    });

    describe('promotions per seller (L5)', () => {
      const cap = rules.maxActivePromotionsPerSeller;
      const fill = async (count: number, extra: Record<string, unknown> = {}) => {
        const ids: Id<'Promotion'>[] = [];
        for (let i = 0; i < count; i++) {
          const made = await make(CreateOwnPromotion).execute(
            seller(),
            sale({ name: `s${i}`, ...extra }),
          );
          if (!made.ok) throw new Error(`create ${i} failed: ${JSON.stringify(made.error)}`);
          ids.push(made.value.id);
        }
        return ids;
      };

      it('refuses the promotion past the Market maximum, for that seller only', async () => {
        await fill(cap);
        expect(
          await make(CreateOwnPromotion).execute(seller(), sale({ name: 'one more' })),
        ).toEqual({
          ok: false,
          error: { code: 'promotions.too-many-active' },
        });
        expect(promotions.records.size).toBe(cap);
        const other = await make(CreateOwnPromotion).execute(
          seller(SELLER_2, SELLER_2_ACCOUNT),
          sale({ name: 'other seller' }),
        );
        expect(other.ok).toBe(true);
      });

      it('does not count a paused promotion, and does not let it come back past the maximum', async () => {
        const ids = await fill(cap);
        await make(PauseOwnPromotion).execute(seller(), { promotionId: ids[0] });
        expect((await make(CreateOwnPromotion).execute(seller(), sale({ name: 'x' }))).ok).toBe(
          true,
        );
        // The paused one cannot come back while the seller is at the maximum.
        expect(await make(ResumeOwnPromotion).execute(seller(), { promotionId: ids[0] })).toEqual({
          ok: false,
          error: { code: 'promotions.too-many-active' },
        });
        expect(promotions.records.get(ids[0]!)?.status).toBe('PAUSED');
      });

      it('does not let an edit bring an ended promotion back past the maximum', async () => {
        const startsAt = T0.subtract({ hours: 72 }).toString();
        const ended = await fill(cap, { startsAt, endsAt: T0.subtract({ hours: 24 }).toString() });
        // All ended: the seller is not at the maximum.
        const live = await make(CreateOwnPromotion).execute(seller(), sale({ name: 'live' }));
        expect(live.ok).toBe(true);
        const stillRoom = await fill(cap - 1, { name: 'filler' });
        expect(stillRoom).toHaveLength(cap - 1);
        const revived = await make(EditOwnPromotion).execute(seller(), {
          ...sale({ startsAt, endsAt: null }),
          promotionId: ended[0],
        });
        expect(revived).toEqual({ ok: false, error: { code: 'promotions.too-many-active' } });
      });

      it('asks the repository for the cart sellers and products only', async () => {
        await make(CreateOwnPromotion).execute(seller(), sale());
        const request = quoteRequest({
          lines: [
            {
              id: 'a',
              sellerId: SELLER_2,
              productId: product(9),
              unitPrice: money(500n, currency),
              quantity: 1,
            },
            {
              id: 'b',
              sellerId: SELLER,
              productId: product(1),
              unitPrice: money(500n, currency),
              quantity: 2,
            },
            {
              id: 'c',
              sellerId: SELLER,
              productId: product(1),
              unitPrice: money(500n, currency),
              quantity: 1,
            },
          ],
        });
        const quoted = await new PromotionsFacadeImplementation(
          make(QuoteDiscounts),
          make(RedeemDiscounts),
          make(CheckWasPrice),
          make(QuoteOwnDiscounts),
          make(RedeemOwnDiscounts),
          make(ListStaleRedemptions),
          make(SettleRedemptions),
          make(DescribeOffer),
          make(ViewFreeShippingThreshold),
        ).quote(system, request);
        expect(quoted.ok).toBe(true);
        expect(promotions.lastScope).toEqual({
          sellerIds: [SELLER, SELLER_2].sort(),
          productIds: [product(1), product(9)].sort(),
        });
      });
    });

    describe('a row lock that cannot be taken (N2)', () => {
      it('answers invalid-state, never an error, on every write that locks', async () => {
        const created = await make(CreatePromotion).execute(admin(), platformCart());
        if (!created.ok) throw new Error('create failed');
        const promotionId = created.value.id;
        const mine = await make(CreateOwnPromotion).execute(seller(), sale());
        if (!mine.ok) throw new Error('create failed');
        const reviewId = [...reviewQueue.entries.keys()][0]!;
        const camp = await make(CreatePromotion).execute(
          admin(),
          platformCart({
            type: 'CO_FUNDED_CAMPAIGN',
            funding: 'CO_FUNDED',
            platformSplitBps: 5000,
            name: 'Locked',
          }),
        );
        if (!camp.ok) throw new Error('create failed');

        promotions.contended = true;
        firstOrder.contended = true;
        const refused = { ok: false, error: { code: 'promotions.invalid-state' } };
        expect(
          await make(EditPromotion).execute(admin(), { ...platformCart(), promotionId }),
        ).toEqual(refused);
        expect(
          await make(SetPromotionBudget).execute(admin(), { promotionId, budgetMinor: '5000' }),
        ).toEqual(refused);
        expect(await make(PausePromotion).execute(admin(), { promotionId })).toEqual(refused);
        expect(await make(ResumePromotion).execute(admin(), { promotionId })).toEqual(refused);
        expect(
          await make(DecidePromotionReview).execute(admin(), {
            reviewId,
            decision: 'APPROVE',
            promotionVersion: mine.value.updatedAt.toString(),
          }),
        ).toEqual(refused);
        expect(await make(SetCoFundingOptIn).execute(seller(), joinOf(camp.value.id))).toEqual(
          refused,
        );
        expect(
          await make(SetFirstOrderSettings).execute(admin(), {
            enabled: true,
            kind: 'PERCENT',
            percentBps: 500,
            minSpendMinor: '3000',
            monthlyBudgetMinor: '1000',
          }),
        ).toEqual(refused);
        // Nothing was written by any of them.
        expect(promotions.records.get(promotionId)?.budgetMinor).toBe(100000n);
        expect(firstOrder.row).toBeNull();

        promotions.contended = false;
        expect(
          (await make(SetPromotionBudget).execute(admin(), { promotionId, budgetMinor: '5000' }))
            .ok,
        ).toBe(true);
      });
    });

    describe('reads that decide a write take the row lock (M)', () => {
      it('locks the promotion before an edit, a budget change, a pause and a decision', async () => {
        const created = await make(CreatePromotion).execute(admin(), platformCart());
        if (!created.ok) throw new Error('create failed');
        const promotionId = created.value.id;
        promotions.locked.length = 0;
        await make(EditPromotion).execute(admin(), { ...platformCart({ name: 'n' }), promotionId });
        await make(SetPromotionBudget).execute(admin(), { promotionId, budgetMinor: '5000' });
        await make(PausePromotion).execute(admin(), { promotionId });
        await make(ResumePromotion).execute(admin(), { promotionId });
        expect(promotions.locked).toEqual([promotionId, promotionId, promotionId, promotionId]);

        const mine = await make(CreateOwnPromotion).execute(seller(), sale());
        if (!mine.ok) throw new Error('create failed');
        promotions.locked.length = 0;
        const reviewId = [...reviewQueue.entries.keys()][0]!;
        await make(DecidePromotionReview).execute(admin(), {
          reviewId,
          decision: 'APPROVE',
          promotionVersion: mine.value.updatedAt.toString(),
        });
        expect(promotions.locked).toEqual([mine.value.id]);
      });
    });
  });
});
