import { ok, err, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { LedgerDependencies } from '../../src/modules/loyalty/application/loyalty-dependencies';
import { makeReward } from '../../src/modules/loyalty/application/make-reward';
import {
  forgetBuyer,
  giveForOrder,
  settlePart,
  type ForgetBuyerDependencies,
} from '../../src/modules/loyalty/application/points-ledger';
import type { MakeRefusal } from '../../src/modules/loyalty/application/ports/reward-makers';
import type { DueRedemption } from '../../src/modules/loyalty/application/ports/redemption.repository';
import { redeemPoints } from '../../src/modules/loyalty/application/redeem-flow';
import type {
  MakeRewardDependencies,
  RedeemDependencies,
} from '../../src/modules/loyalty/application/redemption-dependencies';
import { LOYALTY_EVENTS } from '../../src/modules/loyalty/domain/events';
import { rewardJson } from '../../src/modules/loyalty/domain/rewards';
import { ConfigLoyaltyPolicy } from '../../src/modules/loyalty/infrastructure/config-loyalty-policy';
import { LateBoundRewardMakers } from '../../src/modules/loyalty/infrastructure/late-bound-reward-makers';
import { PrismaActivityRepository } from '../../src/modules/loyalty/infrastructure/prisma-activity.repository';
import { PrismaCorrectionsRepository } from '../../src/modules/loyalty/infrastructure/prisma-corrections.repository';
import { PrismaMemberPointsReader } from '../../src/modules/loyalty/infrastructure/prisma-member-points.reader';
import { PrismaPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-points.repository';
import { PrismaProgramRepository } from '../../src/modules/loyalty/infrastructure/prisma-program.repository';
import { PrismaRedemptionRepository } from '../../src/modules/loyalty/infrastructure/prisma-redemption.repository';
import { ClosedShopPointsGate } from '../../src/modules/loyalty/infrastructure/closed-shop-points-gate';
import { PrismaShopPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-shop-points.repository';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, modelMap, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';
import { truncateRefusal } from './truncate-support';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Points turned into rewards as the application role (marketing PR 6.3): requests at once, the points
// back once, erasure, and what the checks, triggers and grants refuse whoever writes. Each Market runs
// under an id of its own, like test/db/loyalty-program.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const [CHECK, DENIED, RESTRICT, UNIQUE] = ['23514', '42501', '23001', '23505'];
const REWARD = '01990000-0000-7000-8000-000000000001' as Id<'LoyaltyReward'>;

describe.each(TEST_MARKETS)('redemptions with the settings of market %s (database)', (code) => {
  const market = testMarketContext(`${code}_RDM`, PLATFORM_TENANT_ID);
  const { marketId } = market;
  const own = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(marketOf(code))!;
  const { currency } = own;
  const system = testCallContext(market, 'system');
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let deps: RedeemDependencies &
    MakeRewardDependencies &
    LedgerDependencies &
    ForgetBuyerDependencies;
  let refusal: MakeRefusal | null;

  const next = <K extends string>() => ids.next() as string as Id<K>;
  const session = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: next<'Session'>(),
        sellerId: null,
      }),
    );

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    const catalogue = new EventCatalogue();
    catalogue.register('loyalty', LOYALTY_EVENTS);
    catalogue.seal();
    const makers = new LateBoundRewardMakers();
    makers.bind('STORE_CREDIT', {
      offered: (_context, benefits) => Promise.resolve(benefits.map(() => true)),
      make: () => Promise.resolve(refusal === null ? ok({ madeId: next() }) : err(refusal)),
    });
    deps = {
      unitOfWork: db.unitOfWork,
      points: new PrismaPointsRepository(db.service, ids),
      programs: new PrismaProgramRepository(db.service),
      redemptions: new PrismaRedemptionRepository(db.service),
      activities: new PrismaActivityRepository(db.service),
      shopPoints: new PrismaShopPointsRepository(db.service),
      shopGate: new ClosedShopPointsGate(),
      corrections: new PrismaCorrectionsRepository(db.service),
      past: {
        hasOrdered: () => Promise.resolve(false),
        hasReturned: () => Promise.resolve(false),
      },
      policy: {
        program: () => ({ ...own, enabled: true }),
        taxConfirmed: () => Promise.resolve(true),
        settings: () => own,
        shopPoints: () => null,
      },
      makers,
      plans: { planNow: () => Promise.resolve(null), named: () => Promise.resolve([]) },
      checks: { objection: () => Promise.resolve(null) },
      outbox: new PrismaOutboxWriterFactory(
        modelMap,
        db.service,
        catalogue,
        ids,
        NO_PERMISSION_KEYS,
      ).forModule('loyalty'),
      ids,
      clock,
    };
    const reward = {
      id: REWARD,
      on: true,
      points: 600,
      perMonth: null,
      perYear: null,
      benefit: { kind: 'STORE_CREDIT' as const, amountMinor: 500n },
    };
    await sql.query(
      `INSERT INTO loyalty.program_versions (market_id, tenant_id, version, currency, rates,
         rewards, expiry_months, worse, effective_from, published_at, published_by_account_id)
       VALUES ($1, $2, 1, $3, $4, $5, 12, false, $6, $6, $7)`,
      [
        marketId,
        PLATFORM_TENANT_ID,
        currency,
        JSON.stringify({ rows: [{ fromMinor: 0, on: true, base: 100, plans: {} }] }),
        JSON.stringify([rewardJson(reward)]),
        T0.toString(),
        next(),
      ],
    );
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    refusal = null;
  });

  /** A buyer with usable points, earned by an order. */
  const buyerWith = async (points: bigint) => {
    const accountId = next<'Account'>();
    const sellerOrderId = next<'SellerOrder'>();
    await giveForOrder(deps, market, {
      orderId: next<'Order'>(),
      accountId,
      currency,
      placedAt: T0,
      programVersion: 1,
      plan: null,
      rate: 100,
      month: '2027-03-01',
      activities: null,
      parts: [{ sellerId: next<'Seller'>(), sellerOrderId, goods: points * 100n, points }],
    });
    await settlePart(deps, market, sellerOrderId, {
      refundedGoods: 0n,
      disputeLost: false,
      final: true,
    });
    return { accountId, context: session(accountId) };
  };
  const redeem = (context: CallContext, requestKey: string = next()) =>
    redeemPoints(deps, context, { rewardId: REWARD, programVersion: 1, requestKey });
  const held = async (context: CallContext) => {
    const result = await redeem(context);
    if (!result.ok) throw new Error(result.error.code);
    return result.value.id;
  };
  const rows = async (statement: string, ...values: unknown[]) =>
    (await sql.query<Record<string, unknown>>(statement, [marketId, ...values])).rows;
  const available = async (accountId: string) =>
    (
      await rows(
        'SELECT available FROM loyalty.accounts WHERE market_id = $1 AND account_id = $2',
        accountId,
      )
    )[0]?.available;
  const spent = async (accountId: string) =>
    (
      await rows(
        `SELECT available_delta AS delta, source_step AS step FROM loyalty.point_entries
          WHERE market_id = $1 AND account_id = $2 AND kind = 'SPEND' ORDER BY seq`,
        accountId,
      )
    ).map(({ delta, step }) => `${String(step)}:${String(delta)}`);

  it('takes the points once for one key, and writes one event with it', async () => {
    const { accountId, context } = await buyerWith(2000n);
    const key = next();
    const answers = await Promise.all([1, 2, 3].map(() => redeem(context, key)));
    const taken = answers.map((answer) => (answer.ok ? answer.value.id : answer.error.code));
    expect(new Set(taken).size).toBe(1);
    expect(await spent(accountId)).toEqual(['0:-600']);
    expect(await available(accountId)).toBe('1400');
    expect(
      await rows(
        'SELECT type, payload FROM loyalty.outbox WHERE market_id = $1 AND aggregate_id = $2',
        taken[0],
      ),
    ).toEqual([{ type: 'loyalty.reward-requested.v1', payload: { redemptionId: taken[0] } }]);
  });

  it('never lets two requests at once spend the same points', async () => {
    const { accountId, context } = await buyerWith(1000n);
    const answers = await Promise.all([1, 2, 3].map(() => redeem(context)));
    expect(answers.map((answer) => (answer.ok ? 'ok' : answer.error.code)).sort()).toEqual([
      'loyalty.not-enough-points',
      'loyalty.not-enough-points',
      'ok',
    ]);
    expect(await available(accountId)).toBe('400');
  });

  it('makes the reward or gives the points back, once, whoever tries at once', async () => {
    const { accountId, context } = await buyerWith(1200n);
    const made = await held(context);
    const makes = await Promise.all([1, 2, 3].map(() => makeReward(deps, system, made)));
    expect(makes.sort()).toEqual(['done', 'nothing-to-do', 'nothing-to-do']);
    expect(await available(accountId)).toBe('600');

    refusal = { retry: false, code: 'wallet.disabled' };
    const refused = await held(context);
    const backs = await Promise.all([1, 2, 3].map(() => makeReward(deps, system, refused)));
    expect(backs.sort()).toEqual(['nothing-to-do', 'nothing-to-do', 'returned']);
    expect(await available(accountId)).toBe('600');
    expect(await spent(accountId)).toEqual(['0:-600', '0:-600', '1:600']);
    const seen = await rows(
      `SELECT state, refusal, made_id IS NOT NULL AS made, check_at FROM loyalty.redemptions
        WHERE market_id = $1 AND account_id = $2 ORDER BY state`,
      accountId,
    );
    expect(seen).toEqual([
      { state: 'DONE', refusal: null, made: true, check_at: null },
      { state: 'RETURNED', refusal: 'NOT_AVAILABLE', made: false, check_at: null },
    ]);
  });

  it('counts as users of points only buyers whose points did not all go back', async () => {
    const start = T0.add({ hours: 72 });
    clock.set(start);
    try {
      refusal = { retry: false, code: 'wallet.disabled' };
      const back = await buyerWith(600n);
      expect(await makeReward(deps, system, await held(back.context))).toBe('returned');
      await held((await buyerWith(600n)).context);
      const reader = new PrismaMemberPointsReader(db.service);
      const end = start.add({ hours: 1 });
      const read = await db.unitOfWork.run(market, async () =>
        ok({
          used: (await reader.moved(market, start, end)).used,
          users: await reader.movers(market, 'SPEND', start, end, 100),
        }),
      );
      expect(read).toEqual(ok({ used: 600n, users: 1 }));
    } finally {
      clock.set(T0);
    }
  });

  it('finds what is due by its time, in its own Market only', async () => {
    const { context } = await buyerWith(600n);
    const id = await held(context);
    const due = async (now: Temporal.Instant, target = market) => {
      const read = await db.unitOfWork.run(target, async () =>
        ok(await deps.redemptions.due(target, now, null, 100)),
      );
      return read.ok ? read.value.map(({ id: found }) => found) : [];
    };
    const later = T0.add({ hours: 1 });
    const second = await held((await buyerWith(600n)).context);
    expect(await due(later)).toContain(id);
    expect(await due(T0.subtract({ hours: 1 }))).toEqual([]);
    expect(await due(later, testMarketContext(`${code}_RDO`, PLATFORM_TENANT_ID))).toEqual([]);
    const page = async (after: DueRedemption | null) => {
      const read = await db.unitOfWork.run(market, async () =>
        ok(await deps.redemptions.due(market, later, after, 1)),
      );
      return read.ok ? read.value[0] : undefined;
    };
    const walked: string[] = [];
    for (let one = await page(null); one !== undefined; one = await page(one)) walked.push(one.id);
    // Each once, in the order of their time; other tests left some too.
    expect(walked).toEqual(await due(later));
    expect(walked).toEqual(expect.arrayContaining([id, second]));
    for (const one of walked) await makeReward(deps, system, one as typeof id);
    expect(await due(later)).toEqual([]);
  });

  it('reads the newest of one buyer first, also when two were made at one moment', async () => {
    const { accountId, context } = await buyerWith(2000n);
    const made = [await held(context), await held(context), await held(context)];
    await held((await buyerWith(600n)).context);
    const newest = async (limit: number, target = market) => {
      const read = await db.unitOfWork.run(target, async () =>
        ok(await deps.redemptions.newest(target, accountId, limit)),
      );
      return read.ok ? read.value.map(({ id }) => id) : [];
    };
    expect(await newest(5)).toEqual([...made].sort().reverse());
    expect(await newest(2)).toHaveLength(2);
    expect(await newest(5, testMarketContext(`${code}_RDO`, PLATFORM_TENANT_ID))).toEqual([]);
  });

  it('ends what an erased buyer was waiting for', async () => {
    const { accountId, context } = await buyerWith(1000n);
    const id = await held(context);
    expect(await forgetBuyer(deps, market, accountId)).toEqual({ closed: true });
    expect(await makeReward(deps, system, id)).toBe('nothing-to-do');
    expect(await available(accountId)).toBe('0');
    expect(await redeem(context)).toEqual(err({ code: 'loyalty.not-enough-points' }));
    const [row] = await rows(
      'SELECT state FROM loyalty.redemptions WHERE market_id = $1 AND id = $2',
      id,
    );
    expect(row).toEqual({ state: 'ENDED' });
  });

  it('keeps every press of the stop switch, and lets one of two admins through', async () => {
    const run = <T>(work: () => Promise<T>) =>
      db.unitOfWork.run(market, async () => ok(await work()));
    expect(await run(() => deps.redemptions.switchState(market))).toEqual(
      ok({ version: 0, on: true }),
    );
    const set = () =>
      run(() => deps.redemptions.setSwitch(market, { version: 1, on: false }, next(), T0));
    const both = await Promise.all([set(), set()]);
    expect(both.map((answer) => answer.ok && answer.value).sort()).toEqual([false, true]);
    expect(await run(() => deps.redemptions.switchState(market))).toEqual(
      ok({ version: 1, on: false }),
    );
    await run(() => deps.redemptions.setSwitch(market, { version: 2, on: true }, next(), T0));
  });

  describe('what the database refuses', () => {
    const change = (id: string, set: string, client = sql) =>
      client.query(`UPDATE loyalty.redemptions SET ${set} WHERE market_id = $1 AND id = $2`, [
        marketId,
        id,
      ]);
    const refused = (work: Promise<unknown>, state: string | undefined) =>
      expect(work).rejects.toMatchObject({ code: state });

    it('a redemption without its points, and points back without a return', async () => {
      const { accountId, context } = await buyerWith(1200n);
      const id = await held(context);
      const settled = `check_at = NULL, settled_at = '${T0.toString()}'`;
      // At commit: the points did not come back.
      await refused(change(id, `state = 'RETURNED', refusal = 'STOPPED', ${settled}`), CHECK);
      await refused(change(id, `state = 'DONE', ${settled}`), CHECK);
      // Not erased.
      await refused(change(id, `state = 'ENDED', ${settled}`), CHECK);
      await refused(change(id, `state = 'HELD', made_id = gen_random_uuid()`), CHECK);
      const copy = `INSERT INTO loyalty.redemptions (id, market_id, tenant_id, account_id, request_key,
          program_version, reward_id, kind, points, currency, benefit, state, attempts, check_at, created_at)
        SELECT gen_random_uuid(), market_id, tenant_id, account_id, %KEY%, program_version, reward_id,
          %KIND%, points, currency, benefit, state, attempts, check_at, created_at
          FROM loyalty.redemptions WHERE market_id = $1 AND id = $2`;
      const insert = (key: string, kind: string) =>
        sql.query(copy.replace('%KEY%', key).replace('%KIND%', kind), [marketId, id]);
      await refused(insert('gen_random_uuid()', 'kind'), CHECK);
      await refused(insert('request_key', 'kind'), UNIQUE);
      await refused(insert('gen_random_uuid()', "'COUPON'"), CHECK);
      const entry = (step: number, delta: number) =>
        sql.query(
          `INSERT INTO loyalty.point_entries (id, market_id, tenant_id, account_id, seq, kind,
             pending_delta, available_delta, pending_after, available_after, source_kind, source_id,
             source_step, redemption_id, recorded_at)
           VALUES (gen_random_uuid(), $1, $2, $3, 4, 'SPEND', 0, $4::int, 0, 600 + $4::int,
             'REDEMPTION', $5, $6, $5, now())`,
          [marketId, PLATFORM_TENANT_ID, accountId, delta, id, step],
        );
      await refused(entry(0, -600), UNIQUE);
      await refused(entry(1, 600), CHECK);
      await refused(entry(2, 600), CHECK);
      expect(await available(accountId)).toBe('600');
    });

    it('a change of what was promised, of what is settled, and any removal', async () => {
      const { context } = await buyerWith(600n);
      const id = await held(context);
      const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      try {
        await refused(change(id, 'points = 1'), DENIED);
        await refused(change(id, 'points = 1', owner), RESTRICT);
        await refused(change(id, 'attempts = -1', owner), RESTRICT);
        expect(await makeReward(deps, system, id)).toBe('done');
        await refused(change(id, `check_at = NULL`), RESTRICT);
        const remove = 'DELETE FROM loyalty.redemptions WHERE market_id = $1';
        await refused(sql.query(remove, [marketId]), DENIED);
        await refused(owner.query(remove, [marketId]), RESTRICT);
        expect(await truncateRefusal(owner, 'loyalty.redemptions')).toBe(RESTRICT);
        await refused(sql.query('UPDATE loyalty.redemption_switches SET "on" = false'), DENIED);
        expect(await truncateRefusal(owner, 'loyalty.redemption_switches')).toBe(RESTRICT);
      } finally {
        await owner.end();
      }
    });
  });
});
