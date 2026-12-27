import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CouponListDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { ApproveApologyCoupon } from '../../src/modules/promotions/application/use-cases/approve-apology-coupon.use-case';
import { CancelCoupon } from '../../src/modules/promotions/application/use-cases/cancel-coupon.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { DeclineApologyCoupon } from '../../src/modules/promotions/application/use-cases/decline-apology-coupon.use-case';
import { ForgetCouponOwner } from '../../src/modules/promotions/application/use-cases/forget-coupon-owner.use-case';
import { GenerateBatchCodes } from '../../src/modules/promotions/application/use-cases/generate-batch-codes.use-case';
import { GiveApologyCoupon } from '../../src/modules/promotions/application/use-cases/give-apology-coupon.use-case';
import { GrantCoupon } from '../../src/modules/promotions/application/use-cases/grant-coupon.use-case';
import { ListAdminCoupons } from '../../src/modules/promotions/application/use-cases/list-admin-coupons.use-case';
import { ListPendingApologyCoupons } from '../../src/modules/promotions/application/use-cases/list-pending-apology-coupons.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { ViewApologyCouponOptions } from '../../src/modules/promotions/application/use-cases/view-apology-coupon-options.use-case';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaApologyRepository } from '../../src/modules/promotions/infrastructure/prisma-apology.repository';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaCouponListReader } from '../../src/modules/promotions/infrastructure/prisma-coupon-list.reader';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaGiftCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-gift-coupon.repository';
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
import { ExceljsSheetWriter } from '../../src/platform/list-export/exceljs-sheet-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeProductNames,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeSellerCommission,
  FakeStepUp,
  phase3Fakes,
  withRoomyGiftLimits,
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

// Marketing phase 1, PR 1.4 on the real stores in both Market fixtures: the limits of an apology
// when admins race, what the database itself refuses for every role, and the queries of the admin
// list of coupons. Rows are never deleted and other files share the Market, so every test makes its
// own admins, customers, orders and promotions, and looks only at them.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';

