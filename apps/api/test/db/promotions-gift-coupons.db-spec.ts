import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CouponListDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { ApproveGiftCoupon } from '../../src/modules/promotions/application/use-cases/approve-gift-coupon.use-case';
import { ApprovePromotion } from '../../src/modules/promotions/application/use-cases/approve-promotion.use-case';
import { CancelCoupon } from '../../src/modules/promotions/application/use-cases/cancel-coupon.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { DeclinePromotion } from '../../src/modules/promotions/application/use-cases/decline-promotion.use-case';
import { EditPromotion } from '../../src/modules/promotions/application/use-cases/edit-promotion.use-case';
import { DeclineGiftCoupon } from '../../src/modules/promotions/application/use-cases/decline-gift-coupon.use-case';
import { ForgetCouponOwner } from '../../src/modules/promotions/application/use-cases/forget-coupon-owner.use-case';
import { GiveApologyCoupon } from '../../src/modules/promotions/application/use-cases/give-apology-coupon.use-case';
import { GrantCoupon } from '../../src/modules/promotions/application/use-cases/grant-coupon.use-case';
import { SetPromotionBudget } from '../../src/modules/promotions/application/use-cases/set-promotion-budget.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { ViewCouponOptions } from '../../src/modules/promotions/application/use-cases/view-coupon-options.use-case';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaApologyRepository } from '../../src/modules/promotions/infrastructure/prisma-apology.repository';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaCouponListReader } from '../../src/modules/promotions/infrastructure/prisma-coupon-list.reader';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaGiftCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-gift-coupon.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionApprovalRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion-approval.repository';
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
  everyTaxTopicOpen,
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeProductNames,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeSellerCommission,
  FakeStepUp,
  phase3Fakes,
  policyOf,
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

// The limits of a gift coupon on the real stores in both Market fixtures: when admins race, and what
// the database itself refuses for every role. Rows are never deleted and other files share the
// Market, so every test makes its own admins, customers and promotions, and looks only at them.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';

