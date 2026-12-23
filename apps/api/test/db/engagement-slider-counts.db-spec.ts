import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { FakeLiveSlides } from '../../src/modules/engagement/application/testing/in-memory-slider-counts';
import type { SliderCountDependencies } from '../../src/modules/engagement/application/slider-count-flow';
import { PurgeExpiredSliderCounts } from '../../src/modules/engagement/application/use-cases/purge-expired-slider-counts.use-case';
import { RecordSliderEvents } from '../../src/modules/engagement/application/use-cases/record-slider-events.use-case';
import { ViewSliderStats } from '../../src/modules/engagement/application/use-cases/view-slider-stats.use-case';
import { PrismaSliderCountRepository } from '../../src/modules/engagement/infrastructure/prisma-slider-count.repository';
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

// The slider counts (slider PR 4.1) as the application role, in both Market fixtures: a count is
// added to in the database (so requests at once lose none), one row per slider, slide, screen
// class and UTC day, a Market never reads another's, the CHECKs refuse negative counts, an unknown
// screen class and a malformed scope, the table holds no personal column, the admin read adds up
// per slide and screen class and per day in the database, and the purge deletes only rows older
// than 13 months. Which slides are live is storefront's answer (its own specs); here it is a fake.

const T0 = Temporal.Instant.from('2026-12-23T09:00:00Z');
const CHECK = '23514';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('slider counts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'sliders-db-abcd');
  const anonymousOther = testCallContext(other, 'anonymous', 'sliders-db-oth-abcd');
  const system = testCallContext(market, 'system', 'sliders-db-sys-abcd');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'sliders-db-adm-abcd',
  );
  const quiet = { globalPrivacyControl: false };
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let live: FakeLiveSlides;
  let deps: SliderCountDependencies;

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
    live = new FakeLiveSlides();
    deps = {
      unitOfWork: db.unitOfWork,
      sliderCounts: new PrismaSliderCountRepository(db.service),
      liveSlides: live,
      clock,
    };
  });

  const record = () => new RecordSliderEvents(gate, deps);
  const purge = () => new PurgeExpiredSliderCounts(gate, deps);
  const stats = () => new ViewSliderStats(gate, deps);
  /**
   * A new slider id with `count` new slide ids, live in the given Markets (ids are never shared
   * between tests).
   */
  const liveSlider = (count: number, ...marketIds: string[]) => {
    const sliderId = ids.next<'StorefrontSlider'>();
    const slideIds = Array.from({ length: count }, () => ids.next<'StorefrontSlide'>());
    for (const marketId of marketIds) live.serve(marketId, sliderId, slideIds);
    return { sliderId, slideIds };
  };
  const send = (
    context: typeof anonymous,
    device: string,
    events: { sliderId: string; slideId: string; type: string }[],
  ) => record().execute(context, { device, events, ...quiet });
  const rowsOf = async (sliderId: string) =>
    (
      await sql.query<{
        market_id: string;
        slide_id: string;
        device: string;
        day: string;
        impressions: number;
        clicks: number;
      }>(
        `SELECT market_id, slide_id, device, to_char(day, 'YYYY-MM-DD') AS day, impressions, clicks
           FROM engagement.slider_counts WHERE slider_id = $1
          ORDER BY market_id, day, slide_id, device`,
        [sliderId],
      )
    ).rows;

  it('adds to one row per slide, screen class and UTC day, and starts a new row after midnight UTC', async () => {
    const {
      sliderId,
      slideIds: [a, b],
    } = liveSlider(2, code);
    await send(anonymous, 'phone', [
      { sliderId, slideId: a!, type: 'impression' },
      { sliderId, slideId: a!, type: 'click' },
      { sliderId, slideId: b!, type: 'impression' },
    ]);
    await send(anonymous, 'desktop', [{ sliderId, slideId: a!, type: 'impression' }]);
    await send(anonymous, 'phone', [{ sliderId, slideId: a!, type: 'impression' }]);
    clock.set(Temporal.Instant.from('2026-12-24T00:00:00Z'));
    await send(anonymous, 'phone', [{ sliderId, slideId: a!, type: 'click' }]);

    const expected = [
      [a!, 'desktop', '2026-12-23', 1, 0],
      [a!, 'phone', '2026-12-23', 2, 1],
      [b!, 'phone', '2026-12-23', 1, 0],
      [a!, 'phone', '2026-12-24', 0, 1],
    ];
    expect(
      (await rowsOf(sliderId)).map((row) => [
        row.slide_id,
        row.device,
        row.day,
        row.impressions,
        row.clicks,
      ]),
    ).toEqual(
      expected.sort((x, y) =>
        x[2] !== y[2]
          ? String(x[2]).localeCompare(String(y[2]))
          : x[0] !== y[0]
            ? String(x[0]).localeCompare(String(y[0]))
            : String(x[1]).localeCompare(String(y[1])),
      ),
    );
  });

  it('loses no count when requests arrive at once, in either order', async () => {
    const {
      sliderId,
      slideIds: [a, b],
    } = liveSlider(2, code);
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, n) =>
        send(
          anonymous,
          'phone',
          n % 2 === 0
            ? [
                { sliderId, slideId: a!, type: 'impression' },
                { sliderId, slideId: b!, type: 'impression' },
              ]
            : [
                { sliderId, slideId: b!, type: 'impression' },
                { sliderId, slideId: a!, type: 'impression' },
              ],
        ),
      ),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    expect((await rowsOf(sliderId)).map((row) => row.impressions)).toEqual([12, 12]);
  });

  it('counts only a slide live in the caller’s Market, and keeps Markets apart', async () => {
    const here = liveSlider(1, code);
    const both = liveSlider(1, code, other.marketId);
    const elsewhere = liveSlider(1, other.marketId);
    await send(
      anonymous,
      'desktop',
      [here, both, elsewhere].map(({ sliderId, slideIds }) => ({
        sliderId,
        slideId: slideIds[0]!,
        type: 'impression',
      })),
    );
    await send(anonymousOther, 'desktop', [
      { sliderId: both.sliderId, slideId: both.slideIds[0]!, type: 'click' },
    ]);
    expect((await rowsOf(here.sliderId)).map((row) => row.market_id)).toEqual([code]);
    expect(await rowsOf(elsewhere.sliderId)).toEqual([]);
    expect(
      (await rowsOf(both.sliderId)).map((row) => [row.market_id, row.impressions, row.clicks]),
    ).toEqual(
      [
        [code, 1, 0],
        [other.marketId, 0, 1],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );

    const read = await stats().execute(admin, {
      query: {
        ids: `${both.sliderId},${elsewhere.sliderId}`,
        from: '2026-12-01',
        to: '2026-12-31',
      },
    });
    expect(read.ok && read.value.sliders.map((s) => [s.impressions, s.clicks])).toEqual([
      [1, 0],
      [0, 0],
    ]);
  });

  it('counts nothing with Global Privacy Control', async () => {
    const { sliderId, slideIds } = liveSlider(1, code);
    await record().execute(anonymous, {
      device: 'phone',
      events: [{ sliderId, slideId: slideIds[0]!, type: 'impression' }],
      globalPrivacyControl: true,
    });
    expect(await rowsOf(sliderId)).toEqual([]);
  });

  it('adds up per slide and screen class, and per day, over a span', async () => {
    const {
      sliderId,
      slideIds: [a, b],
    } = liveSlider(2, code);
    for (const [at, device] of [
      ['2026-12-20T10:00:00Z', 'phone'],
      ['2026-12-21T10:00:00Z', 'phone'],
      ['2026-12-21T11:00:00Z', 'desktop'],
      ['2026-12-22T11:00:00Z', 'desktop'],
    ] as const) {
      clock.set(Temporal.Instant.from(at));
      await send(anonymous, device, [
        { sliderId, slideId: a!, type: 'impression' },
        { sliderId, slideId: a!, type: 'click' },
        { sliderId, slideId: b!, type: 'impression' },
      ]);
    }
    const read = await stats().execute(admin, {
      query: { ids: sliderId, from: '2026-12-21', to: '2026-12-22' },
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value.truncated).toBe(false);
    const [entry] = read.value.sliders;
    expect(entry).toMatchObject({
      impressions: 6,
      clicks: 3,
      phone: { impressions: 2, clicks: 1 },
      desktop: { impressions: 4, clicks: 2 },
    });
    expect(
      entry?.slides
        .map((s) => [s.slideId, s.impressions, s.clicks, s.phone.impressions])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    ).toEqual(
      [
        [a!, 3, 3, 1],
        [b!, 3, 0, 1],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
    expect(entry?.days.map((d) => [d.day.toString(), d.impressions, d.clicks])).toEqual([
      ['2026-12-21', 4, 2],
      ['2026-12-22', 2, 1],
    ]);
  });

  it('refuses a negative count, another screen class and a malformed scope; no personal column', async () => {
    const { sliderId, slideIds } = liveSlider(1, code);
    await send(anonymous, 'phone', [{ sliderId, slideId: slideIds[0]!, type: 'impression' }]);
    const code_ = async (work: Promise<unknown>) => {
      try {
        await work;
        return 'ok';
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    for (const set of ['impressions = -1', 'clicks = -1']) {
      expect(
        await code_(
          sql.query(`UPDATE engagement.slider_counts SET ${set} WHERE slider_id = $1`, [sliderId]),
        ),
      ).toBe(CHECK);
    }
    // The application role may not change the screen class; the owner meets the CHECK.
    for (const set of ["device = 'tablet'", "market_id = 'au'"]) {
      expect(
        await code_(
          owner.query(`UPDATE engagement.slider_counts SET ${set} WHERE slider_id = $1`, [
            sliderId,
          ]),
        ),
      ).toBe(CHECK);
    }
    const columns = await owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'engagement' AND table_name = 'slider_counts' ORDER BY column_name`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'clicks',
      'day',
      'device',
      'impressions',
      'market_id',
      'slide_id',
      'slider_id',
      'tenant_id',
      'updated_at',
    ]);
  });

  /** Inserts one count row per (Market, day) for a slide, as the owner (the purge's input). */
  const seed = async (sliderId: string, marketIds: string[], days: string[]) => {
    const slideId = ids.next<'StorefrontSlide'>();
    for (const marketId of marketIds) {
      for (const day of days) {
        await owner.query(
          `INSERT INTO engagement.slider_counts
             (market_id, tenant_id, slider_id, slide_id, day, device, impressions, clicks, updated_at)
           VALUES ($1, 'default', $2, $3, $4, 'phone', 1, 0, now())`,
          [marketId, sliderId, slideId, day],
        );
      }
    }
  };

  it('purges this Market’s rows older than 13 months, and leaves the other Market’s', async () => {
    const sliderId = ids.next<'StorefrontSlider'>();
    await seed(sliderId, [code, other.marketId], ['2025-11-22', '2025-11-23', '2026-12-23']);

    const first = await purge().execute(system, {});
    const second = await purge().execute(system, {});

    expect(first.ok && first.value.sliderCounts).toBeGreaterThanOrEqual(1);
    expect(second.ok).toBe(true);
    expect((await rowsOf(sliderId)).map((row) => `${row.market_id}:${row.day}`)).toEqual(
      [code, other.marketId]
        .sort()
        .flatMap((marketId) =>
          marketId === code
            ? [`${marketId}:2025-11-23`, `${marketId}:2026-12-23`]
            : [`${marketId}:2025-11-22`, `${marketId}:2025-11-23`, `${marketId}:2026-12-23`],
        ),
    );
  });
});
