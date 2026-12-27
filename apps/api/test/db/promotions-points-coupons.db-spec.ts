import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PromotionsPolicy } from '../../src/modules/promotions/application/ports/promotions-policy';
import type { PromotionsDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { MakePointsCoupon } from '../../src/modules/promotions/application/use-cases/make-points-coupon.use-case';
import { PausePromotion } from '../../src/modules/promotions/application/use-cases/pause-promotion.use-case';
import { ResumePromotion } from '../../src/modules/promotions/application/use-cases/resume-promotion.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { quote } from '../../src/modules/promotions/application/quote-flow';
import {
  redeem,
  settleRedemptions,
} from '../../src/modules/promotions/application/redemption-flow';
import { couponReference } from '../../src/modules/promotions/domain/coupon';
import { summaryOf } from '../../src/modules/promotions/domain/redemption';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaCouponFiguresReader } from '../../src/modules/promotions/infrastructure/prisma-coupon-figures.reader';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaRedemptionRepository } from '../../src/modules/promotions/infrastructure/prisma-redemption.repository';
import { PrismaReviewQueueRepository } from '../../src/modules/promotions/infrastructure/prisma-review-queue.repository';
import {
  PrismaFirstOrderSettingsRepository,
  PrismaFreeShippingModeRepository,
  PrismaShippingThresholdRepository,
} from '../../src/modules/promotions/infrastructure/prisma-settings.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  everyTaxTopicOpen,
  FakeFlashSales,
  FakePriceHistory,
  FakeProductNames,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeSellerCommission,
  FakeStepUp,
  phase3Fakes,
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
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Coupons made from points on the real stores in both Market fixtures: calls at once, the one promotion
// the platform keeps for them, what the database refuses for every role, and one whole order with a
// free delivery. Other files share the Market, so every test looks only at its own customers.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const UNIQUE = '23505';
const RESTRICT = '23001';
const NO_PRIVILEGE = '42501';

