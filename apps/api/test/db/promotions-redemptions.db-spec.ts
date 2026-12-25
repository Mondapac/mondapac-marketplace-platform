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
import { CreateOwnPromotion } from '../../src/modules/promotions/application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { GenerateBatchCodes } from '../../src/modules/promotions/application/use-cases/generate-batch-codes.use-case';
import { QuoteDiscounts } from '../../src/modules/promotions/application/use-cases/quote-discounts.use-case';
import { RedeemDiscounts } from '../../src/modules/promotions/application/use-cases/redeem-discounts.use-case';
import { ReleaseCancelledRedemptions } from '../../src/modules/promotions/application/use-cases/release-cancelled-redemptions.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { summaryOf } from '../../src/modules/promotions/domain/redemption';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaDiscountUseReader } from '../../src/modules/promotions/infrastructure/prisma-discount-use.reader';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaRedemptionRepository } from '../../src/modules/promotions/infrastructure/prisma-redemption.repository';
import { PrismaReferralRepository } from '../../src/modules/promotions/infrastructure/prisma-referral.repository';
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
  FakePriceHistory,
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
  const rules = markets.get(market.marketId).promotions!;
  const policy = new ConfigPromotionsPolicy(markets);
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
      (await listLive(...args)).filter((record) => authors.includes(record.createdByAccountId));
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
      sellerCommission: new FakeSellerCommission(),
      sellerCatalogue: new FakeSellerCatalogue(),
      ...phase3Fakes(),
      credits: new PrismaCreditRepository(db.service),
      referrals: new PrismaReferralRepository(db.service),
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
        testMode: !rules.gstRulingConfirmed,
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
        testMode: !rules.gstRulingConfirmed,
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
    const { code: card, hash } = await codeFor({ maxUses: 5, maxUsesPerAccount: 2 });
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