describe.each(TEST_MARKETS)('gift coupon limits in market %s (database)', (code) => {
  const market = marketOf(code);
  const taxAnswered = taxAnsweredIn(market.marketId);
  const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const settings = policy.settings(market)!;
  const { perCustomerMonthlyMinor: LIMIT, monthlyPerStaffMinor } = settings.giftLimits!;
  const clock = new FixedClock(Temporal.Instant.from('2026-10-25T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'gift-db-system-1');
  const newAdmin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'gift-db-admin-1',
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
      promotionApprovals: new PrismaPromotionApprovalRepository(db.service),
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
  const terms = (extra: object = {}) => ({
    type: 'BATCH_CODE',
    name: 'Gifts',
    funding: 'PLATFORM',
    startsAt: clock.now().subtract({ hours: 24 }).toString(),
    budgetMinor: '100000',
    testMode: !taxAnswered,
    reward: { kind: 'FIXED', amountMinor: '10000' },
    ...extra,
  });
  const waitingOf = (id: Id<'Promotion'>) =>
    db.unitOfWork.run(market, async () => ok(await deps.promotionApprovals.openOf(market, id)), {
      readOnly: true,
    });
  /** A promotion coupons can be given from; one above the limit was approved by a second admin. */
  const promotion = async (extra: object = {}) => {
    const { id } = await valueOf(make(CreatePromotion).execute(newAdmin(), terms(extra)));
    const waiting = await valueOf(waitingOf(id));
    if (waiting !== null) {
      stepUp.fresh = true;
      await valueOf(make(ApprovePromotion).execute(newAdmin(), { approvalId: waiting.id }));
    }
    return id;
  };
  const wish = (
    promotionId: Id<'Promotion'>,
    customerAccountId: Id<'Account'>,
    amount: bigint,
  ) => ({
    promotionId,
    customerAccountId,
    amountMinor: String(amount),
    note: 'A prize',
    issueKey: `gift:${ids.next<'Coupon'>()}`,
  });
  const give = (admin: CallContext, ...args: Parameters<typeof wish>) =>
    valueOf(make(GrantCoupon).execute(admin, wish(...args)));
  const statuses = (all: readonly { readonly gift: { readonly status: string } }[]) =>
    all.map((one) => one.gift.status).sort();

  it('gives one customer the month once when many admins race', async () => {
    const [promotionId, customer] = [await promotion(), ids.next<'Account'>()];
    const all = await Promise.all(
      [0, 1, 2].map(() => give(newAdmin(), promotionId, customer, LIMIT)),
    );
    expect(statuses(all)).toEqual(['GIVEN', 'PENDING', 'PENDING']);
  });

  it('gives one admin the month once when their gifts and apologies race', async () => {
    const [promotionId, admin] = [await promotion(), newAdmin()];
    const { perOrderMinor } = settings.apologyLimits!;
    const apologise = () => {
      const [orderId, customerAccountId] = [ids.next<'Order'>(), ids.next<'Account'>()];
      orders.orders.set(orderId, { customerAccountId, paid: true });
      return valueOf(
        make(GiveApologyCoupon).execute(admin, {
          orderId,
          customerAccountId,
          promotionId,
          amountMinor: String(perOrderMinor),
          reason: 'LATE_DELIVERY',
          issueKey: `sorry:${ids.next<'Coupon'>()}`,
        }),
      ).then((one) => ({ worth: perOrderMinor, status: one.apology.status }));
    };
    const present = () =>
      give(admin, promotionId, ids.next<'Account'>(), LIMIT).then((one) => ({
        worth: LIMIT,
        status: one.gift.status,
      }));
    const pairs = Number(monthlyPerStaffMinor / (perOrderMinor + LIMIT)) + 1;
    const all = await Promise.all(
      Array.from({ length: pairs }, () => [apologise(), present()]).flat(),
    );
    const sum = (rows: typeof all) => rows.reduce((total, one) => total + one.worth, 0n);
    const atOnce = all.filter((one) => one.status === 'GIVEN');
    expect(atOnce.length).toBeGreaterThan(0);
    expect(atOnce.length).toBeLessThan(all.length);
    expect(sum(atOnce)).toBeLessThanOrEqual(monthlyPerStaffMinor);
    // The waiting ones count.
    const options = await valueOf(make(ViewCouponOptions).execute(admin, {}));
    expect(options.usedInMonthMinor).toBe(sum(all));
  });

  it('gives one coupon for one key however often it is sent at once', async () => {
    const admin = newAdmin();
    const input = wish(await promotion(), ids.next<'Account'>(), 100n);
    const same = await Promise.all(
      [0, 1, 2].map(() => valueOf(make(GrantCoupon).execute(admin, input))),
    );
    expect(new Set(same.map((one) => one.coupon!.coupon.id)).size).toBe(1);
  });

  it('frees the amount of a coupon that is cancelled before its use', async () => {
    const [admin, promotionId, customer] = [newAdmin(), await promotion(), ids.next<'Account'>()];
    const first = await give(admin, promotionId, customer, LIMIT);
    await valueOf(make(CancelCoupon).execute(admin, { couponId: first.coupon!.coupon.id }));
    expect((await give(admin, promotionId, customer, LIMIT)).gift.status).toBe('GIVEN');
    expect((await give(admin, promotionId, customer, 1n)).gift.status).toBe('PENDING');
  });

  it('keeps the cap of a percentage on the coupon', async () => {
    const promotionId = await promotion({
      reward: { kind: 'PERCENT', bps: 1000 },
      capMinor: '400',
    });
    const { gift, coupon } = await valueOf(
      make(GrantCoupon).execute(newAdmin(), {
        promotionId,
        customerAccountId: ids.next<'Account'>(),
        maxUses: 2,
        issueKey: `gift:${ids.next<'Coupon'>()}`,
      }),
    );
    expect(gift).toMatchObject({ status: 'GIVEN', capMinor: 400n, valueMinor: 800n });
    const { rows } = await owner.query(
      `SELECT cap_minor, amount_minor FROM promotions.promotion_coupon_grants WHERE id = $1`,
      [coupon!.coupon.id],
    );
    expect(rows).toEqual([{ cap_minor: '400', amount_minor: null }]);
  });

  it('decides a waiting one once when an approval and a refusal race', async () => {
    const customer = ids.next<'Account'>();
    const { gift } = await give(newAdmin(), await promotion(), customer, LIMIT + 1n);
    stepUp.fresh = true;
    const results = await Promise.all([
      make(ApproveGiftCoupon).execute(newAdmin(), { giftId: gift.id }),
      make(DeclineGiftCoupon).execute(newAdmin(), { giftId: gift.id, reason: 'DUPLICATE' }),
    ]);
    stepUp.fresh = false;
    expect(results.filter((one) => one.ok)).toHaveLength(1);
    expect(results.find((one) => !one.ok)).toMatchObject({
      error: { code: 'promotions.gift-coupon-decided' },
    });
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM promotions.promotion_coupon_grants WHERE customer_account_id = $1`,
      [customer],
    );
    expect(rows).toEqual([{ n: results[0].ok ? 1 : 0 }]);
  });

  it('closes the waiting ones and blanks the notes when the account is deleted', async () => {
    const [admin, promotionId, customer] = [newAdmin(), await promotion(), ids.next<'Account'>()];
    await give(admin, promotionId, customer, 100n);
    await give(admin, promotionId, customer, LIMIT);
    expect(await make(ForgetCouponOwner).execute(system, { accountId: customer })).toEqual(
      ok({ coupons: 1 }),
    );
    const { rows } = await owner.query(
      `SELECT status, note FROM promotions.promotion_gift_coupons WHERE customer_account_id = $1
        ORDER BY status DESC`,
      [customer],
    );
    expect(rows).toEqual([
      { status: 'GIVEN', note: null },
      { status: 'CLOSED', note: null },
    ]);
  });

  it('is kept as it was written by the database itself, for every role', async () => {
    const [admin, promotionId, customer] = [newAdmin(), await promotion(), ids.next<'Account'>()];
    const { gift: given } = await give(admin, promotionId, customer, 100n);
    const { gift: waiting } = await give(admin, promotionId, customer, LIMIT);
    const table = 'promotions.promotion_gift_coupons';
    const change = (set: string, id: string, client = owner) =>
      state(client.query(`UPDATE ${table} SET ${set} WHERE id = $1`, [id]));
    const declined = `status = 'DECLINED', decided_at = requested_at, decline_reason = 'OTHER'`;
    for (const client of [sql, owner]) {
      expect(await change(`note = 'Another story'`, given.id, client)).toBe(RESTRICT);
      // A waiting one keeps its note until it is decided.
      expect(await change(`note = NULL`, waiting.id, client)).toBe(CHECK);
      // The admin who asked is never the one who decides.
      expect(
        await change(
          `${declined}, decided_by_account_id = requested_by_account_id`,
          waiting.id,
          client,
        ),
      ).toBe(CHECK);
      // Not with the coupon of another gift.
      expect(
        await change(
          `status = 'APPROVED', decided_at = requested_at, coupon_id = '${given.couponId}',
           decided_by_account_id = gen_random_uuid()`,
          waiting.id,
          client,
        ),
      ).toBe(RESTRICT);
    }
    expect(
      await change(
        `${declined}, decided_by_account_id = gen_random_uuid(), coupon_id = NULL,
         over_limit = 'MONTH'`,
        given.id,
      ),
    ).toBe(RESTRICT);
    expect(await change(`value_minor = 1`, waiting.id)).toBe(RESTRICT);
    expect(await change(`value_minor = 1`, waiting.id, sql)).toBe(NO_PRIVILEGE);
    expect(await state(sql.query(`DELETE FROM ${table}`))).toBe(NO_PRIVILEGE);
    expect(await state(owner.query(`DELETE FROM ${table} WHERE id = $1`, [given.id]))).toBe(
      RESTRICT,
    );
    // The worth of a coupon cannot be raised either.
    const grants = 'promotions.promotion_coupon_grants';
    const raise = `UPDATE ${grants} SET amount_minor = 9999 WHERE id = '${given.couponId}'`;
    expect(await state(owner.query(raise))).toBe(RESTRICT);
    expect(await state(sql.query(raise))).toBe(NO_PRIVILEGE);
    // The worth is every use at its full value.
    const copy = `INSERT INTO ${table} SELECT (jsonb_populate_record(g, $2)).* FROM ${table} g WHERE id = $1`;
    const insert = (over: object) =>
      state(
        owner.query(copy, [
          waiting.id,
          JSON.stringify({ id: ids.next(), issue_key: `gift:${ids.next()}`, ...over }),
        ]),
      );
    expect(await insert({ max_uses: 2 })).toBe(CHECK);
    expect(await insert({ cap_minor: 5 })).toBe(CHECK);
    expect(await insert({ note: null })).toBe(CHECK);
    expect(await insert({ status: 'DECLINED' })).toBe(RESTRICT);
    expect(await insert({})).toBe('allowed');
  });

  describe('a promotion above the limit for one buyer', () => {
    let closed: CouponListDependencies;
    beforeAll(() => {
      closed = deps;
      // A test gives nothing away, so the platform's money is taken as open here in both Markets.
      deps = {
        ...deps,
        policy: policyOf((m) => policy.settings(m), everyTaxTopicOpen),
      };
    });
    afterAll(() => {
      deps = closed;
    });
    const asked = async (admin = newAdmin(), extra: object = {}) => {
      const made = await valueOf(
        make(CreatePromotion).execute(admin, terms({ testMode: false, ...extra })),
      );
      expect(made.status).toBe('PENDING_APPROVAL');
      return { id: made.id, entry: (await valueOf(waitingOf(made.id)))! };
    };
    const statusOf = async (id: string) =>
      (
        await sql.query<{ status: string }>(
          'SELECT status FROM promotions.promotions WHERE id = $1',
          [id],
        )
      ).rows[0]!.status;

    it('is decided once when a second and a third admin race', async () => {
      const { id, entry } = await asked();
      stepUp.fresh = true;
      const answers = await Promise.all([
        make(ApprovePromotion).execute(newAdmin(), { approvalId: entry.id }),
        make(DeclinePromotion).execute(newAdmin(), { approvalId: entry.id }),
      ]);
      expect(answers.filter((one) => one.ok)).toHaveLength(1);
      expect(await statusOf(id)).toBe(answers[0].ok ? 'ACTIVE' : 'REJECTED');
      expect(await valueOf(waitingOf(id))).toBeNull();
    });

    it('is not approved with what was read before a change, by nobody who changed it', async () => {
      const [first, second, third] = [newAdmin(), newAdmin(), newAdmin()];
      const { id, entry } = await asked(first);
      const change = (admin: CallContext, extra: object = {}) =>
        valueOf(
          make(EditPromotion).execute(admin, {
            promotionId: id,
            ...terms({ testMode: false, ...extra }),
          }),
        );
      await change(second, { name: 'Changed' });
      const approve = (admin: CallContext, approvalId: string) => {
        stepUp.fresh = true;
        return make(ApprovePromotion).execute(admin, { approvalId });
      };
      expect(await approve(third, entry.id)).toEqual({
        ok: false,
        error: { code: 'promotions.invalid-state' },
      });
      const now = (await valueOf(waitingOf(id)))!;
      for (const admin of [first, second]) {
        expect(await approve(admin, now.id)).toEqual({
          ok: false,
          error: { code: 'promotions.approver-is-requester' },
        });
      }
      expect((await approve(third, now.id)).ok).toBe(true);
      // The next round starts from the approval.
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      const budget = { promotionId: id, budgetMinor: '100001' };
      expect(await valueOf(make(SetPromotionBudget).execute(third, budget))).toMatchObject({
        status: 'ACTIVE',
        budgetMinor: 100_000n,
      });
      expect((await approve(first, (await valueOf(waitingOf(id)))!.id)).ok).toBe(true);
      const { rows } = await sql.query(
        'SELECT status, budget_minor FROM promotions.promotions WHERE id = $1',
        [id],
      );
      expect(rows).toEqual([{ status: 'ACTIVE', budget_minor: '100001' }]);
    });

    it('counts the codes of one admin together when they are made at once', async () => {
      const admin = newAdmin();
      const many = Number(monthlyPerStaffMinor / LIMIT);
      const small = terms({
        testMode: false,
        reward: { kind: 'FIXED', amountMinor: String(LIMIT) },
        maxUsesPerCustomer: 1,
      });
      const made = await Promise.all(
        Array.from({ length: many + 2 }, () =>
          valueOf(make(CreatePromotion).execute(admin, small)),
        ),
      );
      expect(made.filter((one) => one.status === 'ACTIVE')).toHaveLength(many);
      const waiting = made.filter((one) => one.status === 'PENDING_APPROVAL');
      expect(waiting).toHaveLength(2);
      // An approved one no longer counts, so nothing is freed by it either.
      stepUp.fresh = true;
      const entry = (await valueOf(waitingOf(waiting[0]!.id)))!;
      expect(entry).toMatchObject({ worthMinor: LIMIT, togetherLimitMinor: monthlyPerStaffMinor });
      await valueOf(make(ApprovePromotion).execute(newAdmin(), { approvalId: entry.id }));
      expect((await valueOf(make(CreatePromotion).execute(admin, small))).status).toBe(
        'PENDING_APPROVAL',
      );
    });

    it('is refused by the database itself when one admin decides alone or a row is changed', async () => {
      const { id, entry } = await asked();
      const table = 'promotions.promotion_approvals';
      const change = (set: string, client = owner) =>
        state(client.query(`UPDATE ${table} SET ${set} WHERE id = $1`, [entry.id]));
      for (const client of [sql, owner]) {
        expect(
          await change(
            `status = 'APPROVED', decided_at = requested_at, decided_by_account_id = requested_by_account_id`,
            client,
          ),
        ).toBe(CHECK);
        expect(await change(`status = 'APPROVED', decided_at = requested_at`, client)).toBe(CHECK);
      }
      expect(await change('worth_minor = worth_minor + 1')).toBe(RESTRICT);
      expect(await change('worth_minor = worth_minor + 1', sql)).toBe(NO_PRIVILEGE);
      expect(await state(sql.query(`DELETE FROM ${table}`))).toBe(NO_PRIVILEGE);
      expect(await state(owner.query(`DELETE FROM ${table} WHERE id = $1`, [entry.id]))).toBe(
        RESTRICT,
      );
      const copy = `INSERT INTO ${table} SELECT (jsonb_populate_record(a, $2)).* FROM ${table} a WHERE id = $1`;
      const insert = (over: object) =>
        state(
          owner.query(copy, [
            entry.id,
            JSON.stringify({ id: ids.next(), status: 'PENDING', decided_at: null, ...over }),
          ]),
        );
      // One waits at a time.
      expect(await insert({})).toBe('23505');
      expect(await change(`status = 'REPLACED', decided_at = requested_at`)).toBe('allowed');
      expect(await change(`status = 'PENDING', decided_at = NULL`)).toBe(RESTRICT);
      expect(await insert({ status: 'APPROVED', decided_at: '2026-10-25T10:00:00Z' })).toBe(
        RESTRICT,
      );
      const small = { worth_minor: '5', limit_minor: '5', together_limit_minor: '9' };
      expect(await insert({ ...small, together_minor: '9' })).toBe(CHECK);
      expect(await insert({ ...small, together_minor: '4', limit_minor: '1' })).toBe(CHECK);
      expect(await insert({ raised_budget_minor: '0' })).toBe(CHECK);
      expect(await insert({})).toBe('allowed');
      expect(await statusOf(id)).toBe('PENDING_APPROVAL');
    });
  });
});
