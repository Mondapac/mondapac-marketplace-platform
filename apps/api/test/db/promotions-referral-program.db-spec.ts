import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { ReferralListDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { ApplyReferralCode } from '../../src/modules/promotions/application/use-cases/apply-referral-code.use-case';
import { CheckHeldReferral } from '../../src/modules/promotions/application/use-cases/check-held-referral.use-case';
import { CountReferrals } from '../../src/modules/promotions/application/use-cases/count-referrals.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { ListReferralVersions } from '../../src/modules/promotions/application/use-cases/list-referral-versions.use-case';
import { ListReferrals } from '../../src/modules/promotions/application/use-cases/list-referrals.use-case';
import { PublishReferralProgram } from '../../src/modules/promotions/application/use-cases/publish-referral-program.use-case';
import { QualifyReferralOnDelivery } from '../../src/modules/promotions/application/use-cases/qualify-referral-on-delivery.use-case';
import { RefuseReferral } from '../../src/modules/promotions/application/use-cases/refuse-referral.use-case';
import { ReopenReferral } from '../../src/modules/promotions/application/use-cases/reopen-referral.use-case';
import { ReleaseReferral } from '../../src/modules/promotions/application/use-cases/release-referral.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { TurnOffReferralProgram } from '../../src/modules/promotions/application/use-cases/turn-off-referral-program.use-case';
import { ViewMyReferral } from '../../src/modules/promotions/application/use-cases/view-my-referral.use-case';
import { ViewReferralFigures } from '../../src/modules/promotions/application/use-cases/view-referral-figures.use-case';
import { ViewReferralProgram } from '../../src/modules/promotions/application/use-cases/view-referral-program.use-case';
import { PROMOTIONS_EVENTS } from '../../src/modules/promotions/domain/events';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaDiscountUseReader } from '../../src/modules/promotions/infrastructure/prisma-discount-use.reader';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaRedemptionRepository } from '../../src/modules/promotions/infrastructure/prisma-redemption.repository';
import { PrismaReferralFiguresReader } from '../../src/modules/promotions/infrastructure/prisma-referral-figures.reader';
import { PrismaReferralListReader } from '../../src/modules/promotions/infrastructure/prisma-referral-list.reader';
import { PrismaReferralPointsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-points.repository';
import { PrismaReferralTermsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-terms.repository';
import { PrismaReferralRepository } from '../../src/modules/promotions/infrastructure/prisma-referral.repository';
import { PrismaReviewQueueRepository } from '../../src/modules/promotions/infrastructure/prisma-review-queue.repository';
import {
  PrismaFirstOrderSettingsRepository,
  PrismaFreeShippingModeRepository,
  PrismaShippingThresholdRepository,
} from '../../src/modules/promotions/infrastructure/prisma-settings.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import type { EventDelivery } from '../../src/platform/events/event-delivery';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { ExceljsSheetWriter } from '../../src/platform/list-export/exceljs-sheet-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import {
  policyOf,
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
  withRoomyGiftLimits,
} from '../support/promotions-fakes';
import {
  TEST_CODE_PEPPER,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import {
  createPersistence,
  marketOf,
  modelMap,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import {
  referralProgramOwnerTestDatabaseUrl,
  referralProgramTestDatabaseUrl,
} from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Marketing PR 3.3 on the real stores in both Market fixtures: what the database itself refuses for
// every role, admins and deliveries that race, and the queries of the admin list. Rows are never deleted.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';
const FOREIGN_KEY = '23503';
const CLEAR = { address: 'different', phone: 'different', card: 'different' } as const;

describe.each(TEST_MARKETS)('the referral program in market %s (database)', (code) => {
  const market = marketOf(code);
  const mk = market.marketId;
  const own = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  const { currency } = own.settings(market)!;
  const clock = new FixedClock(Temporal.Instant.from('2026-10-10T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'referral-db-system-1');
  const as = (population: 'admin' | 'customer', accountId = ids.next<'Account'>()): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'referral-db-person-1',
    );

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: ReferralListDependencies;
  let facts: ReturnType<typeof phase3Fakes>;
  let couponPromotionId: string;
  const inbox = new Set<string>();

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: referralProgramTestDatabaseUrl() });
    sql = new Client({ connectionString: referralProgramTestDatabaseUrl() });
    owner = new Client({ connectionString: referralProgramOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    facts = phase3Fakes();
    facts.referralSignals.matches = CLEAR;
    const catalogue = new EventCatalogue();
    catalogue.register('promotions', PROMOTIONS_EVENTS);
    const unitOfWork: UnitOfWork = {
      run: (...args) => db.unitOfWork.run(...args),
      runOnce: async <T, E>(
        m: Parameters<UnitOfWork['runOnce']>[0],
        delivery: EventDelivery,
        work: () => Promise<Result<T, E>>,
        options?: Parameters<UnitOfWork['runOnce']>[3],
      ) => {
        const key = `${m.marketId}|${delivery.eventId}|${delivery.subscriber}`;
        if (inbox.has(key)) return ok({ handled: false as const });
        const done = await db.unitOfWork.run(m, work, options);
        if (!done.ok) return done;
        inbox.add(key);
        return ok({ handled: true as const, value: done.value });
      },
    };
    deps = {
      unitOfWork,
      promotions: new PrismaPromotionRepository(db.service),
      optIns: new PrismaOptInRepository(db.service),
      reviews: new PrismaReviewQueueRepository(db.service),
      settings: new PrismaMarketSettingRepository(db.service),
      firstOrder: new PrismaFirstOrderSettingsRepository(db.service),
      thresholds: new PrismaShippingThresholdRepository(db.service),
      freeShipping: new PrismaFreeShippingModeRepository(db.service),
      policy: policyOf((m) => own.settings(m), everyTaxTopicOpen),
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
      ...facts,
      coupons: new PrismaCouponRepository(db.service),
      credits: new PrismaCreditRepository(db.service),
      outbox: new PrismaOutboxWriterFactory(
        modelMap,
        db.service,
        catalogue,
        ids,
        NO_PERMISSION_KEYS,
      ).forModule('promotions'),
      redemptions: new PrismaRedemptionRepository(db.service),
      referrals: new PrismaReferralRepository(db.service),
      referralTerms: new PrismaReferralTermsRepository(db.service),
      referralPoints: new PrismaReferralPointsRepository(db.service),
      referralList: new PrismaReferralListReader(db.service),
      customerDataProbe: { execute: () => Promise.resolve({ ok: true }) },
      sheetWriter: new ExceljsSheetWriter(),
      // Every publish of this file comes with a fresh code (referral-program.spec.ts tests it).
      stepUp: {
        consume: (context, actionKey) => {
          const proof = new FakeStepUp(() => clock.now());
          proof.fresh = true;
          return proof.consume(context, actionKey);
        },
      },
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    };
    await valueOf(make(SetPromotionsStatus).execute(as('admin'), { status: 'active' }));
    couponPromotionId = (
      await valueOf(
        make(CreatePromotion).execute(as('admin'), {
          type: 'BATCH_CODE',
          name: 'Welcome coupon',
          funding: 'PLATFORM',
          startsAt: '2026-10-01T00:00:00Z',
          budgetMinor: '100000',
          testMode: false,
          reward: { kind: 'FIXED', amountMinor: '1000' },
        }),
      )
    ).id;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const make = <U>(type: new (g: typeof gate, d: ReferralListDependencies) => U): U =>
    new type(gate, deps);
  const valueOf = async <T>(
    result: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>,
  ): Promise<T> => {
    const answer = await result;
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value;
  };
  const state = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];
  const program = (expectedVersion: number, extra: Record<string, unknown> = {}) => ({
    expectedVersion,
    enabled: true,
    testMode: false,
    minFirstOrderMinor: '1000',
    qualifyWithinDays: 10,
    maxRewardedPerReferrer: 5,
    monthlyBudgetMinor: '100000',
    referrer: { creditMinor: '700', coupon: null },
    referee: {
      creditMinor: null,
      coupon: { promotionId: couponPromotionId, amountMinor: '600', days: 10 },
    },
    ...extra,
  });
  const version = async () =>
    (await valueOf(make(ViewReferralProgram).execute(as('admin'), {}))).current?.version ?? 0;
  const publish = async (extra: Record<string, unknown> = {}) =>
    valueOf(make(PublishReferralProgram).execute(as('admin'), program(await version(), extra)));

  /** A friend who joined with the code of `referrer`, and the delivery of its first order. */
  const friend = async (referrer = ids.next<'Account'>()) => {
    facts.orderHistory.lastOrder.set(referrer, clock.now());
    const { code: theirs } = await valueOf(
      make(ViewMyReferral).execute(as('customer', referrer), {}),
    );
    const referee = ids.next<'Account'>();
    facts.orderHistory.lastOrder.set(referee, null);
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    await valueOf(make(ApplyReferralCode).execute(as('customer', referee), { code: theirs }));
    const order = {
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      sellerId: ids.next<'Seller'>(),
      customerAccountId: referee,
      goodsPaid: money(5000n, currency),
      exclusiveSeller: false,
      placedAt: clock.now().add({ hours: 1 }),
      deliveredAt: clock.now().add({ hours: 2 }),
      testOrder: false,
    };
    facts.orderFacts.add(order);
    const [row] = await rows(
      'SELECT id::text AS id FROM promotions.referrals WHERE market_id = $1 AND referee_account_id = $2',
      [mk, referee],
    );
    return { referrer, referee, order, id: row!.id as Id<'Referral'> };
  };
  type Friend = Awaited<ReturnType<typeof friend>>;
  const delivery = (): EventDelivery => ({
    eventId: ids.next<'event'>(),
    subscriber: 'promotions.test',
    attempt: 1,
  });
  const deliver = async ({ order }: Friend) =>
    (
      await valueOf(
        make(QualifyReferralOnDelivery).execute(system, {
          delivery: delivery(),
          orderId: order.orderId,
          sellerOrderId: order.sellerOrderId,
        }),
      )
    ).outcome;
  const held = async (referrer?: Id<'Account'>) => {
    const one = await friend(referrer);
    facts.referralSignals.matches = { ...CLEAR, address: 'same' };
    expect(await deliver(one)).toBe('held');
    facts.referralSignals.matches = CLEAR;
    return one;
  };
  const referral = async (id: string) =>
    (
      await rows('SELECT * FROM promotions.referrals WHERE market_id = $1 AND id = $2', [mk, id])
    )[0]!;

  it('publishes one version at a time, whoever is first', async () => {
    const answers = await Promise.all(
      [500, 600, 700].map((credit) =>
        make(PublishReferralProgram).execute(
          as('admin'),
          program(0, { referrer: { creditMinor: String(credit), coupon: null } }),
        ),
      ),
    );
    expect(answers.filter((one) => one.ok)).toHaveLength(1);
    expect(answers.filter((one) => !one.ok).map((one) => !one.ok && one.error)).toEqual([
      { code: 'promotions.referral-program-changed' },
      { code: 'promotions.referral-program-changed' },
    ]);
    // The losers left nothing behind, not even a second promotion.
    expect(
      await rows(
        "SELECT status, type FROM promotions.promotions WHERE market_id = $1 AND type = 'REFERRAL'",
        [mk],
      ),
    ).toEqual([{ status: 'ACTIVE', type: 'REFERRAL' }]);
    await valueOf(make(TurnOffReferralProgram).execute(as('admin'), {}));
    await publish();
    const { items } = await valueOf(make(ListReferralVersions).execute(as('admin'), {}));
    expect(items.map((one) => [one.terms.version, one.terms.enabled])).toEqual([
      [3, true],
      [2, false],
      [1, true],
    ]);
  });

  it('never changes or removes a published version, whoever asks', async () => {
    const terms = await publish();
    for (const client of [sql, owner]) {
      const refused = client === sql ? NO_PRIVILEGE : RESTRICT;
      for (const text of [
        'UPDATE promotions.referral_terms SET enabled = NOT enabled WHERE id = $1',
        'DELETE FROM promotions.referral_terms WHERE id = $1',
      ]) {
        expect(await state(client.query(text, [terms.id]))).toBe(refused);
      }
    }
  });

  it('holds the shape of the terms', async () => {
    const terms = await publish();
    const copy = (set: string, value: string) => {
      const columns = [
        'version',
        'promotion_id',
        'enabled',
        'test_mode',
        'currency',
        'min_first_order_minor',
        'qualify_within_days',
        'max_rewarded_per_referrer',
        'monthly_budget_minor',
        'referrer_credit_minor',
        'referrer_coupon_promotion_id',
        'referrer_coupon_amount_minor',
        'referrer_coupon_days',
        'referrer_points',
        'referrer_points_worth_minor',
        'referee_credit_minor',
        'referee_coupon_promotion_id',
        'referee_coupon_amount_minor',
        'referee_coupon_days',
        'referee_points',
        'referee_points_worth_minor',
      ];
      const values = columns.map((one) =>
        one === set ? value : one === 'version' ? 'version + 1000' : one,
      );
      return state(
        sql.query(
          `INSERT INTO promotions.referral_terms (id, market_id, tenant_id, published_at, published_by_account_id, ${columns.join(', ')})
           SELECT $1, market_id, tenant_id, published_at, published_by_account_id, ${values.join(', ')}
           FROM promotions.referral_terms WHERE id = $2`,
          [ids.next<'ReferralTerms'>(), terms.id],
        ),
      );
    };
    for (const [column, value] of [
      ['version', '0'],
      ['currency', "'aud'"],
      ['min_first_order_minor', '-1'],
      ['qualify_within_days', '0'],
      ['max_rewarded_per_referrer', '0'],
      ['monthly_budget_minor', '0'],
      ['referrer_credit_minor', 'NULL'],
      ['referrer_credit_minor', '0'],
      ['referrer_coupon_days', '5'],
      ['referee_coupon_amount_minor', 'NULL'],
      ['referee_coupon_days', '366'],
      ['referee_coupon_promotion_id', 'NULL'],
      ['referrer_points', '500'],
      ['referee_points_worth_minor', '500'],
    ] as const) {
      expect([column, await copy(column, value)]).toEqual([column, CHECK]);
    }
    const unknown = `'${ids.next<'Promotion'>()}'`;
    expect(await copy('referee_coupon_promotion_id', unknown)).toBe(FOREIGN_KEY);
    expect(await copy('promotion_id', unknown)).toBe(FOREIGN_KEY);
    expect(await copy('enabled', 'enabled')).toBe('allowed');
    // It took a far version number; the next test starts from it.
  });

  it('keeps points of the terms and what each side was promised, once and for good', async () => {
    facts.invitePoints.answer = {
      known: true,
      open: true,
      name: 'Mondapoint',
      price: { points: 500, amountMinor: 400n },
    };
    const points = { creditMinor: null, coupon: null, points: 500 };
    const terms = await publish({ referrer: { creditMinor: '700', points: 300 }, referee: points });
    expect(terms.referee.points).toEqual({ count: 500, worthMinor: 400n });
    const { current } = await valueOf(make(ViewReferralProgram).execute(as('admin'), {}));
    expect(current).toEqual(terms);
    for (const set of ['NULL, NULL', '0, 5', '1000001, 5', '5, 0', 'NULL, 5']) {
      const copied = sql.query(
        `INSERT INTO promotions.referral_terms (id, market_id, tenant_id, version, promotion_id,
           enabled, test_mode, currency, min_first_order_minor, qualify_within_days,
           max_rewarded_per_referrer, monthly_budget_minor, referrer_credit_minor, published_at,
           published_by_account_id, referee_points, referee_points_worth_minor)
         SELECT $1, market_id, tenant_id, version + 5000, promotion_id, enabled, test_mode, currency,
           min_first_order_minor, qualify_within_days, max_rewarded_per_referrer,
           monthly_budget_minor, referrer_credit_minor, published_at, published_by_account_id, ${set}
         FROM promotions.referral_terms WHERE id = $2`,
        [ids.next<'ReferralTerms'>(), terms.id],
      );
      expect([set, await state(copied)]).toEqual([set, CHECK]);
    }
    const one = await friend();
    expect(await deliver(one)).toBe('issued');
    expect(await deliver(one)).not.toBe('held');
    const kept = await rows(
      `SELECT side, account_id, points FROM promotions.referral_points
        WHERE market_id = $1 AND referral_id = $2 ORDER BY side DESC`,
      [mk, one.id],
    );
    expect(kept).toEqual([
      { side: 'REFERRER', account_id: one.referrer, points: 300 },
      { side: 'REFEREE', account_id: one.referee, points: 500 },
    ]);
    const mine = await valueOf(make(ViewMyReferral).execute(as('customer', one.referrer), {}));
    expect(mine).toMatchObject({ earnedPoints: 300, earnedMinor: 700n });
    const events = await rows(
      `SELECT 1 FROM promotions.outbox
        WHERE market_id = $1 AND type = 'promotions.referral-points-earned.v1'`,
      [mk],
    );
    expect(events).toHaveLength(2);
    for (const client of [sql, owner]) {
      const change = 'UPDATE promotions.referral_points SET points = 1 WHERE referral_id = $1';
      expect(await state(client.query(change, [one.id]))).toBe(
        client === sql ? NO_PRIVILEGE : RESTRICT,
      );
    }
  });

  it('rewards both sides once, and keeps what it cost', async () => {
    const terms = await publish();
    const one = await friend();
    expect(await deliver(one)).toBe('issued');
    expect(await referral(one.id)).toMatchObject({
      status: 'QUALIFIED',
      terms_id: terms.id,
      cost_minor: '1300',
      decided_by_account_id: null,
    });
    await deliver(one);
    // What the referrer is told they got: their own rewards, never the friend's coupon.
    const got = (who: Id<'Account'>) =>
      valueOf(
        db.unitOfWork.run<bigint[], never>(market, async () =>
          ok([
            await deps.credits.referrerCreditTotal(market, terms.promotionId, who),
            await deps.coupons.referrerCouponTotal(market, who),
          ]),
        ),
      );
    expect(await got(one.referrer)).toEqual([700n, 0n]);
    expect(await got(one.referee)).toEqual([0n, 0n]);
    expect(
      await rows(
        `SELECT kind, status, amount_minor::text AS amount, recipient_account_id::text AS who
         FROM promotions.credit_issuances WHERE market_id = $1 AND source_id = $2`,
        [mk, one.id],
      ),
    ).toEqual([{ kind: 'REFERRER_REWARD', status: 'GRANTED', amount: '700', who: one.referrer }]);
    expect(
      await rows(
        `SELECT source, issue_key, granted_by_account_id AS by FROM promotions.promotion_coupon_grants
         WHERE market_id = $1 AND customer_account_id = $2`,
        [mk, one.referee],
      ),
    ).toEqual([{ source: 'INVITE', issue_key: `referral:${one.id}:referee`, by: null }]);
  });

  it('counts the coupons a referrer got for friends, until one is cancelled', async () => {
    const terms = await publish({
      referrer: {
        creditMinor: null,
        coupon: { promotionId: couponPromotionId, amountMinor: '400', days: 10 },
      },
    });
    const one = await friend();
    const two = await friend(one.referrer);
    const earned = async () =>
      (await valueOf(make(ViewMyReferral).execute(as('customer', one.referrer), {}))).earnedMinor;
    expect(await deliver(one)).toBe('issued');
    expect(await earned()).toBe(400n);
    expect(await deliver(two)).toBe('issued');
    expect(await earned()).toBe(800n);
    expect(
      await valueOf(
        db.unitOfWork.run<bigint, never>(market, async () =>
          ok(await deps.credits.referrerCreditTotal(market, terms.promotionId, one.referrer)),
        ),
      ),
    ).toBe(0n);
    const [coupon] = await rows(
      `SELECT id::text AS id FROM promotions.promotion_coupon_grants
       WHERE market_id = $1 AND customer_account_id = $2 AND issue_key = $3`,
      [mk, one.referrer, `referral:${two.id}:referrer`],
    );
    await valueOf(
      db.unitOfWork.run<boolean, never>(market, async () =>
        ok(
          await deps.coupons.cancel(
            market,
            coupon!.id as Id<'Coupon'>,
            ids.next<'Account'>(),
            clock.now(),
          ),
        ),
      ),
    );
    expect(await earned()).toBe(400n);
  });

  it('spends the budget of a month once when two orders are delivered together', async () => {
    const { usedInMonthMinor } = await valueOf(make(ViewReferralProgram).execute(as('admin'), {}));
    // Room for one more.
    await publish({ monthlyBudgetMinor: String(usedInMonthMinor + 1300n) });
    const two = [await friend(), await friend()];
    const outcomes = await Promise.all(two.map(deliver));
    expect(outcomes.sort()).toEqual(['held', 'issued']);
    const stored = await Promise.all(two.map((one) => referral(one.id)));
    expect(stored.find((row) => row.status === 'HELD')).toMatchObject({
      hold_reasons: ['BUDGET_USED'],
      cost_minor: null,
    });
    await publish();
  });

  it('pays a held referral only after a person and the worker, exactly once', async () => {
    const one = await held();
    const by = ids.next<'Account'>();
    await valueOf(
      make(ReleaseReferral).execute(as('admin', by), { referralId: one.id, seenCheckAt: null }),
    );
    expect(await referral(one.id)).toMatchObject({
      status: 'HELD',
      release_requested_by_account_id: by,
    });
    expect(
      await rows(
        `SELECT payload->>'referralId' AS id FROM promotions.outbox
         WHERE market_id = $1 AND type = 'promotions.referral-check-requested.v1' AND payload->>'referralId' = $2`,
        [mk, one.id],
      ),
    ).toHaveLength(1);
    const outcomes = await Promise.all(
      [1, 2].map(() =>
        valueOf(
          make(CheckHeldReferral).execute(system, { delivery: delivery(), referralId: one.id }),
        ),
      ),
    );
    expect(outcomes.map((o) => o.outcome)).toContain('issued');
    expect(await referral(one.id)).toMatchObject({
      status: 'QUALIFIED',
      decided_by_account_id: by,
      cost_minor: '1300',
      release_requested_at: null,
      hold_reasons: ['SAME_ADDRESS'],
      check_reasons: [],
    });
    expect(
      await rows(
        'SELECT 1 FROM promotions.credit_issuances WHERE market_id = $1 AND source_id = $2',
        [mk, one.id],
      ),
    ).toHaveLength(1);
  });

  it('never loses a release that is asked for while a look is under way', async () => {
    const one = await held();
    const by = ids.next<'Account'>();
    const inUnit = <T>(work: () => Promise<T>) =>
      valueOf(db.unitOfWork.run<T, never>(market, async () => ok(await work())));
    // The look read the row before this request, and writes after it.
    const at = clock.now();
    await inUnit(() => deps.referrals.requestRelease(market, one.id, by, null, at));
    const look = (seen: Temporal.Instant | null) =>
      inUnit(() => deps.referrals.recordCheck(market, one.id, ['SAME_PHONE'], seen, at));
    expect(await look(null)).toBe(false);
    expect(await referral(one.id)).toMatchObject({
      release_requested_by_account_id: by,
      checked_at: null,
    });
    expect(await look(at)).toBe(true);
    expect(await referral(one.id)).toMatchObject({ release_requested_at: null });
    // The admin saw the row as it was before that look: what it found has not been weighed.
    const release = (seen: Temporal.Instant | null) =>
      inUnit(() => deps.referrals.requestRelease(market, one.id, by, seen, at));
    expect(await release(null)).toBe(false);
    expect(await referral(one.id)).toMatchObject({ release_requested_at: null });
    expect(await release(at)).toBe(true);
  });

  it('lets one decision win when a refusal meets the release', async () => {
    const one = await held();
    await valueOf(
      make(ReleaseReferral).execute(as('admin'), { referralId: one.id, seenCheckAt: null }),
    );
    const [refused, checked] = await Promise.all([
      make(RefuseReferral).execute(as('admin'), { referralId: one.id, reason: 'NOT_GENUINE' }),
      make(CheckHeldReferral).execute(system, { delivery: delivery(), referralId: one.id }),
    ]);
    const { status } = await referral(one.id);
    const paid = await rows(
      'SELECT 1 FROM promotions.credit_issuances WHERE market_id = $1 AND source_id = $2',
      [mk, one.id],
    );
    if (refused.ok) expect([status, paid.length]).toEqual(['REJECTED', 0]);
    else {
      expect(refused.error).toEqual({ code: 'promotions.referral-decided' });
      expect(checked).toMatchObject({ value: { outcome: 'issued' } });
      expect([status, paid.length]).toEqual(['QUALIFIED', 1]);
    }
  });

  it('keeps the people, the terms and the reasons of a held referral, whoever asks', async () => {
    const one = await held();
    const update = (set: string, client: Client = owner) =>
      state(client.query(`UPDATE promotions.referrals SET ${set} WHERE id = $1`, [one.id]));
    const person = `'${ids.next<'Account'>()}'`;
    for (const set of [
      `referrer_account_id = ${person}`,
      'terms_id = NULL',
      "hold_reasons = ARRAY['SAME_PHONE']",
      `qualifying_order_id = ${person}`,
      "status = 'PENDING', held_at = NULL, hold_reasons = ARRAY[]::text[]",
      "status = 'EXPIRED', decided_at = now()",
    ]) {
      expect([set, await update(set)]).toEqual([set, RESTRICT]);
    }
    for (const set of [
      // No person decided it.
      "status = 'REJECTED', reject_reason = 'NOT_GENUINE', decided_at = now()",
      // A rewarded referral under published terms has its cost.
      `status = 'QUALIFIED', decided_at = now(), decided_by_account_id = ${person}`,
      'release_requested_at = now()',
      "checked_at = now(), check_reasons = ARRAY['MAGIC']",
      "checked_at = NULL, check_reasons = ARRAY['SAME_CARD']",
    ]) {
      expect([set, await update(set)]).toEqual([set, CHECK]);
    }
    expect(await update('terms_id = NULL', sql)).toBe(NO_PRIVILEGE);
    expect(await update("checked_at = now(), check_reasons = ARRAY['SAME_CARD']", sql)).toBe(
      'allowed',
    );
    await valueOf(
      make(RefuseReferral).execute(as('admin'), { referralId: one.id, reason: 'ORDER_RETURNED' }),
    );
    expect(await update("status = 'HELD', reject_reason = NULL, decided_at = NULL")).toBe(RESTRICT);
  });

  it('opens a refused referral again once, whoever is first, and pays it only when released', async () => {
    const one = await friend();
    facts.referralSignals.matches = { ...CLEAR, card: 'same' };
    expect(await deliver(one)).toBe('rejected');
    expect(await referral(one.id)).toMatchObject({
      reject_reason: 'SAME_PAYMENT',
      qualifying_order_id: one.order.orderId,
      held_at: null,
    });
    const update = (set: string) =>
      state(owner.query(`UPDATE promotions.referrals SET ${set} WHERE id = $1`, [one.id]));
    const person = `'${ids.next<'Account'>()}'`;
    const back = `status = 'HELD', reject_reason = NULL, decided_at = NULL, held_at = now(), reopened_at = now(), reopened_by_account_id = ${person}, reopen_ticket_ref = 'SUP-1', hold_reasons = ARRAY['REOPENED']`;
    // Never with another history than the row has.
    expect(
      await update(`${back}, reopen_reason = 'NEW_FACTS', reopened_from = 'NOT_GENUINE'`),
    ).toBe(RESTRICT);
    expect(await update(`${back}, reopen_reason = 'MAGIC', reopened_from = 'SAME_PAYMENT'`)).toBe(
      CHECK,
    );
    expect(await update("reopened_at = now(), hold_reasons = ARRAY['REOPENED']")).toBe(RESTRICT);

    const input = { referralId: one.id, reason: 'SHARED_CARD', ticketRef: 'SUP-1042' };
    const by = [ids.next<'Account'>(), ids.next<'Account'>()] as const;
    const answers = await Promise.all(
      by.map((admin) => make(ReopenReferral).execute(as('admin', admin), input)),
    );
    expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
    expect(answers.find((answer) => !answer.ok)).toEqual({
      ok: false,
      error: { code: 'promotions.referral-not-reopenable' },
    });
    expect(await referral(one.id)).toMatchObject({
      status: 'HELD',
      reject_reason: null,
      decided_at: null,
      hold_reasons: ['REOPENED'],
      check_reasons: ['SAME_CARD'],
      reopened_by_account_id: by[answers[0]!.ok ? 0 : 1],
      reopened_from: 'SAME_PAYMENT',
      reopen_reason: 'SHARED_CARD',
      reopen_ticket_ref: 'SUP-1042',
    });
    const work = async () =>
      (
        await valueOf(
          make(CheckHeldReferral).execute(system, { delivery: delivery(), referralId: one.id }),
        )
      ).outcome;
    clock.advance(Temporal.Duration.from({ minutes: 2 }));
    expect(await work()).toBe('held');
    const { items } = await valueOf(
      make(ListReferrals).execute(as('admin'), { query: { q: one.id, reason: 'REOPENED' } }),
    );
    expect(items).toMatchObject([{ reopened: { from: 'SAME_PAYMENT', ticketRef: 'SUP-1042' } }]);
    await valueOf(
      make(ReleaseReferral).execute(as('admin'), {
        referralId: one.id,
        seenCheckAt: items[0]!.lastCheck!.at.toString(),
      }),
    );
    expect(await work()).toBe('issued');
    facts.referralSignals.matches = CLEAR;
    expect(await referral(one.id)).toMatchObject({
      status: 'QUALIFIED',
      reopened_from: 'SAME_PAYMENT',
    });
  });

  it('takes a decision by a person only for a referral that was held', async () => {
    const one = await friend();
    expect(
      await state(
        owner.query(
          `UPDATE promotions.referrals SET status = 'REJECTED', reject_reason = 'NOT_GENUINE',
             decided_at = now(), decided_by_account_id = $2 WHERE id = $1`,
          [one.id, ids.next<'Account'>()],
        ),
      ),
    ).toBe(CHECK);
  });

  it('counts for the dashboard what the Needs review tab holds, of this Market only', async () => {
    const reader = new PrismaDiscountUseReader(db.service);
    const queue = async (staleBefore: string, target = market) =>
      valueOf(
        db.unitOfWork.run(
          target,
          async () => ok(await reader.heldReferrals(target, Temporal.Instant.from(staleBefore))),
          { readOnly: true },
        ),
      );
    const [LATE, EARLY] = ['2100-01-01T00:00:00Z', '2000-01-01T00:00:00Z'];
    const other = marketOf(otherMarketOf(code));
    const [before, elsewhere] = [await queue(LATE), await queue(LATE, other)];
    await held();
    const { review } = await valueOf(make(CountReferrals).execute(as('admin'), { query: {} }));
    const after = await queue(LATE);
    expect([after.count, after.overdue]).toEqual([review, review]);
    expect(after.count).toBe(before.count + 1);
    expect(after.oldestAt).not.toBeNull();
    expect(await queue(EARLY)).toEqual({ ...after, overdue: 0 });
    expect(await queue(LATE, other)).toEqual(elsewhere);
  });

  it('tells the Referrals card the invites, first orders and credits of its days', async () => {
    // Hours of its own: the clock of this file only goes on, and nothing else happens in them.
    clock.advance(Temporal.Duration.from({ hours: 48 }));
    const from = clock.now();
    const figures = async (over: object = {}, context = as('admin')) =>
      new ViewReferralFigures(gate, {
        ...deps,
        referralFigures: new PrismaReferralFiguresReader(db.service),
      }).execute(context, {
        window: { from, to: from.add({ hours: 1 }) },
        currency,
        ...over,
      });
    await publish();
    const other = marketOf(otherMarketOf(code));
    const elsewhere = testCallContext(
      other,
      testAuthenticatedActor(other, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'referral-db-person-2',
    );
    const heldBefore = (await valueOf(figures())).held;
    const theirs = await valueOf(figures({}, elsewhere));
    await friend();
    await deliver(await friend());
    await held();
    const now = { open: true, credits: { count: 1, amount: 700n }, couponUses: [] };
    // Of three friends one got the reward and one is held: both have a qualifying order.
    const all = { ...now, invites: 3, firstOrders: 2, held: heldBefore! + 1 };
    expect(await valueOf(figures())).toEqual(all);
    expect(await valueOf(figures({ currency: 'XTS' }))).toMatchObject({
      invites: 3,
      credits: { count: 0, amount: 0n },
    });
    const earlier = { from: from.subtract({ seconds: 1 }), to: from };
    expect(await valueOf(figures({ window: earlier }))).toMatchObject({ invites: 0 });

    // What joins a trial never counts, nor the credits it only records.
    await publish({ testMode: true });
    await deliver(await friend());
    expect(await valueOf(figures())).toEqual({ ...all, open: false });
    await publish();

    // Switched off, the past stays and nobody can decide what is held.
    await valueOf(make(SetPromotionsStatus).execute(as('admin'), { status: 'off' }));
    expect(await valueOf(figures())).toEqual({ ...all, open: false, held: null });
    await valueOf(make(SetPromotionsStatus).execute(as('admin'), { status: 'active' }));

    // Nothing made here shows in the other Market.
    expect(await valueOf(figures({}, elsewhere))).toEqual(theirs);
    const admin = as('admin');
    const loginAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: ids.next() } },
    } as unknown as CallContext;
    expect(await figures({}, loginAs)).toEqual(err({ code: 'access.denied' }));
    expect(ViewReferralFigures.access.rule).toEqual({
      kind: 'permissions',
      allOf: [
        'commission-payouts.settlement.view',
        'promotions.promotion.manage',
        'promotions.referral.view',
      ],
    });
    expect(await figures({}, as('customer'))).toEqual(err({ code: 'access.denied' }));
    expect(await figures({ currency: 'dollars' })).toEqual(err({ code: 'validation.failed' }));
  });

  it('lists, sorts, filters and counts the referrals of one referrer', async () => {
    const referrer = ids.next<'Account'>();
    const waiting = await friend(referrer);
    const paid = await friend(referrer);
    await deliver(paid);
    const first = await held(referrer);
    const second = await held(referrer);
    await valueOf(
      make(RefuseReferral).execute(as('admin'), { referralId: second.id, reason: 'NOT_GENUINE' }),
    );
    const list = async (query: Record<string, string>) =>
      (
        await valueOf(
          make(ListReferrals).execute(as('admin'), { query: { customer: referrer, ...query } }),
        )
      ).items.map((one) => one.id);
    const { id } = waiting;
    expect(await list({})).toEqual([second.id, first.id, paid.id, id]);
    expect(await list({ direction: 'asc' })).toEqual([id, paid.id, first.id, second.id]);
    expect((await list({ sort: 'held' })).slice(0, 2)).toEqual([second.id, first.id]);
    expect((await list({ sort: 'held', direction: 'asc' })).slice(0, 2)).toEqual([
      first.id,
      second.id,
    ]);
    expect(await list({ view: 'review' })).toEqual([first.id]);
    expect(await list({ view: 'waiting' })).toEqual([id]);
    expect(await list({ reason: 'SAME_ADDRESS,CARD_UNKNOWN' })).toEqual([second.id, first.id]);
    expect(await list({ refusal: 'NOT_GENUINE' })).toEqual([second.id]);
    expect(await list({ q: paid.order.orderId })).toEqual([paid.id]);
    expect(await list({ q: waiting.referee })).toEqual([id]);
    expect(await list({ ids: `${first.id},${paid.id}` }).catch(() => 'refused')).toBe('refused');
    const counts = () =>
      valueOf(make(CountReferrals).execute(as('admin'), { query: { customer: referrer } }));
    expect(await counts()).toEqual({
      all: 4,
      waiting: 1,
      'return-period': 0,
      review: 1,
      rewarded: 1,
      refused: 1,
      expired: 0,
    });
    clock.advance(Temporal.Duration.from({ hours: 24 * 11 }));
    expect(await counts()).toMatchObject({ waiting: 0, expired: 1 });
    expect(await list({ view: 'expired' })).toEqual([id]);
  });
});