describe.each(TEST_MARKETS)('coupons made from points in market %s (database)', (code) => {
  const market = marketOf(code);
  const real = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const { currency } = real.settings(market)!;
  // The tax ruling is open in one fixture, and one sells no rewards for points.
  const policy: PromotionsPolicy = {
    openTopics: everyTaxTopicOpen,
    settings: (of) => {
      const own = real.settings(of);
      return own === null
        ? null
        : {
            ...own,
            pointsRewardMaxMinor: 2000n,
          };
    },
  };
  const clock = new FixedClock(Temporal.Instant.from('2026-10-25T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'points-db-system-1');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'points-db-admin-1',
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
    deps = {
      unitOfWork: db.unitOfWork,
      promotions: new PrismaPromotionRepository(db.service),
      optIns: new PrismaOptInRepository(db.service),
      reviews: new PrismaReviewQueueRepository(db.service),
      settings: new PrismaMarketSettingRepository(db.service),
      firstOrder: new PrismaFirstOrderSettingsRepository(db.service),
      thresholds: new PrismaShippingThresholdRepository(db.service),
      freeShipping: new PrismaFreeShippingModeRepository(db.service),
      policy,
      batchCodes: new PrismaBatchCodeRepository(db.service),
      codeCrypto: new CryptoBatchCodeCrypto(TEST_CODE_PEPPER),
      flashSales: new FakeFlashSales(),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      coupons: new PrismaCouponRepository(db.service),
      redemptions: new PrismaRedemptionRepository(db.service),
      stepUp: new FakeStepUp(() => clock.now()),
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    };
    const on = await new SetPromotionsStatus(gate, deps).execute(admin, { status: 'active' });
    expect(on.ok).toBe(true);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const state = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const make = async (
    accountId: Id<'Account'>,
    redemptionId: string,
    gift: Parameters<MakePointsCoupon['execute']>[1]['gift'],
  ) => {
    const made = await new MakePointsCoupon(gate, deps).execute(system, {
      redemptionId,
      accountId,
      currency,
      gift,
      days: 30,
      requestedAt: clock.now(),
    });
    if (!made.ok || made.value.outcome !== 'made') throw new Error(JSON.stringify(made));
    return made.value.couponId;
  };
  const AMOUNT = { kind: 'AMOUNT', amountMinor: 1500n, minSpendMinor: 4000n } as const;
  const DELIVERY = { kind: 'FREE_DELIVERY', minSpendMinor: 0n } as const;
  const carriers = async () =>
    (
      await sql.query<{ id: string }>(
        `SELECT id FROM promotions.promotions
          WHERE market_id = $1 AND system_purpose = 'POINTS_REWARD'`,
        [code],
      )
    ).rows.map((row) => row.id);

  it('makes one coupon per redemption and one promotion for all, when they come at once', async () => {
    const buyer = ids.next<'Account'>();
    const [first, second] = [ids.next<'LoyaltyRedemption'>(), ids.next<'LoyaltyRedemption'>()];
    const all = await Promise.all(
      [first, second, first, second, first].map((key) => make(buyer, key, AMOUNT)),
    );
    expect(new Set(all).size).toBe(2);
    expect(all[2]).toBe(all[0]);
    expect(await carriers()).toHaveLength(1);
    const stored = await sql.query(
      `SELECT source, amount_minor, min_spend_minor, free_delivery
         FROM promotions.promotion_coupon_grants WHERE customer_account_id = $1`,
      [buyer],
    );
    const row = {
      source: 'POINTS',
      amount_minor: '1500',
      min_spend_minor: '4000',
      free_delivery: false,
    };
    expect(stored.rows).toEqual([row, row]);
  });

  it('pays one delivery of an order, and comes back when the order is cancelled', async () => {
    const buyer = ids.next<'Account'>();
    const couponId = await make(buyer, ids.next<'LoyaltyRedemption'>(), DELIVERY);
    const sellers = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const request = {
      lines: sellers.map((sellerId, index) => ({
        id: `l${index}`,
        sellerId,
        productId: ids.next<'Product'>(),
        unitPrice: money(1000n, currency),
        quantity: 1,
      })),
      shipping: sellers.map((sellerId, index) => ({
        id: `s${index}`,
        sellerId,
        zoneCode: 'Z1',
        amount: money(index === 0 ? 700n : 900n, currency),
      })),
      code: couponReference(couponId),
      isFirstOrder: false,
      customerAccountId: buyer,
      testMode: false,
      orderCommission: money(0n, currency),
    };
    const place = async (orderId: Id<'Order'>) => {
      const priced = await quote(deps, system, request, false);
      if (!priced.ok) throw new Error(JSON.stringify(priced.error));
      const redeemed = await redeem(deps, system, {
        orderId,
        customerAccountId: buyer,
        request,
        expected: summaryOf(priced.value),
      });
      return { refusal: priced.value.codeRefusal, redeemed, summary: summaryOf(priced.value) };
    };
    const order = ids.next<'Order'>();
    const placed = await place(order);
    expect(placed).toMatchObject({ refusal: null, redeemed: ok({ outcome: 'redeemed' }) });
    expect(placed.summary.shipping).toMatchObject([{ shippingId: 's1', discount: 900n }]);
    // Its one use is taken: a second order gets nothing for it.
    expect((await place(ids.next<'Order'>())).refusal).not.toBeNull();
    await settleRedemptions(deps, system, { orderId: order, outcome: 'cancelled' });
    const paidOrder = ids.next<'Order'>();
    expect((await place(paidOrder)).refusal).toBeNull();

    // Marketing cost: nothing while the order waits for its payment, then once, as a reward taken with
    // points and never as a coupon. A time of its own, because other files share the Market.
    const paidAt = Temporal.Instant.from('2033-03-05T00:00:00Z');
    const cost = async () => {
      const read = await db.unitOfWork.run(market, async () =>
        ok(
          await deps.redemptions.discountCost(market, currency, {
            from: paidAt,
            to: paidAt.add({ hours: 1 }),
          }),
        ),
      );
      if (!read.ok) throw new Error('the unit failed');
      return read.value;
    };
    const none = { uses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n };
    expect((await cost()).points).toEqual(none);
    const later = { ...deps, clock: new FixedClock(paidAt) };
    for (const outcome of ['confirmed', 'nothing']) {
      expect(
        await settleRedemptions(later, system, { orderId: paidOrder, outcome: 'paid' }),
      ).toEqual(ok({ outcome }));
    }
    expect(await cost()).toMatchObject({
      points: { uses: 1, amount: 900n, platformShare: 900n, sellerShare: 0n },
      codes: { ...none, publicUses: 0 },
    });
    const [carrier] = await carriers();
    const kinds = await db.unitOfWork.run(market, async () =>
      ok(await new PrismaCouponFiguresReader(db.service).codeKinds(market, [carrier as never])),
    );
    expect(kinds.ok && [...kinds.value]).toEqual([[carrier, 'points']]);
  });

  it('can be paused by an admin, which refuses new ones, and resumed', async () => {
    const buyer = ids.next<'Account'>();
    await make(buyer, ids.next<'LoyaltyRedemption'>(), DELIVERY);
    const [promotionId] = await carriers();
    const change = async (type: typeof PausePromotion | typeof ResumePromotion) => {
      const done = await new type(gate, deps).execute(admin, { promotionId: promotionId! });
      expect(done.ok).toBe(true);
    };
    await change(PausePromotion);
    await expect(make(buyer, ids.next<'LoyaltyRedemption'>(), AMOUNT)).rejects.toThrow('refused');
    await change(ResumePromotion);
    expect(await make(buyer, ids.next<'LoyaltyRedemption'>(), AMOUNT)).toBeTruthy();
  });

  it('keeps what the promotion is for and what a coupon gives as they were made', async () => {
    const couponId = await make(ids.next(), ids.next<'LoyaltyRedemption'>(), DELIVERY);
    const [carrier] = await carriers();
    const promotion = (set: string) =>
      `UPDATE promotions.promotions SET ${set} WHERE id = '${carrier}'`;
    const grant = (set: string) =>
      `UPDATE promotions.promotion_coupon_grants SET ${set} WHERE id = '${couponId}'`;
    for (const change of [promotion('system_purpose = NULL'), grant('free_delivery = false')]) {
      expect(await state(sql.query(change))).toBe(NO_PRIVILEGE);
    }
    for (const change of [
      promotion('system_purpose = NULL'),
      promotion("system_purpose = 'OTHER'"),
      // Nobody asked for it, so nobody can approve it.
      promotion("status = 'PENDING_APPROVAL'"),
      promotion("type = 'CART_CODE'"),
      promotion("status = 'REJECTED'"),
      promotion('test_mode = true'),
      promotion("ends_at = '2030-01-01Z'"),
      promotion('created_by_account_id = gen_random_uuid()'),
    ]) {
      expect([change, await state(owner.query(change))]).toEqual([change, CHECK]);
    }
    // A coupon never changes, for the owner of the tables either.
    expect(await state(owner.query(grant('free_delivery = false')))).toBe(RESTRICT);
    // A second row like the stored one, but for these values.
    const copy = (table: string, id: string | undefined, values: object) =>
      state(
        owner.query(
          `INSERT INTO promotions.${table}
           SELECT (jsonb_populate_record(t, $1::jsonb)).* FROM promotions.${table} t WHERE id = $2`,
          [JSON.stringify({ id: ids.next(), ...values }), id],
        ),
      );
    for (const values of [
      { amount_minor: 5 },
      { cap_minor: 5 },
      { min_spend_minor: 0 },
      { free_delivery: false },
    ]) {
      expect([values, await copy('promotion_coupon_grants', couponId, values)]).toEqual([
        values,
        CHECK,
      ]);
    }
    expect(await copy('promotions', carrier, {})).toBe(UNIQUE);
    // Without the purpose the old rules hold: somebody made it, with a budget.
    const admins = { system_purpose: null, budget_minor: 5, created_by_account_id: ids.next() };
    for (const missing of [{ budget_minor: null }, { created_by_account_id: null }]) {
      expect(await copy('promotions', carrier, { ...admins, ...missing })).toBe(CHECK);
    }
  });
});
