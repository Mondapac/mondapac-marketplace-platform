import { QuoteOwnDiscounts } from '../../src/modules/promotions/application/use-cases/quote-own-discounts.use-case';
import { RedeemOwnDiscounts } from '../../src/modules/promotions/application/use-cases/redeem-own-discounts.use-case';
import { ListCustomerPromotionUsages } from '../../src/modules/promotions/application/use-cases/list-customer-promotion-usages.use-case';
import { ListStaleRedemptions } from '../../src/modules/promotions/application/use-cases/list-stale-redemptions.use-case';
import { SettleRedemptions } from '../../src/modules/promotions/application/use-cases/settle-redemptions.use-case';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { DiscountedOrdersPage } from '../../src/modules/promotions/contracts/promotions-reporting.facade';
import type { QuoteRequest } from '../../src/modules/promotions/contracts/promotions.facade';
import type { PromotionsDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { CheckWasPrice } from '../../src/modules/promotions/application/use-cases/check-was-price.use-case';
import { DescribeOffer } from '../../src/modules/promotions/application/use-cases/describe-offer.use-case';
import { ViewFreeShippingThreshold } from '../../src/modules/promotions/application/use-cases/view-free-shipping-threshold.use-case';
import { ConfirmRedemptions } from '../../src/modules/promotions/application/use-cases/confirm-redemptions.use-case';
import type { PromotionsPolicy } from '../../src/modules/promotions/application/ports/promotions-policy';
import { CreateOwnPromotion } from '../../src/modules/promotions/application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { CancelCoupon } from '../../src/modules/promotions/application/use-cases/cancel-coupon.use-case';
import { ForgetCouponOwner } from '../../src/modules/promotions/application/use-cases/forget-coupon-owner.use-case';
import { ListCouponOffers } from '../../src/modules/promotions/application/use-cases/list-coupon-offers.use-case';
import { GrantCoupon } from '../../src/modules/promotions/application/use-cases/grant-coupon.use-case';
import { ListCustomerCoupons } from '../../src/modules/promotions/application/use-cases/list-customer-coupons.use-case';
import { ViewBatchCodeSummary } from '../../src/modules/promotions/application/use-cases/view-batch-code-summary.use-case';
import { GenerateBatchCodes } from '../../src/modules/promotions/application/use-cases/generate-batch-codes.use-case';
import { QuoteDiscounts } from '../../src/modules/promotions/application/use-cases/quote-discounts.use-case';
import { RedeemDiscounts } from '../../src/modules/promotions/application/use-cases/redeem-discounts.use-case';
import { ReleaseCancelledRedemptions } from '../../src/modules/promotions/application/use-cases/release-cancelled-redemptions.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { couponReference } from '../../src/modules/promotions/domain/coupon';
import { summaryOf } from '../../src/modules/promotions/domain/redemption';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaApologyRepository } from '../../src/modules/promotions/infrastructure/prisma-apology.repository';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { ViewRewardHistory } from '../../src/modules/promotions/application/use-cases/view-reward-history.use-case';
import { PrismaRewardHistoryReader } from '../../src/modules/promotions/infrastructure/prisma-reward-history.reader';
import type { CreditMovement, CreditMovementsPage } from '../../src/modules/wallet';
import { ListMyCoupons } from '../../src/modules/promotions/application/use-cases/list-my-coupons.use-case';
import { SaveCode } from '../../src/modules/promotions/application/use-cases/save-code.use-case';
import { PrismaSavedCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-saved-code.repository';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaDiscountUseReader } from '../../src/modules/promotions/infrastructure/prisma-discount-use.reader';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PrismaGiftCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-gift-coupon.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaRedemptionRepository } from '../../src/modules/promotions/infrastructure/prisma-redemption.repository';
import { PrismaReferralRepository } from '../../src/modules/promotions/infrastructure/prisma-referral.repository';
import { PrismaReferralPointsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-points.repository';
import { PrismaReferralTermsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-terms.repository';
import { PrismaReviewQueueRepository } from '../../src/modules/promotions/infrastructure/prisma-review-queue.repository';
import {
  PrismaFirstOrderSettingsRepository,
  PrismaShippingThresholdRepository,
  PrismaFreeShippingModeRepository,
} from '../../src/modules/promotions/infrastructure/prisma-settings.repository';
import { RedemptionFlashSales } from '../../src/modules/promotions/infrastructure/redemption-flash-sales';
import { PromotionsFacadeImplementation } from '../../src/modules/promotions/presentation/promotions.facade';
import type { EventDelivery } from '../../src/platform/events/event-delivery';
import type { HandledOnce, UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  policyOf,
  FakeInvitePoints,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeStepUp,
  phase3Fakes,
  withRoomyGiftLimits,
  taxTopicsWhile,
} from '../support/promotions-fakes';
import {
  TEST_CODE_PEPPER,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import {
  promotionsRedemptionsOwnerTestDatabaseUrl,
  promotionsRedemptionsTestDatabaseUrl,
} from './test-database';
import { FakeTaxTopics, taxAnsweredIn } from '../support/fake-tax-topics';

// Package T2 on the real stores in both Market fixtures: two orders racing for one single-use code
// or the last units of a flash sale (one wins, the other gets the fresh quote and nothing is
// written for it), the usage counters and their release, and the database guards of the
// redemptions and the codes (only the allowed state changes, never a delete, for every role).
// Rows are never deleted, so every test makes its own promotions and orders.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';
const UNIQUE = '23505';

describe.each(TEST_MARKETS)('promotions redemptions in market %s (database)', (code) => {
  const market = marketOf(code);
  const taxAnswered = taxAnsweredIn(market.marketId);
  const configured = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  // A customer adds codes of real promotions only. The tests that need one of the platform's take the
  // Market's tax ruling as confirmed; for all the others the Market's own answer holds.
  let isRulingConfirmed = false;
  const policy: PromotionsPolicy = policyOf(
    (m) => configured.settings(m),
    taxTopicsWhile(() => isRulingConfirmed || taxAnswered),
  );
  const currency = policy.settings(market)!.currency;
  const clock = new FixedClock(Temporal.Instant.from('2026-10-25T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'redeem-db-system-1');
  const authors = [ids.next<'Account'>(), ids.next<'Account'>()] as const;
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: authors[0],
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'redeem-db-admin-1',
  );
  const sellerId = ids.next<'Seller'>();
  const seller = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: authors[1],
      sessionId: ids.next<'Session'>(),
      sellerId,
    }),
    'redeem-db-seller-1',
  );

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: PromotionsDependencies;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: promotionsRedemptionsTestDatabaseUrl() });
    sql = new Client({ connectionString: promotionsRedemptionsTestDatabaseUrl() });
    owner = new Client({ connectionString: promotionsRedemptionsOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    const activity = new FakeSellerActivity();
    activity.since.set(sellerId, clock.now().subtract({ hours: 24 * 400 }));
    const redemptions = new PrismaRedemptionRepository(db.service);
    // The dispatcher's inbox in memory (the delivery is not one it handed out); the work runs in
    // a real unit.
    const inbox = new Set<string>();
    const unitOfWork: UnitOfWork = {
      run: (...args) => db.unitOfWork.run(...args),
      runOnce: async <T, E>(
        m: Parameters<UnitOfWork['runOnce']>[0],
        d: EventDelivery,
        work: () => Promise<Result<T, E>>,
        options?: Parameters<UnitOfWork['runOnce']>[3],
      ): Promise<Result<HandledOnce<T>, E>> => {
        const key = `${m.marketId}|${d.eventId}|${d.subscriber}`;
        if (inbox.has(key)) return ok({ handled: false });
        const done = await db.unitOfWork.run(m, work, options);
        if (!done.ok) return done;
        inbox.add(key);
        return ok({ handled: true, value: done.value });
      },
    };
    // The other spec files share the Market, and an automatic discount one of them starts between a
    // quote and its redemption would change the price here: only this file's promotions are live.
    const promotions = new PrismaPromotionRepository(db.service);
    const listLive = promotions.listLive.bind(promotions);
    promotions.listLive = async (...args) =>
      (await listLive(...args)).filter(
        (record) =>
          record.createdByAccountId !== null && authors.includes(record.createdByAccountId),
      );
    deps = {
      unitOfWork,
      promotions,
      optIns: new PrismaOptInRepository(db.service),
      reviews: new PrismaReviewQueueRepository(db.service),
      settings: new PrismaMarketSettingRepository(db.service),
      firstOrder: new PrismaFirstOrderSettingsRepository(db.service),
      thresholds: new PrismaShippingThresholdRepository(db.service),
      freeShipping: new PrismaFreeShippingModeRepository(db.service),
      policy,
      batchCodes: new PrismaBatchCodeRepository(db.service),
      codeCrypto: new CryptoBatchCodeCrypto(TEST_CODE_PEPPER),
      flashSales: new RedemptionFlashSales(db.unitOfWork, redemptions),
      sellerActivity: activity,
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      coupons: new PrismaCouponRepository(db.service),
      savedCodes: new PrismaSavedCodeRepository(db.service),
      apologies: new PrismaApologyRepository(db.service),
      gifts: new PrismaGiftCouponRepository(db.service),
      credits: new PrismaCreditRepository(db.service),
      referrals: new PrismaReferralRepository(db.service),
      referralTerms: new PrismaReferralTermsRepository(db.service),
      referralPoints: new PrismaReferralPointsRepository(db.service),
      invitePoints: new FakeInvitePoints(),
      redemptions,
      stepUp: new FakeStepUp(() => clock.now()),
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    };
    const on = await make(SetPromotionsStatus).execute(admin, { status: 'active' });
    expect(on.ok).toBe(true);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);
  const makeMyCoupons = () =>
    new ListMyCoupons(gate, {
      ...deps,
      publicStores: { storesOf: () => Promise.resolve(new Map()) },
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
  const state = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];
  const delivery = (): EventDelivery => ({
    eventId: ids.next<'event'>(),
    subscriber: 'promotions.test',
    attempt: 1,
  });
  const startsAt = () => clock.now().subtract({ hours: 24 }).toString();
  const created = async (
    result: Promise<{ ok: true; value: { id: Id<'Promotion'> } } | { ok: false; error: unknown }>,
  ) => {
    const r = await result;
    if (!r.ok) throw new Error(`create failed: ${JSON.stringify(r.error)}`);
    return r.value;
  };
  const request = (
    productId: Id<'Product'>,
    unitPrice: bigint,
    quantity: number,
    extra: Partial<QuoteRequest> = {},
  ): QuoteRequest => ({
    lines: [{ id: 'l1', sellerId, productId, unitPrice: money(unitPrice, currency), quantity }],
    shipping: [],
    code: null,
    isFirstOrder: false,
    customerAccountId: null,
    testMode: true,
    orderCommission: money(1_000_000n, currency),
    ...extra,
  });
  /** Quotes for a new order and returns its redemption, to be run later (or in parallel). */
  const pricedOrder = async (req: QuoteRequest, customerAccountId = ids.next<'Account'>()) => {
    const orderId = ids.next<'Order'>();
    const withCustomer = { ...req, customerAccountId };
    const quoted = await facade().quote(system, withCustomer);
    if (!quoted.ok) throw new Error('quote failed');
    return {
      orderId,
      quoted: quoted.value,
      redeem: () =>
        facade().redeem(system, {
          orderId,
          customerAccountId,
          request: withCustomer,
          expected: summaryOf(quoted.value),
        }),
    };
  };
  /** A promotion with one generated code of these limits. */
  const codeFor = async (limits: { maxUses?: number; maxUsesPerAccount?: number }) => {
    const p = await created(
      make(CreatePromotion).execute(admin, {
        type: 'BATCH_CODE',
        name: 'Several uses',
        funding: 'PLATFORM',
        startsAt: startsAt(),
        budgetMinor: '100000',
        testMode: !taxAnswered,
        reward: { kind: 'FIXED', amountMinor: '500' },
      }),
    );
    const generated = await make(GenerateBatchCodes).execute(admin, {
      promotionId: p.id,
      count: 1,
      ...limits,
    });
    if (!generated.ok) throw new Error('generate failed');
    const text = generated.value.codes[0]!;
    return { promotionId: p.id, code: text, hash: deps.codeCrypto.hash(text) };
  };
  /** The counter of a code, and the state of the use of each order that took it. */
  const usesOf = async (hash: string) => {
    const key = [market.marketId, hash];
    const [codeRow] = await rows(
      `SELECT uses FROM promotions.promotion_batch_codes WHERE market_id = $1 AND code_hash = $2`,
      key,
    );
    const orders = await rows(
      `SELECT order_id, status FROM promotions.promotion_code_uses
        WHERE market_id = $1 AND code_hash = $2 `,
      key,
    );
    return {
      uses: codeRow!.uses,
      orders: Object.fromEntries(
        orders.map((row) => [row.order_id as string, row.status as string]),
      ),
    };
  };
  const usage = async (promotionId: string) =>
    (
      await rows(
        `SELECT uses_count, spent_minor::text AS spent FROM promotions.promotion_usage
          WHERE market_id = $1 AND promotion_id = $2`,
        [market.marketId, promotionId],
      )
    )[0];

  it('lets exactly one of two racing orders take a single-use code', async () => {
    const p = await created(
      make(CreatePromotion).execute(admin, {
        type: 'BATCH_CODE',
        name: 'Race',
        funding: 'PLATFORM',
        startsAt: startsAt(),
        budgetMinor: '100000',
        testMode: !taxAnswered,
        reward: { kind: 'FIXED', amountMinor: '500' },
      }),
    );
    const generated = await make(GenerateBatchCodes).execute(admin, {
      promotionId: p.id,
      count: 1,
    });
    if (!generated.ok) throw new Error('generate failed');
    const [only] = generated.value.codes;
    const productId = ids.next<'Product'>();
    const a = await pricedOrder(request(productId, 5000n, 1, { code: only! }));
    const b = await pricedOrder(request(productId, 5000n, 1, { code: only! }));
    expect(a.quoted.code).toBe('APPLIED');
    expect(b.quoted.code).toBe('APPLIED');

    const results = await Promise.all([a.redeem(), b.redeem()]);
    const won = results.filter((r) => r.ok);
    const lost = results.filter((r) => !r.ok);
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]).toMatchObject({ ok: false, error: { code: 'promotions.quote-changed' } });
    const hash = deps.codeCrypto.hash(only!);
    const winner = results[0].ok ? a.orderId : b.orderId;
    expect(await usesOf(hash)).toEqual({ uses: 1, orders: { [winner]: 'RESERVED' } });
    expect(await usage(p.id)).toEqual({ uses_count: 1, spent: '500' });

    // The winner is cancelled: the code and the counters come back.
    const released = await make(ReleaseCancelledRedemptions).execute(system, {
      delivery: delivery(),
      orderId: winner,
    });
    expect(released).toEqual({ ok: true, value: { outcome: 'released' } });
    expect(await usesOf(hash)).toEqual({ uses: 0, orders: { [winner]: 'RELEASED' } });
    expect(await usage(p.id)).toEqual({ uses_count: 0, spent: '0' });
  });

  it('never lets a code for several uses go past its last use, however orders race', async () => {
    const { promotionId, code: shared, hash } = await codeFor({ maxUses: 3 });
    const cart = request(ids.next<'Product'>(), 5000n, 1, { code: shared });
    const orders = [];
    for (let n = 0; n < 6; n += 1) orders.push(await pricedOrder(cart));
    for (const o of orders) expect(o.quoted.code).toBe('APPLIED');
    // Two uses go first; then the other orders ask for the last one at once.
    for (const o of orders.slice(0, 2)) expect((await o.redeem()).ok).toBe(true);
    const results = await Promise.all(orders.slice(2).map((o) => o.redeem()));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((one) => !one.ok)) {
      expect(r).toMatchObject({ error: { code: 'promotions.quote-changed' } });
    }
    expect((await usesOf(hash)).uses).toBe(3);
    expect(Object.keys((await usesOf(hash)).orders)).toHaveLength(3);
    expect(await usage(promotionId)).toEqual({ uses_count: 3, spent: '1500' });
    expect((await pricedOrder(cart)).quoted.code).toBe('NOT_APPLIED');
  });

  it('holds one account to its own limit when its orders race, and leaves the rest to others', async () => {
    const { promotionId, code: card, hash } = await codeFor({ maxUses: 5, maxUsesPerAccount: 2 });
    const cart = request(ids.next<'Product'>(), 5000n, 1, { code: card });
    const account = ids.next<'Account'>();
    const orders = [];
    for (let n = 0; n < 4; n += 1) orders.push(await pricedOrder(cart, account));
    const results = await Promise.all(orders.map((o) => o.redeem()));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect((await usesOf(hash)).uses).toBe(2);
    expect((await pricedOrder(cart, account)).quoted.code).toBe('NOT_APPLIED');
    const other = await pricedOrder(cart);
    expect(other.quoted.code).toBe('APPLIED');
    expect((await other.redeem()).ok).toBe(true);
    expect((await usesOf(hash)).uses).toBe(3);
    // Two uses of the first account and one of the other, not all three together.
    const each = await db.unitOfWork.run(market, async () =>
      ok(await deps.redemptions.usesByCustomer(market, [promotionId, ids.next<'Promotion'>()])),
    );
    if (!each.ok) throw new Error('not read');
    expect([...each.value.keys()]).toEqual([promotionId]);
    expect([...each.value.get(promotionId)!].sort((a, b) => b.uses - a.uses)).toEqual([
      { receivedMinor: 1000n, uses: 2 },
      { receivedMinor: 500n, uses: 1 },
    ]);
  });

  it('makes a use final when its order is paid, and gives it back once however often it is cancelled', async () => {
    const { code: shared, hash } = await codeFor({ maxUses: 2 });
    const cart = request(ids.next<'Product'>(), 5000n, 1, { code: shared });
    const [a, b] = [await pricedOrder(cart), await pricedOrder(cart)];
    for (const o of [a, b]) {
      expect((await o.redeem()).ok).toBe(true);
      // Asked again (Pay retried): the order still holds one use.
      expect(await o.redeem()).toEqual({ ok: true, value: { outcome: 'already-redeemed' } });
    }
    const paid = await make(ConfirmRedemptions).execute(system, {
      delivery: delivery(),
      orderId: a.orderId,
    });
    expect(paid.ok).toBe(true);
    expect(await usesOf(hash)).toEqual({
      uses: 2,
      orders: { [a.orderId]: 'CONFIRMED', [b.orderId]: 'RESERVED' },
    });
    // Two cancellations of one order (two events) at once give back one use.
    for (const o of [a, b]) {
      const results = await Promise.all(
        [0, 1].map(() =>
          make(ReleaseCancelledRedemptions).execute(system, {
            delivery: delivery(),
            orderId: o.orderId,
          }),
        ),
      );
      expect(results.every((r) => r.ok)).toBe(true);
    }
    expect(await usesOf(hash)).toEqual({
      uses: 0,
      orders: { [a.orderId]: 'RELEASED', [b.orderId]: 'RELEASED' },
    });
  });

  /** A promotion whose coupons take 5.00 off; no code of it exists but them. */
  const couponPromotion = async () =>
    (
      await created(
        make(CreatePromotion).execute(admin, {
          type: 'BATCH_CODE',
          name: 'Gift coupons',
          funding: 'PLATFORM',
          startsAt: startsAt(),
          budgetMinor: '100000',
          testMode: !taxAnswered,
          reward: { kind: 'FIXED', amountMinor: '500' },
        }),
      )
    ).id;
  const grant = (
    promotionId: Id<'Promotion'>,
    customerAccountId: Id<'Account'>,
    extra: { maxUses?: number; issueKey?: string } = {},
  ) =>
    make(GrantCoupon).execute(admin, {
      promotionId,
      customerAccountId,
      issueKey: `gift:${ids.next<'Coupon'>()}`,
      ...extra,
    });
  const coupon = async (...args: Parameters<typeof grant>) => {
    const granted = await grant(...args);
    if (!granted.ok) throw new Error(`grant failed: ${JSON.stringify(granted.error)}`);
    const { id, codeHash, promotionId } = granted.value.coupon!.coupon;
    return { id, promotionId, hash: codeHash, code: couponReference(id) };
  };
  const couponState = async (account: Id<'Account'>, id: Id<'Coupon'>) => {
    const page = await make(ListCustomerCoupons).execute(admin, { customerAccountId: account });
    if (!page.ok) throw new Error('list failed');
    return page.value.items.find((view) => view.coupon.id === id)?.state;
  };
  const cartWith = (code: string) => request(ids.next<'Product'>(), 5000n, 1, { code });

  it('gives a personal coupon to one order when two of its owner race, and once back when that one ends', async () => {
    const account = ids.next<'Account'>();
    const mine = await coupon(await couponPromotion(), account);
    const orders = [
      await pricedOrder(cartWith(mine.code), account),
      await pricedOrder(cartWith(mine.code), account),
    ];
    expect(orders.map((o) => o.quoted.code)).toEqual(['APPLIED', 'APPLIED']);
    const results = await Promise.all(orders.map((o) => o.redeem()));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({
      error: { code: 'promotions.quote-changed' },
    });
    const winner = orders[results.findIndex((r) => r.ok)]!.orderId;
    expect(await couponState(account, mine.id)).toBe('held');

    await make(ConfirmRedemptions).execute(system, { delivery: delivery(), orderId: winner });
    expect(await couponState(account, mine.id)).toBe('used');
    // The seller refuses the whole order; the event comes twice.
    for (let n = 0; n < 2; n += 1) {
      await make(ReleaseCancelledRedemptions).execute(system, {
        delivery: delivery(),
        orderId: winner,
      });
    }
    expect(await usesOf(mine.hash)).toEqual({ uses: 0, orders: { [winner]: 'RELEASED' } });
    expect(await couponState(account, mine.id)).toBe('ready');
    expect(await usage(mine.promotionId)).toEqual({ uses_count: 0, spent: '0' });
  });

  it('offers a cart the coupons of its owner with what each saves; a test coupon is not offered', async () => {
    const account = ids.next<'Account'>();
    const owned = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: account,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'redeem-db-customer-1',
    );
    const mine = await coupon(await couponPromotion(), account);
    const held = await coupon(await couponPromotion(), account);
    await coupon(await couponPromotion(), ids.next<'Account'>());
    const cart = { ...cartWith(held.code), testMode: !taxAnswered };
    expect((await (await pricedOrder(cart, account)).redeem()).ok).toBe(true);

    const offers = await make(ListCouponOffers).execute(owned, {
      ...cart,
      code: null,
      customerAccountId: account,
      testMode: false,
    });
    if (!offers.ok) throw new Error(`offers failed: ${JSON.stringify(offers.error)}`);
    // Platform money waits for the tax ruling: until then its coupons are test coupons.
    expect(offers.value.map(({ use, outcome }) => [use, outcome])).toEqual(
      taxAnswered
        ? [
            [mine.code, { usable: true, saving: money(500n, currency) }],
            [held.code, { usable: false, reason: 'held', remaining: null }],
          ]
        : [],
    );
  });

  it('keeps a personal coupon to its owner, in the quote and under the lock of its code', async () => {
    const [account, other] = [ids.next<'Account'>(), ids.next<'Account'>()];
    const mine = await coupon(await couponPromotion(), account);
    const stranger = await pricedOrder(cartWith(mine.code), other);
    expect(stranger.quoted.code).toBe('UNKNOWN');
    expect(stranger.quoted.codeRefusal).toEqual({ reason: 'not-usable', remaining: null });
    // Even a claim of the code itself, past every quote.
    const claimed = await db.unitOfWork.run(market, async () =>
      ok(
        await deps.redemptions.claimCode(
          market,
          mine.hash,
          ids.next<'Order'>(),
          other,
          clock.now(),
        ),
      ),
    );
    expect(claimed).toEqual(ok(false));
    expect((await usesOf(mine.hash)).uses).toBe(0);
  });

  it('refuses an order whose coupon was cancelled after its price was shown', async () => {
    const account = ids.next<'Account'>();
    const mine = await coupon(await couponPromotion(), account);
    const order = await pricedOrder(cartWith(mine.code), account);
    expect((await make(CancelCoupon).execute(admin, { couponId: mine.id })).ok).toBe(true);
    expect(await order.redeem()).toMatchObject({ error: { code: 'promotions.quote-changed' } });
    const claimed = await db.unitOfWork.run(market, async () =>
      ok(
        await deps.redemptions.claimCode(
          market,
          mine.hash,
          ids.next<'Order'>(),
          account,
          clock.now(),
        ),
      ),
    );
    expect(claimed).toEqual(ok(false));
    expect(await couponState(account, mine.id)).toBe('cancelled');
  });

  it('gives one coupon for one key however many calls race, and counts none of them as codes', async () => {
    const [promotionId, second] = [await couponPromotion(), await couponPromotion()];
    const account = ids.next<'Account'>();
    const issueKey = `race:${ids.next<'Coupon'>()}`;
    const same = await Promise.all([0, 1, 2].map(() => grant(promotionId, account, { issueKey })));
    const given = new Set(same.map((r) => (r.ok ? r.value.coupon!.coupon.id : r.error.code)));
    expect(given.size).toBe(1);
    // The key at once for two promotions, which do not wait for each other: one coupon, no code left over.
    const key = `race:${ids.next<'Coupon'>()}`;
    const apart = await Promise.all(
      [promotionId, second].map((id) => grant(id, account, { issueKey: key })),
    );
    expect(apart.filter((r) => r.ok)).toHaveLength(1);
    const codes = await rows(
      `SELECT count(*)::int AS n FROM promotions.promotion_batch_codes
        WHERE market_id = $1 AND promotion_id = ANY($2)`,
      [market.marketId, [promotionId, second]],
    );
    expect(codes[0]).toEqual({ n: 2 });
    expect(await make(ViewBatchCodeSummary).execute(admin, { promotionId })).toMatchObject({
      ok: true,
      value: { total: 0, used: 0, uses: 0, maxUses: 0 },
    });
  });

  describe('codes added to an account', () => {
    beforeAll(() => {
      isRulingConfirmed = true;
    });
    afterAll(() => {
      isRulingConfirmed = false;
    });

    /** A generated code of a real promotion. */
    const realCode = async (limits: { maxUses: number; maxUsesPerAccount?: number }) => {
      const { id } = await created(
        make(CreatePromotion).execute(admin, {
          type: 'BATCH_CODE',
          name: 'Cards',
          funding: 'PLATFORM',
          budgetMinor: '100000',
          testMode: false,
          startsAt: startsAt(),
          reward: { kind: 'PERCENT', bps: 1000 },
        }),
      );
      const text = `CARD${ids.next<'code'>().replace(/-/g, '').slice(-12).toUpperCase()}`;
      const hash = deps.codeCrypto.hash(text);
      const batch = ids.next<'PromotionBatch'>();
      const { maxUses, maxUsesPerAccount = 1 } = limits;
      await db.unitOfWork.run(market, async () =>
        ok(
          await deps.batchCodes.insertMany(market, id, batch, [hash], clock.now(), {
            maxUses,
            maxUsesPerAccount,
          }),
        ),
      );
      return { promotionId: id, code: text, hash };
    };
    const as = (accountId: Id<'Account'>) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'customer',
          accountId,
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
        'redeem-db-customer-1',
      );
    const add = async (accountId: Id<'Account'>, text: string) => {
      const result = await make(SaveCode).execute(as(accountId), { code: text });
      if (!result.ok) throw new Error(`save failed: ${JSON.stringify(result.error)}`);
      return result.value;
    };
    const listed = async (accountId: Id<'Account'>) => {
      const result = await makeMyCoupons().execute(as(accountId), {});
      if (!result.ok) throw new Error('list failed');
      return result.value.coupons;
    };
    const realCart = (text: string) =>
      request(ids.next<'Product'>(), 5000n, 1, { code: text, testMode: false });

    it('ties a single-use code to one of the accounts that add it at once, in the cart and at Pay too', async () => {
      const card = await realCode({ maxUses: 1 });
      const accounts = [0, 1, 2, 3].map(() => ids.next<'Account'>());
      // One of the four asks twice: it is one row still.
      const answers = await Promise.all(
        [...accounts, accounts[0]!].map((account) => add(account, card.code)),
      );
      const winners = new Set(
        answers.flatMap((answer, n) => (answer.coupon ? [accounts[n % 4]!] : [])),
      );
      expect(winners.size).toBe(1);
      for (const answer of answers) {
        if (answer.coupon === null) expect(answer).toEqual({ coupon: null, refusal: 'not-usable' });
      }
      const [winner] = winners;
      const loser = accounts.find((account) => account !== winner)!;
      expect(
        await rows(
          `SELECT count(*)::int AS n FROM promotions.promotion_saved_codes WHERE code_hash = $1`,
          [card.hash],
        ),
      ).toEqual([{ n: 1 }]);
      const [own] = await listed(winner!);
      expect(own).toMatchObject({ kind: 'code', code: null, state: 'ready', uses: 0, maxUses: 1 });
      expect(await listed(loser)).toEqual([]);

      for (const text of [card.code, own!.use]) {
        const stranger = await pricedOrder(realCart(text), loser);
        expect(stranger.quoted.code).toBe('UNKNOWN');
        expect(stranger.quoted.codeRefusal).toEqual({ reason: 'not-usable', remaining: null });
      }
      // Even a claim of the code itself, past every quote.
      const claimed = await db.unitOfWork.run(market, async () =>
        ok(
          await deps.redemptions.claimCode(
            market,
            card.hash,
            ids.next<'Order'>(),
            loser,
            clock.now(),
          ),
        ),
      );
      expect(claimed).toEqual(ok(false));

      const order = await pricedOrder(realCart(own!.use), winner);
      expect(order.quoted.code).toBe('APPLIED');
      expect((await order.redeem()).ok).toBe(true);
      expect((await listed(winner!))[0]).toMatchObject({ state: 'held', uses: 1 });
      await make(ConfirmRedemptions).execute(system, {
        delivery: delivery(),
        orderId: order.orderId,
      });
      expect((await listed(winner!))[0]?.state).toBe('used');
      await make(ReleaseCancelledRedemptions).execute(system, {
        delivery: delivery(),
        orderId: order.orderId,
      });
      expect((await listed(winner!))[0]).toMatchObject({ state: 'ready', uses: 0 });
      // Back with its account, and with nobody else.
      expect((await add(loser, card.code)).refusal).toBe('not-usable');
    });

    it('gives a single-use code to an order or to an account, never to two people', async () => {
      const card = await realCode({ maxUses: 1 });
      const [payer, saver] = [ids.next<'Account'>(), ids.next<'Account'>()];
      const order = await pricedOrder(realCart(card.code), payer);
      const [paid, saved] = await Promise.all([order.redeem(), add(saver, card.code)]);
      expect([paid.ok, saved.coupon !== null].filter(Boolean)).toHaveLength(1);
      if (!paid.ok) expect(paid.error.code).toBe('promotions.quote-changed');
    });

    it('keeps a code for several orders, and a public one, good for every account that adds it', async () => {
      const card = await realCode({ maxUses: 3 });
      const [one, two, three] = [0, 1, 2].map(() => ids.next<'Account'>());
      expect(
        (await Promise.all([add(one!, card.code), add(two!, card.code)])).map((a) => a.refusal),
      ).toEqual([null, null]);
      expect((await pricedOrder(realCart(card.code), three)).quoted.code).toBe('APPLIED');
      const text = `OPEN${ids.next<'code'>().replace(/-/g, '').slice(-12).toUpperCase()}`;
      const open = await created(
        make(CreatePromotion).execute(admin, {
          type: 'CART_CODE',
          name: 'Open code',
          code: text,
          funding: 'PLATFORM',
          budgetMinor: '100000',
          testMode: false,
          startsAt: startsAt(),
          maxUsesPerCustomer: 1,
          reward: { kind: 'PERCENT', bps: 1000 },
        }),
      );
      await add(one!, text);
      await add(one!, text);
      await add(two!, text);
      const mine = await listed(one!);
      expect(mine.map((item) => item.code)).toEqual(expect.arrayContaining([text, null]));
      expect(mine).toHaveLength(2);
      const order = await pricedOrder(realCart(text), one);
      expect((await order.redeem()).ok).toBe(true);
      const state = async () => (await listed(one!)).find((item) => item.code === text)?.state;
      expect(await state()).toBe('held');
      await make(ConfirmRedemptions).execute(system, {
        delivery: delivery(),
        orderId: order.orderId,
      });
      expect(await state()).toBe('used');
      expect(await usage(open.id)).toMatchObject({ uses_count: 1 });
    });

    it('takes the added codes out of a deleted account, except the tied one, and never changes a row', async () => {
      const [tied, family] = [await realCode({ maxUses: 1 }), await realCode({ maxUses: 2 })];
      const [account, other] = [ids.next<'Account'>(), ids.next<'Account'>()];
      await add(account, tied.code);
      await add(account, family.code);
      await add(other, family.code);
      await make(ForgetCouponOwner).execute(system, { accountId: account });
      const table = 'promotions.promotion_saved_codes';
      const left = await rows(
        `SELECT customer_account_id AS account, code_hash AS hash FROM ${table}
        WHERE code_hash = ANY($1) ORDER BY exclusive DESC`,
        [[tied.hash, family.hash]],
      );
      expect(left).toEqual([
        { account, hash: tied.hash },
        { account: other, hash: family.hash },
      ]);
      expect((await add(other, tied.code)).refusal).toBe('not-usable');

      const own = [tied.hash];
      expect(await state(sql.query(`UPDATE ${table} SET exclusive = false`))).toBe(NO_PRIVILEGE);
      expect(
        await state(owner.query(`UPDATE ${table} SET exclusive = false WHERE code_hash = $1`, own)),
      ).toBe(RESTRICT);
      for (const client of [sql, owner]) {
        expect(await state(client.query(`DELETE FROM ${table} WHERE code_hash = $1`, own))).toBe(
          RESTRICT,
        );
      }
      const copy = (set: { account?: string; code?: string; hash?: string; exclusive?: string }) =>
        state(
          owner.query(
            `INSERT INTO ${table} (id, market_id, tenant_id, customer_account_id, promotion_id, code,
                                 code_hash, exclusive, saved_at)
             SELECT gen_random_uuid(), market_id, tenant_id, ${set.account ?? 'gen_random_uuid()'},
                    promotion_id, ${set.code ?? 'NULL'}, ${set.hash ?? 'code_hash'},
                    ${set.exclusive ?? 'true'}, saved_at
               FROM ${table} WHERE code_hash = $1`,
            own,
          ),
        );
      expect(await copy({})).toBe(UNIQUE);
      expect(await copy({ account: 'customer_account_id', exclusive: 'false' })).toBe(UNIQUE);
      expect(await copy({ code: `'BOTH1234'` })).toBe(CHECK);
      expect(await copy({ hash: 'NULL', exclusive: 'false' })).toBe(CHECK);
      expect(await copy({ code: `'PUBLIC12'`, hash: 'NULL' })).toBe(CHECK);
      expect(await copy({ code: `'lower123'`, hash: 'NULL', exclusive: 'false' })).toBe(CHECK);
    });
  });

  it('ends the open coupons of a deleted account and keeps every row as it was written', async () => {
    const [account, other] = [ids.next<'Account'>(), ids.next<'Account'>()];
    const promotionId = await couponPromotion();
    const mine = await coupon(promotionId, account);
    const theirs = await coupon(promotionId, other);
    const forget = () => make(ForgetCouponOwner).execute(system, { accountId: account });
    expect(await forget()).toEqual(ok({ coupons: 1 }));
    expect(await forget()).toEqual(ok({ coupons: 0 }));
    expect(await couponState(account, mine.id)).toBe('cancelled');
    expect(await couponState(other, theirs.id)).toBe('ready');

    const table = 'promotions.promotion_coupon_grants';
    const now = `granted_at, cancelled_by_account_id = granted_by_account_id, cancel_reason = 'ADMIN'`;
    // Cancelled once, and nothing else ever changes, for the application and the owner alike.
    for (const client of [sql, owner]) {
      expect(
        await state(
          client.query(`UPDATE ${table} SET cancelled_at = ${now} WHERE id = $1`, [mine.id]),
        ),
      ).toBe(RESTRICT);
    }
    const change = (set: string) =>
      state(owner.query(`UPDATE ${table} SET ${set} WHERE id = $1`, [theirs.id]));
    expect(await change(`customer_account_id = gen_random_uuid()`)).toBe(RESTRICT);
    expect(await change(`cancelled_at = ${now}, ends_at = NULL, test_mode = NOT test_mode`)).toBe(
      RESTRICT,
    );
    expect(await change(`cancelled_at = granted_at`)).toBe(CHECK);
    expect(await state(sql.query(`UPDATE ${table} SET amount_minor = 1`))).toBe(NO_PRIVILEGE);
    expect(await state(sql.query(`DELETE FROM ${table}`))).toBe(NO_PRIVILEGE);
    expect(await state(owner.query(`DELETE FROM ${table} WHERE id = $1`, [mine.id]))).toBe(
      RESTRICT,
    );
    // A coupon the system gives names no admin, and one an admin gives does.
    const copy = (source: string, by: string) =>
      state(
        owner.query(
          `INSERT INTO ${table} (id, market_id, tenant_id, code_hash, customer_account_id, source,
                                 issue_key, test_mode, granted_at, granted_by_account_id)
             SELECT gen_random_uuid(), market_id, tenant_id, code_hash, customer_account_id,
                    '${source}', 'copy:' || id, test_mode, granted_at, ${by}
               FROM ${table} WHERE id = $1`,
          [theirs.id],
        ),
      );
    expect(await copy('PACK', 'granted_by_account_id')).toBe(CHECK);
    expect(await copy('GIFT', 'NULL')).toBe(CHECK);
    expect(await copy('OTHER', 'NULL')).toBe(CHECK);
    // One coupon per code.
    expect(await copy('PACK', 'NULL')).toBe(UNIQUE);
  });

  it('never sells more units of a flash sale than its limit, however orders race', async () => {
    const productId = ids.next<'Product'>();
    const sale = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'FLASH_SALE',
        name: 'Last three',
        funding: 'SELLER',
        reward: { kind: 'PERCENT', bps: 3000 },
        productIds: [productId],
        startsAt: startsAt(),
        endsAt: clock.now().add({ hours: 24 }).toString(),
        flash: { unitLimit: 3, timeZone: 'Australia/Brisbane' },
      }),
    );
    const orders = await Promise.all(
      [0, 1, 2].map(() => pricedOrder(request(productId, 1000n, 2, { testMode: false }))),
    );
    for (const o of orders) expect(o.quoted.totals.goodsDiscount).toBe(600n);
    const results = await Promise.all(orders.map((o) => o.redeem()));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const sold = await rows(
      `SELECT COALESCE(SUM(units), 0)::int AS units FROM promotions.redemptions
        WHERE market_id = $1 AND promotion_id = $2 AND status <> 'RELEASED'`,
      [market.marketId, sale.id],
    );
    expect(sold[0]).toEqual({ units: 2 });
    // One unit is left for the next order.
    const next = await pricedOrder(request(productId, 1000n, 2, { testMode: false }));
    expect(next.quoted.totals.goodsDiscount).toBe(300n);
  });

  it('confirms on payment and keeps the guards of the rows', async () => {
    const productId = ids.next<'Product'>();
    await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Guards',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    const o = await pricedOrder(request(productId, 5000n, 1, { testMode: false }));
    expect(await o.redeem()).toEqual({ ok: true, value: { outcome: 'redeemed' } });
    const paid = await make(ConfirmRedemptions).execute(system, {
      delivery: delivery(),
      orderId: o.orderId,
    });
    expect(paid).toEqual({ ok: true, value: { outcome: 'confirmed' } });
    const [row] = await rows(
      `SELECT id, status FROM promotions.redemptions
        WHERE market_id = $1 AND order_id = $2 AND kind <> 'ORDER'`,
      [market.marketId, o.orderId],
    );
    expect(row).toMatchObject({ status: 'CONFIRMED' });

    // Back to RESERVED, a changed amount, a delete: refused for the app and the owner alike.
    for (const client of [sql, owner]) {
      expect(
        await state(
          client.query(
            `UPDATE promotions.redemptions SET status = 'RESERVED', confirmed_at = NULL WHERE id = $1`,
            [row!.id],
          ),
        ),
      ).toBe(RESTRICT);
    }
    expect(
      await state(
        owner.query(
          `UPDATE promotions.redemptions SET amount_minor = amount_minor + 1,
             seller_share_minor = seller_share_minor + 1 WHERE id = $1`,
          [row!.id],
        ),
      ),
    ).toBe(RESTRICT);
    expect(
      await state(sql.query(`DELETE FROM promotions.redemptions WHERE id = $1`, [row!.id])),
    ).toBe(NO_PRIVILEGE);
    expect(
      await state(owner.query(`DELETE FROM promotions.redemptions WHERE id = $1`, [row!.id])),
    ).toBe(RESTRICT);
    // The app may not change a column outside the state change.
    expect(
      await state(
        sql.query(`UPDATE promotions.redemptions SET amount_minor = 1 WHERE id = $1`, [row!.id]),
      ),
    ).toBe(NO_PRIVILEGE);
    // One row per order and promotion.
    expect(
      await state(
        owner.query(
          `INSERT INTO promotions.redemptions
             SELECT gen_random_uuid(), market_id, tenant_id, order_id, promotion_key, promotion_id, kind,
                    customer_account_id, code_hash, currency, amount_minor, seller_share_minor,
                    platform_share_minor, units, budget_month, 'RESERVED', NULL, reserved_at, NULL, NULL
               FROM promotions.redemptions WHERE id = $1`,
          [row!.id],
        ),
      ),
    ).toBe(UNIQUE);
    // The split adds up; a first-order row names its month; a stored promotion's key is its id.
    expect(
      await state(
        owner.query(
          `UPDATE promotions.redemptions SET status = 'RELEASED', released_at = reserved_at,
             release_reason = 'SOMETHING' WHERE id = $1`,
          [row!.id],
        ),
      ),
    ).toBe(CHECK);
    // Nothing is born CONFIRMED (the transition guard would never have seen it).
    expect(
      await state(
        sql.query(
          `INSERT INTO promotions.redemptions
             SELECT gen_random_uuid(), market_id, tenant_id, gen_random_uuid(), promotion_key, promotion_id,
                    kind, customer_account_id, code_hash, currency, amount_minor, seller_share_minor,
                    platform_share_minor, units, budget_month, 'CONFIRMED', NULL, reserved_at, reserved_at, NULL
               FROM promotions.redemptions WHERE id = $1`,
          [row!.id],
        ),
      ),
    ).toBe(RESTRICT);
  });

  /** A first-order or other raw row, inserted by the owner. */
  const rawRow = (fields: {
    orderId?: string;
    key: string;
    kind: string;
    customer: string;
    codeHash?: string | null;
    month?: string | null;
  }) =>
    owner.query(
      `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key, promotion_id,
         kind, customer_account_id, code_hash, currency, amount_minor, seller_share_minor,
         platform_share_minor, units, budget_month, status, reserved_at)
       VALUES (gen_random_uuid(), $1, 'default', $2, $3, NULL, $4, $5, $6, $7, 500, 0, 500, NULL, $8,
         'RESERVED', now())`,
      [
        market.marketId,
        fields.orderId ?? ids.next<'Order'>(),
        fields.key,
        fields.kind,
        fields.customer,
        fields.codeHash ?? null,
        currency,
        fields.month ?? null,
      ],
    );

  it("lists the safety sweep's stale orders in pages by order id, and settles one (package T2)", async () => {
    const productId = ids.next<'Product'>();
    await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Sweep',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    const placed = [];
    for (let n = 0; n < 3; n += 1) {
      const o = await pricedOrder(request(productId, 5000n, 1, { testMode: false }));
      expect(await o.redeem()).toEqual({ ok: true, value: { outcome: 'redeemed' } });
      placed.push(o.orderId);
    }
    const mine = new Set<string>(placed);
    const later = clock.now().add({ hours: 1 });
    const stale = async (after?: Id<'Order'>) => {
      const listed = await facade().staleRedemptions(system, {
        before: later,
        limit: 100,
        ...(after === undefined ? {} : { after }),
      });
      if (!listed.ok) throw new Error(listed.error.code);
      return listed.value.filter((orderId) => mine.has(orderId));
    };
    const sorted = [...placed].sort();
    expect(await stale()).toEqual(sorted);
    expect(await stale(sorted[0])).toEqual(sorted.slice(1));
    expect(
      await facade().staleRedemptions(system, {
        before: clock.now().subtract({ hours: 1 }),
        limit: 100,
      }),
    ).toMatchObject({ ok: true });

    expect(
      await facade().settleRedemptions(system, { orderId: sorted[1]!, outcome: 'cancelled' }),
    ).toEqual({ ok: true, value: { outcome: 'released' } });
    expect(await stale()).toEqual([sorted[0], sorted[2]]);
  });

  it("lists one customer's usages for the admin customer page, newest first in pages (phase 2b, item e)", async () => {
    const productId = ids.next<'Product'>();
    const sale = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Usage sale',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    const customerAccountId = ids.next<'Account'>();
    const orders: Id<'Order'>[] = [];
    for (let n = 0; n < 3; n += 1) {
      const orderId = ids.next<'Order'>();
      const req = { ...request(productId, 5000n, 1, { testMode: false }), customerAccountId };
      const quoted = await facade().quote(system, req);
      if (!quoted.ok) throw new Error('quote failed');
      expect(
        await facade().redeem(system, {
          orderId,
          customerAccountId,
          request: req,
          expected: summaryOf(quoted.value),
        }),
      ).toEqual({ ok: true, value: { outcome: 'redeemed' } });
      orders.push(orderId);
    }
    expect(
      await facade().settleRedemptions(system, { orderId: orders[1]!, outcome: 'cancelled' }),
    ).toEqual({ ok: true, value: { outcome: 'released' } });
    // The same account id in another Market never shows here.
    const elsewhere = TEST_MARKETS.find((m) => m !== code)!;
    const foreign = await owner.query<{ id: string }>(
      `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key, promotion_id,
         kind, customer_account_id, code_hash, currency, amount_minor, seller_share_minor,
         platform_share_minor, units, budget_month, status, reserved_at)
       VALUES (gen_random_uuid(), $1, 'default', $2, 'first-order', NULL, 'FIRST_ORDER', $3, NULL, $4,
         500, 0, 500, NULL, '2026-10', 'RESERVED', now() + interval '1 day')
       RETURNING id`,
      [marketOf(elsewhere).marketId, ids.next<'Order'>(), customerAccountId, currency],
    );
    const list = (input: Record<string, unknown>) =>
      make(ListCustomerPromotionUsages).execute(admin, { customerAccountId, ...input });
    const first = await list({ limit: 2 });
    if (!first.ok) throw new Error(first.error.code);
    const second = await list({ limit: 2, cursor: first.value.nextCursor });
    if (!second.ok) throw new Error(second.error.code);
    expect(second.value.nextCursor).toBeNull();
    const all = [...first.value.items, ...second.value.items];
    // The clock is fixed, so the three share one instant and the id breaks the tie, descending.
    expect(all.map((u) => u.record.id)).toEqual(
      all
        .map((u) => u.record.id)
        .sort()
        .reverse(),
    );
    expect(new Set(all.map((u) => u.record.orderId))).toEqual(new Set(orders));
    expect(all.map((u) => u.record.id)).not.toContain(foreign.rows[0]!.id);
    for (const usage of all) {
      expect(usage.record.status).toBe(
        usage.record.orderId === orders[1] ? 'RELEASED' : 'RESERVED',
      );
    }
    for (const usage of all) {
      expect(usage.promotionName).toBe('Usage sale');
      expect(usage.record.promotionId).toBe(sale.id);
      expect(usage.record.kind).toBe('PROMOTION');
      expect(usage.record.currency).toBe(currency);
      expect(usage.record.amount).toBe(500n);
    }
    const nobody = await make(ListCustomerPromotionUsages).execute(admin, {
      customerAccountId: ids.next<'Account'>(),
    });
    expect(nobody.ok && nobody.value.items).toEqual([]);
  });

  it('tells a customer the coupons their paid orders used, in one list with their credit (marketing plan PR 3.9)', async () => {
    const customerAccountId = ids.next<'Account'>();
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: customerAccountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'history-db-customer',
    );
    const used = async (testMode: boolean) => {
      isRulingConfirmed = !testMode;
      try {
        const p = await created(
          make(CreatePromotion).execute(admin, {
            type: 'BATCH_CODE',
            name: 'History',
            funding: 'PLATFORM',
            startsAt: startsAt(),
            budgetMinor: '100000',
            testMode,
            reward: { kind: 'FIXED', amountMinor: '500' },
          }),
        );
        const made = await make(GenerateBatchCodes).execute(admin, { promotionId: p.id, count: 1 });
        if (!made.ok) throw new Error('generate failed');
        const order = await pricedOrder(
          request(ids.next<'Product'>(), 5000n, 1, { testMode, code: made.value.codes[0]! }),
          customerAccountId,
        );
        expect((await order.redeem()).ok).toBe(true);
        return order.orderId;
      } finally {
        isRulingConfirmed = false;
      }
    };
    const paid = [await used(false), await used(false)];
    const unpaid = await used(false);
    const testOrder = await used(true);
    for (const orderId of [...paid, testOrder]) {
      expect((await facade().settleRedemptions(system, { orderId, outcome: 'paid' })).ok).toBe(
        true,
      );
    }

    // The wallet's rows, answered as its facade does: older than the point, newest first.
    const at = clock.now();
    const movement = (
      kind: CreditMovement['kind'],
      amountMinor: bigint,
      when: Temporal.Instant,
      orderId: Id<'Order'> | null = null,
    ): CreditMovement => ({
      id: ids.next<'WalletJournal'>(),
      kind,
      amountMinor,
      orderId,
      at: when,
    });
    const spentOn = ids.next<'Order'>();
    const friendsOrder = ids.next<'Order'>();
    const movements = [
      movement('used', -300n, at.add({ minutes: 1 }), spentOn),
      // The highest id of its instant, so that it comes before the coupons of the same instant.
      {
        ...movement('given', 700n, at, friendsOrder),
        id: `${ids.next().slice(0, 14)}7fff-bfff-ffffffffffff` as Id<'WalletJournal'>,
      },
      movement('given', 200n, at.subtract({ minutes: 1 })),
    ];
    // The credit of 700 came from an invite; this module keeps that, the wallet does not.
    const promotion = await codeFor({});
    await owner.query(
      `INSERT INTO promotions.credit_issuances (id, market_id, tenant_id, promotion_id, kind,
         recipient_account_id, order_id, source_kind, source_id, amount_minor, currency, status,
         wallet_journal_id, idempotency_key, created_at, settled_at)
       VALUES ($1, $2, 'default', $3, 'REFERRER_REWARD', $4, $5, 'REFERRAL', $6, 700, $7, 'GRANTED',
         $8, $9, now(), now())`,
      [
        ids.next<'CreditIssuance'>(),
        market.marketId,
        promotion.promotionId,
        customerAccountId,
        ids.next<'Order'>(),
        ids.next<'Referral'>(),
        currency,
        movements[1]!.id,
        `history-${ids.next<'Order'>()}`,
      ],
    );
    let walletFails: string | null = null;
    const wallet = {
      ownCreditMovements: (_context: unknown, { limit, before }: CreditMovementsPage) =>
        Promise.resolve(
          walletFails !== null
            ? { ok: false as const, error: { code: walletFails } as never }
            : ok(
                movements
                  .filter(
                    (row) =>
                      before === null ||
                      Temporal.Instant.compare(row.at, before.at) < 0 ||
                      (row.at.equals(before.at) && row.id < before.id),
                  )
                  .slice(0, limit),
              ),
        ),
    };
    const view = new ViewRewardHistory(gate, {
      unitOfWork: deps.unitOfWork,
      policy,
      history: new PrismaRewardHistoryReader(db.service),
      wallet,
    });
    const read = async (input: Record<string, unknown>, context = customer) => {
      const result = await view.execute(context, input);
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };

    const all = await read({});
    expect(all).toMatchObject({ currency, nextCursor: null });
    expect(all.items.map((row) => [row.kind, row.amountMinor])).toEqual([
      ['credit-used', -300n],
      // One instant: the higher id first.
      ['credit-from-invite', 700n],
      ['coupon-used', -500n],
      ['coupon-used', -500n],
      ['credit-added', 200n],
    ]);
    const orders = all.items.flatMap(({ orderId }) => (orderId === null ? [] : [orderId]));
    // Never the order of the friend whose invite was rewarded.
    expect(new Set(orders)).toEqual(new Set([...paid, spentOn]));
    expect(orders).not.toContain(unpaid);

    // Page by page the list is the same, also between rows of one instant.
    const paged: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof read>> = await read({
        limit: 2,
        ...(cursor === null ? {} : { cursor }),
      });
      paged.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(paged).toEqual(all.items);

    // A wallet that is off has no rows; one that cannot be read fails the list.
    walletFails = 'wallet.disabled';
    expect((await read({})).items.map(({ kind }) => kind)).toEqual(['coupon-used', 'coupon-used']);
    walletFails = 'wallet.unavailable';
    expect(await view.execute(customer, {})).toMatchObject({
      error: { code: 'promotions.unavailable' },
    });
    walletFails = null;
    for (const input of [{ limit: 0 }, { limit: 51 }, { cursor: 'x' }, { cursor: 7 }]) {
      expect(await view.execute(customer, input)).toMatchObject({
        error: { code: 'validation.failed' },
      });
    }
    expect(await view.execute(admin, {})).toMatchObject({ error: { code: 'access.denied' } });
    expect(await view.execute(seller, {})).toMatchObject({ error: { code: 'access.denied' } });
  });

  it('backs the per-customer first-order rule and the codes with constraints', async () => {
    const customer = ids.next<'Account'>();
    const firstOrder = { key: 'first-order', kind: 'FIRST_ORDER', customer, month: '2026-10' };
    expect(await state(rawRow(firstOrder))).toBe('allowed');
    // A second live first-order discount of the same customer, on another order.
    expect(await state(rawRow(firstOrder))).toBe(UNIQUE);
    expect(await state(rawRow({ ...firstOrder, customer: ids.next<'Account'>() }))).toBe('allowed');
    // A code hash only on a stored promotion's row.
    expect(
      await state(
        rawRow({
          key: 'free-shipping:city',
          kind: 'FREE_SHIPPING',
          customer,
          codeHash: 'a'.repeat(64),
        }),
      ),
    ).toBe(CHECK);
    // A head row has no money, and only a cancellation's head row lacks the customer.
    expect(await state(rawRow({ key: 'order', kind: 'ORDER', customer }))).toBe(CHECK);
    expect(
      await state(
        owner.query(
          `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key, kind,
             customer_account_id, currency, amount_minor, seller_share_minor, platform_share_minor,
             status, reserved_at)
           VALUES (gen_random_uuid(), $1, 'default', $2, 'order', 'ORDER', NULL, NULL, 0, 0, 0,
             'RESERVED', now())`,
          [market.marketId, ids.next<'Order'>()],
        ),
      ),
    ).toBe(CHECK);
    // A RESERVED row released keeps no confirmation instant.
    const [held] = await rows(
      `SELECT id FROM promotions.redemptions
        WHERE market_id = $1 AND customer_account_id = $2 AND status = 'RESERVED' LIMIT 1`,
      [market.marketId, customer],
    );
    expect(
      await state(
        owner.query(
          `UPDATE promotions.redemptions SET status = 'RELEASED', release_reason = 'ORDER_CANCELLED',
             released_at = now(), confirmed_at = now() WHERE id = $1`,
          [held!.id],
        ),
      ),
    ).toBe(RESTRICT);
  });

  it('gives back a paid order cancelled at the same moment as its payment is recorded', async () => {
    const productId = ids.next<'Product'>();
    const promotion = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Paid and cancelled',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    for (let round = 0; round < 3; round += 1) {
      const o = await pricedOrder(request(productId, 5000n, 1, { testMode: false }));
      expect(await o.redeem()).toEqual({ ok: true, value: { outcome: 'redeemed' } });
      await Promise.all([
        make(ConfirmRedemptions).execute(system, { delivery: delivery(), orderId: o.orderId }),
        make(ReleaseCancelledRedemptions).execute(system, {
          delivery: delivery(),
          orderId: o.orderId,
        }),
      ]);
      const left = await rows(
        `SELECT status FROM promotions.redemptions WHERE market_id = $1 AND order_id = $2`,
        [market.marketId, o.orderId],
      );
      expect(left.map((r) => r.status)).toEqual(['RELEASED', 'RELEASED']);
    }
    expect(await usage(promotion.id)).toEqual({ uses_count: 0, spent: '0' });
  });

  it('never leaves a discount held when the cancellation races the redemption', async () => {
    const productId = ids.next<'Product'>();
    const promotion = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Raced cancellation',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    for (let round = 0; round < 3; round += 1) {
      const o = await pricedOrder(request(productId, 5000n, 1, { testMode: false }));
      const [redeemed] = await Promise.all([
        o.redeem(),
        make(ReleaseCancelledRedemptions).execute(system, {
          delivery: delivery(),
          orderId: o.orderId,
        }),
      ]);
      // Either order of arrival ends with nothing held.
      if (!redeemed.ok) {
        expect(redeemed.error).toEqual({ code: 'promotions.redemption-released' });
      }
      const held = await rows(
        `SELECT count(*)::int AS n FROM promotions.redemptions
          WHERE market_id = $1 AND order_id = $2 AND status <> 'RELEASED'`,
        [market.marketId, o.orderId],
      );
      expect(held[0]).toEqual({ n: 0 });
      // A later redemption of the cancelled order is refused.
      expect(await o.redeem()).toEqual({
        ok: false,
        error: { code: 'promotions.redemption-released' },
      });
    }
    expect(await usage(promotion.id)).toEqual({ uses_count: 0, spent: '0' });
  });

  it('counts a promotion that was stored without its usage row', async () => {
    const productId = ids.next<'Product'>();
    const source = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Source',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [ids.next<'Product'>()],
      }),
    );
    // A copy written outside the repository: its promotion and target rows, no usage row.
    const copy = ids.next<'Promotion'>();
    await owner.query(
      `INSERT INTO promotions.promotions
         SELECT (jsonb_populate_record(p, jsonb_build_object('id', $2::uuid, 'name', 'Copy'))).*
           FROM promotions.promotions p WHERE market_id = $1 AND id = $3`,
      [market.marketId, copy, source.id],
    );
    await owner.query(
      `INSERT INTO promotions.promotion_targets
         SELECT (jsonb_populate_record(t, jsonb_build_object('promotion_id', $2::uuid, 'value', $4::text))).*
           FROM promotions.promotion_targets t WHERE market_id = $1 AND promotion_id = $3`,
      [market.marketId, copy, source.id, productId],
    );
    expect(await usage(copy)).toBeUndefined();
    const orders = await Promise.all(
      [0, 1].map(() => pricedOrder(request(productId, 5000n, 1, { testMode: false }))),
    );
    for (const o of orders) expect(o.quoted.totals.goodsDiscount).toBe(500n);
    const results = await Promise.all(orders.map((o) => o.redeem()));
    expect(results).toEqual([
      { ok: true, value: { outcome: 'redeemed' } },
      { ok: true, value: { outcome: 'redeemed' } },
    ]);
    expect(await usage(copy)).toEqual({ uses_count: 2, spent: '1000' });
  });

  it('guards the uses of a code in the database too: one per order, and only forward', async () => {
    const { promotionId, hash } = await codeFor({ maxUses: 2 });
    const orderId = ids.next<'Order'>();
    const insert = (over: Record<string, unknown> = {}) => {
      const row = {
        market_id: market.marketId,
        tenant_id: 'default',
        order_id: orderId,
        code_hash: hash,
        customer_account_id: ids.next<'Account'>(),
        status: 'RESERVED',
        reserved_at: '2026-10-25T10:00:00Z',
        ...over,
      };
      const keys = Object.keys(row);
      return state(
        sql.query(
          `INSERT INTO promotions.promotion_code_uses (${keys.join(', ')})
           VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        ),
      );
    };
    const set = (change: string, client = sql) =>
      state(
        client.query(
          `UPDATE promotions.promotion_code_uses SET ${change} WHERE market_id = $1 AND order_id = $2`,
          [market.marketId, orderId],
        ),
      );
    expect(await insert({ status: 'CONFIRMED', confirmed_at: '2026-10-25T10:00:00Z' })).toBe(
      RESTRICT,
    );
    expect(await insert({ code_hash: 'f'.repeat(64) })).toBe('23503');
    expect(await insert({ tenant_id: 'Bad Tenant' })).toBe(CHECK);
    expect(await insert()).toBe('allowed');
    // One code per order, so never a second use, of this code or another.
    expect(await insert()).toBe(UNIQUE);
    expect(await set(`status = 'CONFIRMED'`)).toBe(CHECK);
    expect(await set(`status = 'RELEASED', released_at = '2026-10-25T09:00:00Z'`)).toBe(CHECK);
    expect(await set(`customer_account_id = order_id`)).toBe(NO_PRIVILEGE);
    expect(
      await set(
        `customer_account_id = order_id, status = 'CONFIRMED', confirmed_at = '2026-10-25T11:00:00Z'`,
        owner,
      ),
    ).toBe(RESTRICT);
    expect(await set(`status = 'CONFIRMED', confirmed_at = '2026-10-25T11:00:00Z'`)).toBe(
      'allowed',
    );
    expect(await set(`status = 'RESERVED', confirmed_at = NULL`)).toBe(RESTRICT);
    expect(await set(`status = 'RELEASED', released_at = '2026-10-25T12:00:00Z'`)).toBe('allowed');
    expect(await set(`status = 'RESERVED', confirmed_at = NULL, released_at = NULL`)).toBe(
      RESTRICT,
    );
    for (const [client, answer] of [
      [sql, NO_PRIVILEGE],
      [owner, RESTRICT],
    ] as const) {
      expect(
        await state(
          client.query(`DELETE FROM promotions.promotion_code_uses WHERE order_id = $1`, [orderId]),
        ),
      ).toBe(answer);
    }
    // The usage counters never go below zero.
    expect(
      await state(
        sql.query(
          `UPDATE promotions.promotion_usage SET uses_count = uses_count - 1
            WHERE market_id = $1 AND promotion_id = $2`,
          [market.marketId, promotionId],
        ),
      ),
    ).toBe(CHECK);
  });

  it('keeps what a discount took per seller with its redemption, written once', async () => {
    const productId = ids.next<'Product'>();
    const p = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Parts',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    const taken = await pricedOrder(request(productId, 5000n, 2, { testMode: false }));
    expect(await taken.redeem()).toEqual({ ok: true, value: { outcome: 'redeemed' } });
    const parts = () =>
      rows(
        `SELECT promotion_key, seller_id, on_delivery, currency, amount_minor::text AS amount,
                seller_share_minor::text AS seller, platform_share_minor::text AS platform,
                tenant_id
           FROM promotions.redemption_seller_shares WHERE market_id = $1 AND order_id = $2`,
        [market.marketId, taken.orderId],
      );
    const written = [
      {
        promotion_key: p.id,
        seller_id: sellerId,
        on_delivery: false,
        currency,
        amount: '1000',
        seller: '1000',
        platform: '0',
        tenant_id: market.tenantId,
      },
    ];
    expect(await parts()).toEqual(written);

    const insert = (key: string, shop: string, amount: number, own: number, platform: number) =>
      state(
        sql.query(
          `INSERT INTO promotions.redemption_seller_shares
             (market_id, order_id, promotion_key, seller_id, tenant_id, on_delivery, currency,
              amount_minor, seller_share_minor, platform_share_minor, recorded_at)
           VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, $9, now())`,
          [
            market.marketId,
            taken.orderId,
            key,
            shop,
            market.tenantId,
            currency,
            amount,
            own,
            platform,
          ],
        ),
      );
    // One row per discount and seller, of a redemption that exists, whose shares add up.
    expect(await insert(p.id, sellerId, 5, 5, 0)).toBe(UNIQUE);
    expect(await insert(ids.next<'Promotion'>(), sellerId, 5, 5, 0)).toBe('23503');
    expect(await insert(p.id, ids.next<'Seller'>(), 5, 3, 1)).toBe(CHECK);
    expect(await insert(p.id, ids.next<'Seller'>(), 0, 0, 0)).toBe(CHECK);
    expect(await insert('order', ids.next<'Seller'>(), 5, 5, 0)).toBe(CHECK);

    const update = `UPDATE promotions.redemption_seller_shares SET recorded_at = now() WHERE order_id = $1`;
    const remove = `DELETE FROM promotions.redemption_seller_shares WHERE order_id = $1`;
    for (const statement of [update, remove]) {
      expect(await state(sql.query(statement, [taken.orderId]))).toBe(NO_PRIVILEGE);
      expect(await state(owner.query(statement, [taken.orderId]))).toBe(RESTRICT);
    }
    expect(await state(owner.query('TRUNCATE promotions.redemption_seller_shares'))).toBe(RESTRICT);
    expect(await parts()).toEqual(written);
  });

  it('answers reporting the paid orders, what each discount took, and what runs now (marketing plan PR 0.8)', async () => {
    const reader = new PrismaDiscountUseReader(db.service);
    const reading = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
      const read = await db.unitOfWork.run(target, async () => ok(await work()), {
        readOnly: true,
      });
      if (!read.ok) throw new Error('unit failed');
      return read.value;
    };
    // A time of its own, so other tests' orders are outside the window.
    clock.advance(Temporal.Duration.from({ minutes: 317 }));
    const productId = ids.next<'Product'>();
    const p = await created(
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Reported',
        funding: 'SELLER',
        startsAt: startsAt(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      }),
    );
    const order = async () => {
      const o = await pricedOrder(request(productId, 5000n, 1, { testMode: false }));
      expect((await o.redeem()).ok).toBe(true);
      return o.orderId;
    };
    const pay = (orderId: Id<'Order'>) =>
      make(ConfirmRedemptions).execute(system, { delivery: delivery(), orderId });
    const from = clock.now();
    const [kept, cancelled, unpaid] = [await order(), await order(), await order()];
    await pay(kept);
    await pay(cancelled);
    const paidAt = clock.now();
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const cancelledAt = clock.now();
    const orders = async (since: Temporal.Instant | null, to: Temporal.Instant, limit = 100) => {
      const found: string[] = [];
      let after: Id<'Order'> | null = null;
      do {
        const cursor: Id<'Order'> | null = after;
        const read: DiscountedOrdersPage = await reading(() =>
          reader.discountedOrders(market, { from: since, to }, cursor, limit),
        );
        expect(read.orderIds.length).toBeLessThanOrEqual(limit);
        found.push(...read.orderIds);
        after = read.next as Id<'Order'> | null;
      } while (after !== null);
      return found;
    };
    expect(await orders(from, cancelledAt)).toEqual([kept, cancelled].sort());
    expect(await orders(from, cancelledAt, 1)).toEqual([kept, cancelled].sort());
    const released = await make(ReleaseCancelledRedemptions).execute(system, {
      delivery: delivery(),
      orderId: cancelled,
    });
    expect(released.ok).toBe(true);
    // A cancellation brings the order back into the window it happened in, that order alone.
    const end = cancelledAt.add({ minutes: 1 });
    expect(await orders(cancelledAt, end)).toEqual([cancelled]);
    expect(await orders(null, end)).toEqual(expect.arrayContaining([kept, cancelled]));
    expect(await orders(null, end)).not.toContain(unpaid);

    // A use from before the sellers were recorded: a paid row without its parts.
    const old = ids.next<'Order'>();
    await owner.query(
      `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key, kind,
         customer_account_id, currency, amount_minor, seller_share_minor, platform_share_minor,
         budget_month, status, reserved_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'first-order', 'FIRST_ORDER', gen_random_uuid(), $4,
         700, 0, 700, '2026-10', 'RESERVED', $5)`,
      [market.marketId, market.tenantId, old, currency, from.toString()],
    );
    await owner.query(
      `UPDATE promotions.redemptions SET status = 'CONFIRMED', confirmed_at = $2 WHERE order_id = $1`,
      [old, paidAt.toString()],
    );
    const uses = await reading(() => reader.usesOf(market, [kept, cancelled, unpaid, old]));
    const taken = { amount: 500n, sellerShare: 500n, platformShare: 0n };
    const own = {
      key: p.id,
      kind: 'PROMOTION',
      ownerSellerId: sellerId,
      onDelivery: false,
      currency,
      ...taken,
      confirmedAt: paidAt,
      sellers: [{ sellerId, onDelivery: false, ...taken }],
    };
    expect(uses).toEqual(
      [
        { ...own, orderId: kept, released: false },
        { ...own, orderId: cancelled, released: true },
        {
          ...own,
          orderId: old,
          key: 'first-order',
          kind: 'FIRST_ORDER',
          ownerSellerId: null,
          amount: 700n,
          sellerShare: 0n,
          platformShare: 700n,
          released: false,
          sellers: null,
        },
      ].sort((a, b) => (a.orderId < b.orderId ? -1 : 1)),
    );
    const other = marketOf(code === 'AU' ? 'ZZ' : 'AU');
    expect(await reading(() => reader.usesOf(other, [kept]), other)).toEqual([]);

    const live = await reading(() => reader.liveDiscounts(market, clock.now()));
    expect(live.find((one) => one.id === p.id)).toMatchObject({
      type: 'SELLER_SALE',
      name: 'Reported',
      funding: 'SELLER',
      ownerSellerId: sellerId,
      endsAt: null,
      spentMinor: 1_000n,
    });
    const before = await reading(() =>
      reader.liveDiscounts(market, clock.now().subtract({ hours: 24 * 30 })),
    );
    expect(before.map((one) => one.id)).not.toContain(p.id);

    // The open reviews, against the queue's own summary. One snapshot: the queue is the Market's, so
    // another spec file may open one meanwhile.
    const counts = await db.unitOfWork.run(
      market,
      async () =>
        ok({
          all: await reader.openReviews(market, Temporal.Instant.from('2100-01-01T00:00:00Z')),
          none: await reader.openReviews(market, Temporal.Instant.from('2000-01-01T00:00:00Z')),
          open: (await deps.reviews.openSummary(market)).count,
        }),
      { isolation: 'serializable' },
    );
    if (!counts.ok) throw new Error('unit failed');
    const { all, none, open } = counts.value;
    expect([all.count, all.overdue, none.count, none.overdue]).toEqual([open, open, open, 0]);
  });
});