describe.each(TEST_MARKETS)('apologies and the coupon list in market %s (database)', (code) => {
  const market = marketOf(code);
  const taxAnswered = taxAnsweredIn(market.marketId);
  // The limits of a gift have their own file (promotions-gift-coupons.db-spec.ts).
  const policy = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  const settings = policy.settings(market)!;
  const { perOrderMinor, monthlyPerStaffMinor } = settings.apologyLimits!;
  const clock = new FixedClock(Temporal.Instant.from('2026-10-25T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'apology-db-system-1');
  const newAdmin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'apology-db-admin-1',
    );

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: CouponListDependencies;
  let stepUp: FakeStepUp;
  let orders: ReturnType<typeof phase3Fakes>['apologyOrders'];

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: promotionsRedemptionsTestDatabaseUrl() });
    sql = new Client({ connectionString: promotionsRedemptionsTestDatabaseUrl() });
    owner = new Client({ connectionString: promotionsRedemptionsOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    const phase3 = phase3Fakes();
    orders = phase3.apologyOrders;
    stepUp = new FakeStepUp(() => clock.now());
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
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3,
      apologies: new PrismaApologyRepository(db.service),
      gifts: new PrismaGiftCouponRepository(db.service),
      coupons: new PrismaCouponRepository(db.service),
      redemptions: new PrismaRedemptionRepository(db.service),
      stepUp,
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
      couponList: new PrismaCouponListReader(db.service),
      manageProbe: { execute: () => Promise.resolve({ ok: true }) },
      customerDataProbe: { execute: () => Promise.resolve({ ok: true }) },
      sheetWriter: new ExceljsSheetWriter(),
    };
    const on = await make(SetPromotionsStatus).execute(newAdmin(), { status: 'active' });
    expect(on.ok).toBe(true);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const make = <U>(type: new (g: typeof gate, d: CouponListDependencies) => U): U =>
    new type(gate, deps);
  const state = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const valueOf = async <T>(
    result: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>,
  ): Promise<T> => {
    const answer = await result;
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value;
  };
  const promotion = async (name = 'Sorry', extra: object = {}) =>
    (
      await valueOf(
        make(CreatePromotion).execute(newAdmin(), {
          type: 'BATCH_CODE',
          name,
          funding: 'PLATFORM',
          startsAt: clock.now().subtract({ hours: 24 }).toString(),
          budgetMinor: '100000',
          testMode: !taxAnswered,
          reward: { kind: 'FIXED', amountMinor: '10000' },
          ...extra,
        }),
      )
    ).id;
  const paidOrder = (customerAccountId = ids.next<'Account'>()) => {
    const orderId = ids.next<'Order'>();
    orders.orders.set(orderId, { customerAccountId, paid: true });
    return { orderId, customerAccountId };
  };
  /** Ids are in time order only from one millisecond to the next, and the lists sort by them. */
  const tick = () => clock.advance(Temporal.Duration.from({ seconds: 1 }));
  const wish = (
    promotionId: Id<'Promotion'>,
    order: ReturnType<typeof paidOrder>,
    amount: bigint,
  ) => {
    tick();
    return {
      ...order,
      promotionId,
      amountMinor: String(amount),
      reason: 'LATE_DELIVERY',
      note: 'Two days late',
      issueKey: `sorry:${ids.next<'Coupon'>()}`,
    };
  };
  const give = (admin: CallContext, ...args: Parameters<typeof wish>) =>
    valueOf(make(GiveApologyCoupon).execute(admin, wish(...args)));

  describe('the limits', () => {
    it('give one order its amount once when two admins race', async () => {
      const promotionId = await promotion();
      const order = paidOrder();
      const both = await Promise.all(
        [newAdmin(), newAdmin()].map((admin) => give(admin, promotionId, order, perOrderMinor)),
      );
      expect(both.map((one) => one.apology.status).sort()).toEqual(['GIVEN', 'PENDING']);
    });

    it('give one admin the month once when their own requests race over many orders', async () => {
      const promotionId = await promotion();
      const admin = newAdmin();
      const fits = Number(monthlyPerStaffMinor / perOrderMinor);
      const all = await Promise.all(
        Array.from({ length: fits + 2 }, () =>
          give(admin, promotionId, paidOrder(), perOrderMinor),
        ),
      );
      const over = all.filter((one) => one.apology.status === 'PENDING');
      expect(over).toHaveLength(2);
      expect(over.map((one) => one.apology.overLimit)).toEqual(['MONTH', 'MONTH']);
      const options = await valueOf(make(ViewApologyCouponOptions).execute(admin, {}));
      // The waiting ones count.
      expect(options.usedInMonthMinor).toBe(perOrderMinor * BigInt(fits + 2));
    });

    it('give one coupon for one key however often it is sent at once', async () => {
      const admin = newAdmin();
      const input = wish(await promotion(), paidOrder(), 100n);
      const same = await Promise.all(
        [0, 1, 2].map(() => valueOf(make(GiveApologyCoupon).execute(admin, input))),
      );
      expect(new Set(same.map((one) => one.coupon!.coupon.id)).size).toBe(1);
    });

    it('free the amount of a coupon that is cancelled before its use', async () => {
      const [admin, promotionId, order] = [newAdmin(), await promotion(), paidOrder()];
      const first = await give(admin, promotionId, order, perOrderMinor);
      await valueOf(make(CancelCoupon).execute(admin, { couponId: first.coupon!.coupon.id }));
      expect((await give(admin, promotionId, order, perOrderMinor)).apology.status).toBe('GIVEN');
      expect((await give(admin, promotionId, order, 1n)).apology.status).toBe('PENDING');
    });

    it('keep the amount of a coupon that a checkout takes while it is cancelled', async () => {
      const [admin, promotionId, order] = [newAdmin(), await promotion(), paidOrder()];
      const { coupon } = (await give(admin, promotionId, order, perOrderMinor)).coupon!;
      let claimed = () => {};
      let finish = () => {};
      const isClaimed = new Promise<void>((resolve) => (claimed = resolve));
      const mayFinish = new Promise<void>((resolve) => (finish = resolve));
      const checkout = db.unitOfWork.run(market, async () => {
        const buyer = order.customerAccountId;
        const next = ids.next<'Order'>();
        await deps.redemptions.claimCode(market, coupon.codeHash, next, buyer, clock.now());
        claimed();
        await mayFinish;
        return ok(null);
      });
      await isClaimed;
      let isCancelled = false;
      const cancelling = valueOf(
        make(CancelCoupon).execute(admin, { couponId: coupon.id }),
      ).finally(() => (isCancelled = true));
      // The checkout is still open: the cancel waits for it, and then sees its use.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(isCancelled).toBe(false);
      finish();
      await checkout;
      expect(await cancelling).toMatchObject({ coupon: { cancelReason: 'ADMIN', uses: 1 } });
      expect((await give(admin, promotionId, order, 1n)).apology.status).toBe('PENDING');
    });
  });

  it('decides a waiting one once when an approval and a refusal race', async () => {
    const [asker, promotionId, order] = [newAdmin(), await promotion(), paidOrder()];
    const { apology } = await give(asker, promotionId, order, perOrderMinor + 1n);
    const apologyId = apology.id;
    stepUp.fresh = true;
    const results = await Promise.all([
      make(ApproveApologyCoupon).execute(newAdmin(), { apologyId }),
      make(DeclineApologyCoupon).execute(newAdmin(), { apologyId, reason: 'DUPLICATE' }),
    ]);
    stepUp.fresh = false;
    expect(results.filter((one) => one.ok)).toHaveLength(1);
    expect(results.find((one) => !one.ok)).toMatchObject({
      error: { code: 'promotions.apology-decided' },
    });
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM promotions.promotion_coupon_grants WHERE source_ref = $1`,
      [order.orderId],
    );
    expect(rows).toEqual([{ n: results[0].ok ? 1 : 0 }]);
  });

  it('closes the waiting ones and blanks the notes when the account is deleted', async () => {
    const [admin, promotionId, order] = [newAdmin(), await promotion(), paidOrder()];
    await give(admin, promotionId, order, 100n);
    const { apology } = await give(admin, promotionId, order, perOrderMinor);
    const isWaiting = async () =>
      (await valueOf(make(ListPendingApologyCoupons).execute(admin, {}))).items.some(
        (one) => one.apology.id === apology.id,
      );
    expect(await isWaiting()).toBe(true);
    expect(
      await make(ForgetCouponOwner).execute(system, { accountId: order.customerAccountId }),
    ).toEqual(ok({ coupons: 1 }));
    expect(await isWaiting()).toBe(false);
    const { rows } = await owner.query(
      `SELECT status, note FROM promotions.promotion_apologies WHERE order_id = $1 ORDER BY id`,
      [order.orderId],
    );
    expect(rows).toEqual([
      { status: 'GIVEN', note: null },
      { status: 'CLOSED', note: null },
    ]);
  });

  it('is kept as it was written by the database itself, for every role', async () => {
    const [admin, promotionId, order] = [newAdmin(), await promotion(), paidOrder()];
    const given = (await give(admin, promotionId, order, 100n)).apology;
    const waiting = (await give(admin, promotionId, order, perOrderMinor)).apology;
    const table = 'promotions.promotion_apologies';
    const change = (set: string, id: string, client = owner) =>
      state(client.query(`UPDATE ${table} SET ${set} WHERE id = $1`, [id]));
    for (const client of [sql, owner]) {
      expect(await change(`note = 'Another story'`, given.id, client)).toBe(RESTRICT);
      expect(
        await change(
          `status = 'DECLINED', decided_at = requested_at, decline_reason = 'OTHER',
           decided_by_account_id = gen_random_uuid(), coupon_id = NULL, over_limit = 'ORDER'`,
          given.id,
          owner,
        ),
      ).toBe(RESTRICT);
      // The admin who asked is never the one who decides.
      expect(
        await change(
          `status = 'DECLINED', decided_at = requested_at, decline_reason = 'OTHER',
           decided_by_account_id = requested_by_account_id`,
          waiting.id,
          client,
        ),
      ).toBe(CHECK);
      // Not with the coupon of another apology.
      expect(
        await change(
          `status = 'APPROVED', decided_at = requested_at, coupon_id = '${given.couponId}',
           decided_by_account_id = gen_random_uuid()`,
          waiting.id,
          client,
        ),
      ).toBe(RESTRICT);
    }
    expect(await change(`amount_minor = 1`, waiting.id)).toBe(RESTRICT);
    expect(await change(`amount_minor = 1`, waiting.id, sql)).toBe(NO_PRIVILEGE);
    expect(await state(sql.query(`DELETE FROM ${table}`))).toBe(NO_PRIVILEGE);
    expect(await state(owner.query(`DELETE FROM ${table} WHERE id = $1`, [given.id]))).toBe(
      RESTRICT,
    );
    const locks = 'promotions.promotion_apology_locks';
    expect(await state(owner.query(`DELETE FROM ${locks}`))).toBe(RESTRICT);
  });

  describe('the list of coupons', () => {
    const admin = newAdmin();
    const listed = (query: object) => valueOf(make(ListAdminCoupons).execute(admin, { query }));
    const idsOf = async (query: object) => (await listed(query)).items.map((row) => row.id);
    const gift = async (
      promotionId: Id<'Promotion'>,
      customerAccountId: Id<'Account'>,
      extra: object = {},
    ) => {
      tick();
      const issueKey = `gift:${ids.next<'Coupon'>()}`;
      const { coupon } = await valueOf(
        make(GrantCoupon).execute(admin, { promotionId, customerAccountId, issueKey, ...extra }),
      );
      return coupon!.coupon;
    };
    /** Takes `uses` uses of the coupon by orders that are not paid yet. */
    const use = async (codeHash: string, accountId: Id<'Account'>, uses: number) => {
      for (let n = 0; n < uses; n += 1) {
        const taken = await db.unitOfWork.run(market, async () =>
          ok(
            await deps.redemptions.claimCode(
              market,
              codeHash,
              ids.next<'Order'>(),
              accountId,
              clock.now(),
            ),
          ),
        );
        expect(taken).toEqual(ok(true));
      }
    };

    it('finds the personal coupons of a customer by their state, with one or many uses', async () => {
      const customer = ids.next<'Account'>();
      const promotionId = await promotion('Gifts');
      const fresh = await gift(promotionId, customer);
      const once = await gift(promotionId, customer);
      await use(once.codeHash, customer, 1);
      const half = await gift(promotionId, customer, { maxUses: 3 });
      await use(half.codeHash, customer, 2);
      const cancelled = await gift(promotionId, customer);
      await valueOf(make(CancelCoupon).execute(admin, { couponId: cancelled.id }));
      const mine = { customer, pageSize: '100' };
      expect(await idsOf(mine)).toEqual([cancelled.id, half.id, once.id, fresh.id]);
      expect(await idsOf({ ...mine, view: 'active' })).toEqual([half.id, fresh.id]);
      expect(await idsOf({ ...mine, view: 'used-up' })).toEqual([once.id]);
      expect(await idsOf({ ...mine, status: 'CANCELLED' })).toEqual([cancelled.id]);
      expect(await idsOf({ ...mine, view: 'expired' })).toEqual([]);
      expect(await idsOf({ ...mine, sort: 'uses' })).toEqual([
        half.id,
        once.id,
        cancelled.id,
        fresh.id,
      ]);
      expect(await idsOf({ ...mine, source: 'APOLOGY' })).toEqual([]);
      expect(await idsOf({ ...mine, q: 'gifts', source: 'GIFT' })).toHaveLength(4);
      expect((await listed({ customer, view: 'active', pageSize: '1' })).total).toBe(2);
    });

    it('counts the generated codes of a promotion apart from its personal coupons', async () => {
      const name = `Mixed ${ids.next<'Promotion'>()}`;
      const promotionId = await promotion(name);
      const personal = await gift(promotionId, ids.next<'Account'>());
      await valueOf(make(GenerateBatchCodes).execute(admin, { promotionId, count: 4, maxUses: 2 }));
      const { items, total } = await listed({ q: name });
      expect(total).toBe(2);
      expect(items.map((row) => [row.id, row.kind, row.maxUses, row.codes?.codes])).toEqual([
        [personal.id, 'PERSONAL', 1, undefined],
        [promotionId, 'CODES', 8, 4],
      ]);
    });
  });
});
