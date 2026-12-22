import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { FakeLiveShowcases } from '../../src/modules/engagement/application/testing/in-memory-showcase-counts';
import type { ShowcaseCountDependencies } from '../../src/modules/engagement/application/showcase-count-flow';
import { PurgeExpiredShowcaseCounts } from '../../src/modules/engagement/application/use-cases/purge-expired-showcase-counts.use-case';
import { RecordShowcaseEvents } from '../../src/modules/engagement/application/use-cases/record-showcase-events.use-case';
import { ViewShowcaseStats } from '../../src/modules/engagement/application/use-cases/view-showcase-stats.use-case';
import { PrismaShowcaseCountRepository } from '../../src/modules/engagement/infrastructure/prisma-showcase-count.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The showcase counts (showcases phase 5) as the application role, in both Market fixtures: a
// count is added to in the database (so requests at once lose none), a Market never reads
// another's, the CHECKs refuse negative counts and a malformed scope, the table holds no personal
// column, the admin read answers per showcase, and the purge deletes only rows older than 13
// months. Which showcases are live is storefront's answer (its own specs); here it is a fake.

const T0 = Temporal.Instant.from('2026-12-22T09:00:00Z');
const CHECK = '23514';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('showcase counts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'showcases-db-abcd');
  const anonymousOther = testCallContext(other, 'anonymous', 'showcases-db-oth-abcd');
  const system = testCallContext(market, 'system', 'showcases-db-sys-abcd');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'showcases-db-adm-abcd',
  );
  const quiet = { globalPrivacyControl: false };
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let live: FakeLiveShowcases;
  let deps: ShowcaseCountDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });
  beforeEach(() => {
    clock.set(T0);
    live = new FakeLiveShowcases();
    deps = {
      unitOfWork: db.unitOfWork,
      showcaseCounts: new PrismaShowcaseCountRepository(db.service),
      liveShowcases: live,
      clock,
    };
  });

  const record = () => new RecordShowcaseEvents(gate, deps);
  const purge = () => new PurgeExpiredShowcaseCounts(gate, deps);
  const stats = () => new ViewShowcaseStats(gate, deps);
  /** A new showcase id that is live in the given Markets (ids are never shared between tests). */
  const liveShowcase = (...marketIds: string[]): Id<'StorefrontShowcase'> => {
    const id = ids.next<'StorefrontShowcase'>();
    for (const marketId of marketIds) {
      live.serve(marketId, [...(live.live.get(marketId) ?? []), id]);
    }
    return id;
  };
  const rowsOf = async (showcaseId: string) =>
    (
      await sql.query<{
        market_id: string;
        day: string;
        impressions: number;
        clicks: number;
        cart_adds: number;
        fallback_impressions: number;
      }>(
        `SELECT market_id, to_char(day, 'YYYY-MM-DD') AS day, impressions, clicks,
                cart_adds, fallback_impressions
           FROM engagement.showcase_counts WHERE showcase_id = $1 ORDER BY market_id, day`,
        [showcaseId],
      )
    ).rows;

  it('adds to one row per showcase and UTC day, and starts a new row after midnight UTC', async () => {
    const deals = liveShowcase(code);
    const best = liveShowcase(code);
    await record().execute(anonymous, {
      events: [
        { showcaseId: deals, type: 'impression', fallback: true },
        { showcaseId: deals, type: 'click' },
        { showcaseId: deals, type: 'cart-add' },
        { showcaseId: best, type: 'impression' },
      ],
      ...quiet,
    });
    await record().execute(anonymous, {
      events: [{ showcaseId: deals, type: 'impression' }],
      ...quiet,
    });
    clock.set(Temporal.Instant.from('2026-12-23T00:00:00Z'));
    await record().execute(anonymous, { events: [{ showcaseId: deals, type: 'click' }], ...quiet });

    expect(await rowsOf(deals)).toEqual([
      {
        market_id: code,
        day: '2026-12-22',
        impressions: 2,
        clicks: 1,
        cart_adds: 1,
        fallback_impressions: 1,
      },
      {
        market_id: code,
        day: '2026-12-23',
        impressions: 0,
        clicks: 1,
        cart_adds: 0,
        fallback_impressions: 0,
      },
    ]);
    expect(await rowsOf(best)).toEqual([
      {
        market_id: code,
        day: '2026-12-22',
        impressions: 1,
        clicks: 0,
        cart_adds: 0,
        fallback_impressions: 0,
      },
    ]);
  });

  it('loses no count when requests arrive at once, in either order', async () => {
    const a = liveShowcase(code);
    const b = liveShowcase(code);
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, n) =>
        record().execute(anonymous, {
          events:
            n % 2 === 0
              ? [
                  { showcaseId: a, type: 'impression' },
                  { showcaseId: b, type: 'impression' },
                ]
              : [
                  { showcaseId: b, type: 'impression' },
                  { showcaseId: a, type: 'impression' },
                ],
          ...quiet,
        }),
      ),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    expect((await rowsOf(a))[0]?.impressions).toBe(12);
    expect((await rowsOf(b))[0]?.impressions).toBe(12);
  });

  it('counts only a showcase live in the caller’s Market, and keeps Markets apart', async () => {
    const here = liveShowcase(code);
    const both = liveShowcase(code, other.marketId);
    const elsewhere = liveShowcase(other.marketId);
    await record().execute(anonymous, {
      events: [
        { showcaseId: here, type: 'impression' },
        { showcaseId: both, type: 'impression' },
        { showcaseId: elsewhere, type: 'impression' },
      ],
      ...quiet,
    });
    await record().execute(anonymousOther, {
      events: [{ showcaseId: both, type: 'click' }],
      ...quiet,
    });
    expect((await rowsOf(here)).map((row) => row.market_id)).toEqual([code]);
    expect(await rowsOf(elsewhere)).toEqual([]);
    expect((await rowsOf(both)).map((row) => [row.market_id, row.impressions, row.clicks])).toEqual(
      [
        [code, 1, 0],
        [other.marketId, 0, 1],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );

    const read = await stats().execute(admin, {
      query: { ids: `${both},${elsewhere}`, from: '2026-12-01', to: '2026-12-31' },
    });
    expect(read.ok && read.value.showcases.map((s) => [s.impressions, s.clicks])).toEqual([
      [1, 0],
      [0, 0],
    ]);
  });

  it('counts nothing with Global Privacy Control', async () => {
    const showcase = liveShowcase(code);
    await record().execute(anonymous, {
      events: [{ showcaseId: showcase, type: 'impression' }],
      globalPrivacyControl: true,
    });
    expect(await rowsOf(showcase)).toEqual([]);
  });

  it('reads per showcase and day over a span, totals first', async () => {
    const showcase = liveShowcase(code);
    for (const at of ['2026-12-20T10:00:00Z', '2026-12-21T10:00:00Z', '2026-12-21T11:00:00Z']) {
      clock.set(Temporal.Instant.from(at));
      await record().execute(anonymous, {
        events: [
          { showcaseId: showcase, type: 'impression' },
          { showcaseId: showcase, type: 'click' },
        ],
        ...quiet,
      });
    }
    const read = await stats().execute(admin, {
      query: { ids: showcase, from: '2026-12-21', to: '2026-12-21' },
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value.truncated).toBe(false);
    expect(read.value.showcases).toHaveLength(1);
    const [entry] = read.value.showcases;
    expect([entry?.impressions, entry?.clicks]).toEqual([2, 2]);
    expect(entry?.days.map((d) => [d.day.toString(), d.impressions])).toEqual([['2026-12-21', 2]]);
  });

  it('refuses a negative count and a malformed scope; the table has no personal column', async () => {
    const showcase = liveShowcase(code);
    await record().execute(anonymous, {
      events: [{ showcaseId: showcase, type: 'impression' }],
      ...quiet,
    });
    const code_ = async (work: Promise<unknown>) => {
      try {
        await work;
        return 'ok';
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    expect(
      await code_(
        sql.query('UPDATE engagement.showcase_counts SET impressions = -1 WHERE showcase_id = $1', [
          showcase,
        ]),
      ),
    ).toBe(CHECK);
    expect(
      await code_(
        sql.query('UPDATE engagement.showcase_counts SET clicks = -1 WHERE showcase_id = $1', [
          showcase,
        ]),
      ),
    ).toBe(CHECK);
    expect(
      await code_(
        sql.query('UPDATE engagement.showcase_counts SET cart_adds = -1 WHERE showcase_id = $1', [
          showcase,
        ]),
      ),
    ).toBe(CHECK);
    // A fallback impression is an impression: more of them than impressions is refused.
    expect(
      await code_(
        sql.query(
          'UPDATE engagement.showcase_counts SET fallback_impressions = impressions + 1 WHERE showcase_id = $1',
          [showcase],
        ),
      ),
    ).toBe(CHECK);
    expect(
      await code_(
        owner.query(
          "UPDATE engagement.showcase_counts SET market_id = 'au' WHERE showcase_id = $1",
          [showcase],
        ),
      ),
    ).toBe(CHECK);
    const columns = await owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'engagement' AND table_name = 'showcase_counts' ORDER BY column_name`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'cart_adds',
      'clicks',
      'day',
      'fallback_impressions',
      'impressions',
      'market_id',
      'showcase_id',
      'tenant_id',
      'updated_at',
    ]);
  });

  /** Inserts one count row per (Market, day) for the showcase, as the owner (the purge's input). */
  const seed = async (showcaseId: string, marketIds: string[], days: string[]) => {
    for (const marketId of marketIds) {
      for (const day of days) {
        await owner.query(
          `INSERT INTO engagement.showcase_counts
             (market_id, tenant_id, showcase_id, day, impressions, clicks, updated_at)
           VALUES ($1, 'default', $2, $3, 1, 0, now())`,
          [marketId, showcaseId, day],
        );
      }
    }
  };

  it('purges this Market’s rows older than 13 months, and leaves the other Market’s', async () => {
    const showcase = ids.next<'StorefrontShowcase'>();
    await seed(showcase, [code, other.marketId], ['2025-11-21', '2025-11-22', '2026-12-22']);

    const first = await purge().execute(system, {});
    const second = await purge().execute(system, {});

    expect(first.ok && first.value.showcaseCounts).toBeGreaterThanOrEqual(1);
    expect(second.ok).toBe(true);
    expect((await rowsOf(showcase)).map((row) => `${row.market_id}:${row.day}`)).toEqual(
      [code, other.marketId]
        .sort()
        .flatMap((marketId) =>
          marketId === code
            ? [`${marketId}:2025-11-22`, `${marketId}:2026-12-22`]
            : [`${marketId}:2025-11-21`, `${marketId}:2025-11-22`, `${marketId}:2026-12-22`],
        ),
    );
  });
});
