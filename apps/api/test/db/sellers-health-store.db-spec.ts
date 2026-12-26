import { Temporal, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import {
  SELLER_HEALTH_FORMULA_VERSION,
  SELLER_HEALTH_METRICS,
  computeSellerHealth,
} from '../../src/modules/sellers/domain/seller-health';
import type { SellerHealthDay } from '../../src/modules/sellers/domain/seller-health-days';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaSellerHealthStore } from '../../src/modules/sellers/infrastructure/prisma-seller-health.store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The seller health store on PostgreSQL (seller health package 3), for both Market fixtures, as
// the application role: the counters of a local day and the daily snapshot are set and replaced
// without counting twice, read back by date range, kept apart by Market and seller, and the
// CHECKs refuse a late order that was not ready, stars outside 1 to 5, and a half-scored snapshot.

const T0 = Temporal.Instant.from('2026-11-10T01:00:00Z');
const CHECK = '23514';
const day = (iso: string, patch: Partial<SellerHealthDay> = {}): SellerHealthDay => ({
  day: Temporal.PlainDate.from(iso),
  paidOrders: 12,
  readyOrders: 10,
  lateReadyOrders: 2,
  acceptOrders: 0,
  lateAcceptOrders: 0,
  lostDisputes: 1,
  reviewsApproved: 3,
  ratingStarsSum: 13,
  ...patch,
});

describe.each(TEST_MARKETS)('the seller health store in market %s', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let files: PrismaSellerFileRepository;
  let store: PrismaSellerHealthStore;

  beforeAll(async () => {
    db = createPersistence();
    files = new PrismaSellerFileRepository(db.service);
    store = new PrismaSellerHealthStore(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  async function newSeller(m: MarketContext = market): Promise<Id<'Seller'>> {
    clock.advance(Temporal.Duration.from({ milliseconds: 2 }));
    const sellerId = ids.next<'Seller'>();
    const created = await db.unitOfWork.run(m, async () =>
      ok(
        await files.addWithRoots(
          m,
          SellerFile.create({
            sellerId,
            marketId: m.marketId,
            origin: 'self',
            approvalRequiredAtRegistration: true,
            now: T0,
          }),
        ),
      ),
    );
    if (!created.ok) throw new Error('unreachable');
    return sellerId;
  }

  const run = <T>(m: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork
      .run(m, async () => ok(await work()))
      .then((r) => {
        if (!r.ok) throw new Error('unit failed');
        return r.value;
      });

  it('sets a day, replaces it on a repeat and reads a date range', async () => {
    const seller = await newSeller();
    await run(market, () => store.saveDay(market, seller, day('2026-11-09'), T0));
    await run(market, () => store.saveDay(market, seller, day('2026-11-10'), T0));
    await run(market, () =>
      store.saveDay(market, seller, day('2026-11-10', { paidOrders: 20 }), T0.add({ hours: 1 })),
    );
    const rows = await run(market, () =>
      store.days(
        market,
        seller,
        Temporal.PlainDate.from('2026-11-09'),
        Temporal.PlainDate.from('2026-11-10'),
      ),
    );
    expect(rows.map((r) => [r.day.toString(), r.paidOrders])).toEqual([
      ['2026-11-09', 12],
      ['2026-11-10', 20],
    ]);
    const narrow = await run(market, () =>
      store.days(
        market,
        seller,
        Temporal.PlainDate.from('2026-11-10'),
        Temporal.PlainDate.from('2026-11-10'),
      ),
    );
    expect(narrow).toHaveLength(1);
  });

  it('keeps sellers and Markets apart', async () => {
    const seller = await newSeller();
    const stranger = await newSeller(other);
    await run(market, () => store.saveDay(market, seller, day('2026-11-10'), T0));
    const mine = Temporal.PlainDate.from('2026-11-10');
    expect(await run(other, () => store.days(other, stranger, mine, mine))).toEqual([]);
    expect(await run(market, () => store.days(market, seller, mine, mine))).toHaveLength(1);
  });

  it('stores a scored snapshot and reads it back whole', async () => {
    const seller = await newSeller();
    const inputs = {
      orders: 40,
      sellerCancellations: { count: 0, base: 0 },
      lateReady: { count: 3, base: 40 },
      lateAccept: { count: 0, base: 0 },
      lostDisputes: { count: 0, base: 40 },
      customerRating: { count: 8, averageHundredths: 460 },
      reports: null,
    };
    const health = computeSellerHealth(inputs, {
      minOrders: 10,
      minReviews: 5,
      sellerCancellations: { healthyBelow: 250, atRiskUpTo: 500, zeroAt: 1000 },
      lateReady: { healthyBelow: 400, atRiskUpTo: 1000, zeroAt: 2000 },
      lateAccept: { healthyBelow: 400, atRiskUpTo: 1000, zeroAt: 2000 },
      lostDisputes: { healthyBelow: 50, atRiskUpTo: 100, zeroAt: 200 },
      customerRating: { healthyFrom: 400, atRiskFrom: 350, best: 500, zeroAt: 100 },
      reports: { healthyBelow: 1, atRiskUpTo: 2, zeroAt: 5 },
    });
    const snapshot = { day: Temporal.PlainDate.from('2026-11-10'), health, inputs, computedAt: T0 };
    await run(market, () => store.saveSnapshot(market, seller, snapshot));
    await run(market, () => store.saveSnapshot(market, seller, snapshot));
    const back = await run(market, () =>
      store.snapshots(market, seller, snapshot.day, snapshot.day),
    );
    expect(back).toHaveLength(1);
    expect(back[0]).toEqual(snapshot);
  });

  it('purges counters and snapshots before a date, in this Market only', async () => {
    const mine = await newSeller();
    const theirs = await newSeller(other);
    const OLD = '2025-01-05';
    const KEPT = '2026-11-01';
    const newSnapshot = (iso: string) => {
      const inputs = {
        orders: 3,
        sellerCancellations: { count: 0, base: 0 },
        lateReady: { count: 0, base: 0 },
        lateAccept: { count: 0, base: 0 },
        lostDisputes: { count: 0, base: 3 },
        customerRating: { count: 0, averageHundredths: 0 },
        reports: null,
      };
      const health = computeSellerHealth(inputs, {
        minOrders: 10,
        minReviews: 5,
        sellerCancellations: { healthyBelow: 250, atRiskUpTo: 500, zeroAt: 1000 },
        lateReady: { healthyBelow: 400, atRiskUpTo: 1000, zeroAt: 2000 },
        lateAccept: { healthyBelow: 400, atRiskUpTo: 1000, zeroAt: 2000 },
        lostDisputes: { healthyBelow: 50, atRiskUpTo: 100, zeroAt: 200 },
        customerRating: { healthyFrom: 400, atRiskFrom: 350, best: 500, zeroAt: 100 },
        reports: { healthyBelow: 1, atRiskUpTo: 2, zeroAt: 5 },
      });
      return { day: Temporal.PlainDate.from(iso), health, inputs, computedAt: T0 };
    };
    for (const [m, seller] of [
      [market, mine],
      [other, theirs],
    ] as const) {
      for (const iso of [OLD, KEPT]) {
        await run(m, () => store.saveDay(m, seller, day(iso), T0));
        await run(m, () => store.saveSnapshot(m, seller, newSnapshot(iso)));
      }
    }
    const from = Temporal.PlainDate.from('2025-01-01');
    const to = Temporal.PlainDate.from('2026-12-31');
    const gone = await run(market, () =>
      store.purgeBefore(market, Temporal.PlainDate.from('2026-01-01')),
    );
    // Other tests may have left older rows in the Market, so at least ours went.
    expect(gone.days).toBeGreaterThanOrEqual(1);
    expect(gone.snapshots).toBeGreaterThanOrEqual(1);
    expect(
      (await run(market, () => store.days(market, mine, from, to))).map((d) => d.day.toString()),
    ).toEqual([KEPT]);
    expect(
      (await run(market, () => store.snapshots(market, mine, from, to))).map((d) =>
        d.day.toString(),
      ),
    ).toEqual([KEPT]);
    expect(
      (await run(other, () => store.days(other, theirs, from, to))).map((d) => d.day.toString()),
    ).toEqual([OLD, KEPT]);
    expect(
      (await run(other, () => store.snapshots(other, theirs, from, to))).map((d) =>
        d.day.toString(),
      ),
    ).toEqual([OLD, KEPT]);
    // A repeat finds nothing of ours left to delete and keeps the kept rows.
    await run(market, () => store.purgeBefore(market, Temporal.PlainDate.from('2026-01-01')));
    expect(await run(market, () => store.days(market, mine, from, to))).toHaveLength(1);
  });

  it('stores a New snapshot without a score', async () => {
    const seller = await newSeller();
    const inputs = {
      orders: 2,
      sellerCancellations: { count: 0, base: 0 },
      lateReady: { count: 0, base: 2 },
      lateAccept: { count: 0, base: 0 },
      lostDisputes: { count: 0, base: 2 },
      customerRating: { count: 0, averageHundredths: 0 },
      reports: null,
    };
    const health = {
      kind: 'new' as const,
      metrics: [{ metric: 'late-ready' as const, kind: 'no-data' as const }],
      formulaVersion: 'v1',
    };
    const snapshot = { day: Temporal.PlainDate.from('2026-11-10'), health, inputs, computedAt: T0 };
    await run(market, () => store.saveSnapshot(market, seller, snapshot));
    const back = await run(market, () =>
      store.snapshots(market, seller, snapshot.day, snapshot.day),
    );
    expect(back[0]?.health).toMatchObject({ kind: 'new' });
  });

  it('answers the newest summary of each listed seller in the range, in this Market only', async () => {
    const both = await newSeller();
    const stale = await newSeller();
    const none = await newSeller();
    const foreign = await newSeller(other);
    const inputs = {
      orders: 12,
      sellerCancellations: { count: 0, base: 0 },
      lateReady: { count: 0, base: 12 },
      lateAccept: { count: 0, base: 0 },
      lostDisputes: { count: 0, base: 12 },
      customerRating: { count: 0, averageHundredths: 0 },
      reports: null,
    };
    const scored = {
      kind: 'scored' as const,
      band: 'unhealthy' as const,
      score: 20,
      lowestMetric: 'late-ready' as const,
      metrics: [
        {
          metric: 'late-ready' as const,
          kind: 'scored' as const,
          band: 'unhealthy' as const,
          score: 20,
        },
      ],
      formulaVersion: 'v1',
    };
    const fresh = { kind: 'new' as const, metrics: [], formulaVersion: 'v1' };
    const snap = (iso: string, health: typeof scored | typeof fresh) => ({
      day: Temporal.PlainDate.from(iso),
      health,
      inputs,
      computedAt: T0,
    });
    await run(market, () => store.saveSnapshot(market, both, snap('2026-11-09', scored)));
    await run(market, () => store.saveSnapshot(market, both, snap('2026-11-10', fresh)));
    await run(market, () => store.saveSnapshot(market, stale, snap('2026-11-01', scored)));
    await run(other, () => store.saveSnapshot(other, foreign, snap('2026-11-10', scored)));

    const from = Temporal.PlainDate.from('2026-11-08');
    const to = Temporal.PlainDate.from('2026-11-11');
    const found = await run(market, () =>
      store.latest(market, [both, stale, none, foreign], from, to),
    );

    expect([...found.keys()]).toEqual([both]);
    expect(found.get(both)).toEqual({
      day: Temporal.PlainDate.from('2026-11-10'),
      kind: 'new',
      band: null,
      score: null,
      lowestMetric: null,
    });
    const scoredBack = await run(market, () =>
      store.latest(market, [both], from, Temporal.PlainDate.from('2026-11-09')),
    );
    expect(scoredBack.get(both)).toEqual({
      day: Temporal.PlainDate.from('2026-11-09'),
      kind: 'scored',
      band: 'unhealthy',
      score: 20,
      lowestMetric: 'late-ready',
    });
    expect(await run(market, () => store.latest(market, [], from, to))).toEqual(new Map());
  });

  it('queues the sellers whose newest snapshot is unhealthy, worst first, in this Market only', async () => {
    const a = await newSeller();
    const recovered = await newSeller();
    const c = await newSeller();
    const old = await newSeller();
    const foreign = await newSeller(other);
    const inputs = {
      orders: 12,
      sellerCancellations: { count: 0, base: 0 },
      lateReady: { count: 0, base: 12 },
      lateAccept: { count: 0, base: 0 },
      lostDisputes: { count: 0, base: 12 },
      customerRating: { count: 0, averageHundredths: 0 },
      reports: null,
    };
    const bad = (score: number) => ({
      kind: 'scored' as const,
      band: 'unhealthy' as const,
      score,
      lowestMetric: 'late-ready' as const,
      metrics: [],
      formulaVersion: 'v1',
    });
    const good = { ...bad(90), band: 'healthy' as const };
    const snap = (iso: string, health: ReturnType<typeof bad> | typeof good) => ({
      day: Temporal.PlainDate.from(iso),
      health,
      inputs,
      computedAt: T0,
    });
    await run(market, () => store.saveSnapshot(market, a, snap('2026-11-10', bad(20))));
    await run(market, () => store.saveSnapshot(market, recovered, snap('2026-11-09', bad(10))));
    await run(market, () => store.saveSnapshot(market, recovered, snap('2026-11-10', good)));
    await run(market, () => store.saveSnapshot(market, c, snap('2026-11-10', bad(5))));
    await run(market, () => store.saveSnapshot(market, old, snap('2026-11-01', bad(1))));
    await run(other, () => store.saveSnapshot(other, foreign, snap('2026-11-10', bad(2))));

    const queue = await run(market, () =>
      store.unhealthy(
        market,
        Temporal.PlainDate.from('2026-11-08'),
        Temporal.PlainDate.from('2026-11-11'),
      ),
    );

    const mine = new Set([a, recovered, c, old, foreign]);
    expect(
      queue.sellers.filter((x) => mine.has(x.sellerId)).map((x) => [x.sellerId, x.score]),
    ).toEqual([
      [c, 5],
      [a, 20],
    ]);
    expect(queue.sellers[0]).toMatchObject({ band: 'unhealthy', lowestMetric: 'late-ready' });
    expect(queue.truncated).toBe(false);
  });

  it('caps the queue and says truncated when more sellers are unhealthy than the cap', async () => {
    const sellers = [await newSeller(), await newSeller(), await newSeller()];
    const inputs = {
      orders: 12,
      sellerCancellations: { count: 0, base: 0 },
      lateReady: { count: 0, base: 12 },
      lateAccept: { count: 0, base: 0 },
      lostDisputes: { count: 0, base: 12 },
      customerRating: { count: 0, averageHundredths: 0 },
      reports: null,
    };
    const scores = [30, 10, 20];
    for (const [i, seller] of sellers.entries()) {
      await run(market, () =>
        store.saveSnapshot(market, seller, {
          day: Temporal.PlainDate.from('2026-12-02'),
          health: {
            kind: 'scored' as const,
            band: 'unhealthy' as const,
            score: scores[i]!,
            lowestMetric: 'late-ready' as const,
            metrics: [],
            formulaVersion: 'v1',
          },
          inputs,
          computedAt: T0,
        }),
      );
    }
    const from = Temporal.PlainDate.from('2026-12-01');
    const to = Temporal.PlainDate.from('2026-12-03');

    const capped = await run(market, () => store.unhealthy(market, from, to, 2));
    expect(capped.truncated).toBe(true);
    expect(capped.sellers.map((x) => [x.sellerId, x.score])).toEqual([
      [sellers[1], 10],
      [sellers[2], 20],
    ]);

    const roomy = await run(market, () => store.unhealthy(market, from, to, 3));
    expect(roomy.truncated).toBe(false);
    expect(roomy.sellers).toHaveLength(3);
  });

  // The CHECK repeats the list of the domain. A metric added there without a migration made every
  // score it set fail to save (late-accept, 2026-11-30 to 2026-12-26).
  it.each(SELLER_HEALTH_METRICS)('stores a score whose lowest metric is %s', async (metric) => {
    const seller = await newSeller();
    const health = {
      kind: 'scored' as const,
      band: 'at-risk' as const,
      score: 50,
      lowestMetric: metric,
      metrics: [{ metric, kind: 'scored' as const, band: 'at-risk' as const, score: 50 }],
      formulaVersion: SELLER_HEALTH_FORMULA_VERSION,
    };
    const inputs = {
      orders: 12,
      sellerCancellations: { count: 0, base: 0 },
      lateReady: { count: 0, base: 12 },
      lateAccept: { count: 0, base: 12 },
      lostDisputes: { count: 0, base: 12 },
      customerRating: { count: 0, averageHundredths: 0 },
      reports: null,
    };
    const snapshot = { day: Temporal.PlainDate.from('2026-11-10'), health, inputs, computedAt: T0 };
    await run(market, () => store.saveSnapshot(market, seller, snapshot));
    expect(
      await run(market, () => store.snapshots(market, seller, snapshot.day, snapshot.day)),
    ).toEqual([snapshot]);
  });

  it('allows exactly the metrics of the domain as the lowest metric', async () => {
    const found = await sql.query<{ definition: string; convalidated: boolean }>(
      `SELECT pg_get_constraintdef(oid) AS definition, convalidated FROM pg_constraint
       WHERE conname = 'seller_health_snapshots_metric_check'
         AND conrelid = 'sellers.seller_health_snapshots'::regclass`,
    );
    expect(found.rows).toHaveLength(1);
    const allowed = [...found.rows[0]!.definition.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(allowed.sort()).toEqual([...SELLER_HEALTH_METRICS].sort());
    expect(found.rows[0]!.convalidated).toBe(true);
  });

  it('refuses rows the rules forbid', async () => {
    const seller = await newSeller();
    const insert = (patch: Record<string, unknown>) => {
      const row: Record<string, unknown> = {
        market_id: market.marketId,
        tenant_id: market.tenantId,
        seller_id: seller,
        day: '2026-11-11',
        paid_orders: 5,
        ready_orders: 4,
        late_ready_orders: 1,
        lost_disputes: 0,
        reviews_approved: 2,
        rating_stars_sum: 9,
        recounted_at: T0.toString(),
        ...patch,
      };
      const keys = Object.keys(row);
      return sql
        .query(
          `INSERT INTO sellers.seller_health_days (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        )
        .then(
          () => 'ok',
          (error: { code?: string }) => error.code ?? 'error',
        );
    };
    expect(await insert({ late_ready_orders: 5 })).toBe(CHECK);
    expect(await insert({ rating_stars_sum: 11 })).toBe(CHECK);
    expect(await insert({ rating_stars_sum: 1 })).toBe(CHECK);
    expect(await insert({ paid_orders: -1 })).toBe(CHECK);
    expect(await insert({ day: '2026-11-12' })).toBe('ok');

    const snap = (patch: Record<string, unknown>) => {
      const row: Record<string, unknown> = {
        market_id: market.marketId,
        tenant_id: market.tenantId,
        seller_id: seller,
        day: '2026-11-13',
        kind: 'scored',
        band: 'healthy',
        score: 80,
        lowest_metric: 'late-ready',
        formula_version: 'v1',
        metrics: '{}',
        computed_at: T0.toString(),
        ...patch,
      };
      const keys = Object.keys(row);
      return sql
        .query(
          `INSERT INTO sellers.seller_health_snapshots (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        )
        .then(
          () => 'ok',
          (error: { code?: string }) => error.code ?? 'error',
        );
    };
    expect(await snap({ band: null })).toBe(CHECK);
    expect(await snap({ kind: 'new' })).toBe(CHECK);
    expect(await snap({ score: 101 })).toBe(CHECK);
    expect(await snap({ lowest_metric: 'speed' })).toBe(CHECK);
    expect(await snap({ kind: 'new', band: null, score: null, lowest_metric: null })).toBe('ok');
  });
});
