import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PopupCountDependencies } from '../../src/modules/engagement/application/popup-count-flow';
import { FakeLivePopup } from '../../src/modules/engagement/application/testing/in-memory-popup-counts';
import { PurgeExpiredPopupCounts } from '../../src/modules/engagement/application/use-cases/purge-expired-popup-counts.use-case';
import { RecordPopupEvent } from '../../src/modules/engagement/application/use-cases/record-popup-event.use-case';
import { ViewPopupStats } from '../../src/modules/engagement/application/use-cases/view-popup-stats.use-case';
import { PrismaPopupCountRepository } from '../../src/modules/engagement/infrastructure/prisma-popup-count.repository';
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

// The popup counts (popup upgrade PR 2.1) as the application role, in both Market fixtures: a count
// is added to in the database (so requests at once lose none), one row per popup, screen class and
// UTC day, a Market never reads another's, the CHECKs refuse negative counts, an unknown screen
// class and a malformed scope, the table holds no personal column, and the purge deletes only rows
// older than 13 months. Which version is live is storefront's answer (its own specs); here a fake.

const T0 = Temporal.Instant.from('2026-12-23T09:00:00Z');
const CHECK = '23514';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('popup counts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'popups-db-abcd');
  const anonymousOther = testCallContext(other, 'anonymous', 'popups-db-oth-abcd');
  const system = testCallContext(market, 'system', 'popups-db-sys-abcd');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'popups-db-adm-abcd',
  );
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let live: FakeLivePopup;
  let deps: PopupCountDependencies;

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
    live = new FakeLivePopup();
    deps = {
      unitOfWork: db.unitOfWork,
      popupCounts: new PrismaPopupCountRepository(db.service),
      livePopup: live,
      clock,
    };
  });

  /** A new popup id whose version 1 is live in the given Markets (ids are never shared). */
  const newPopup = (...marketIds: string[]) => {
    const popupId = ids.next<'StorefrontPopup'>();
    for (const marketId of marketIds) live.serve(marketId, popupId, 1);
    return popupId;
  };
  const send = (
    context: typeof anonymous,
    popupId: string,
    device: string,
    type: string,
    globalPrivacyControl = false,
  ) =>
    new RecordPopupEvent(gate, deps).execute(context, {
      body: { popupId, versionNo: 1, device, type },
      globalPrivacyControl,
    });
  const rowsOf = async (popupId: string) =>
    (
      await sql.query<{
        market_id: string;
        day: string;
        device: string;
        shown: number;
        used: number;
        closed: number;
      }>(
        `SELECT market_id, to_char(day, 'YYYY-MM-DD') AS day, device, shown, used, closed
           FROM engagement.popup_counts WHERE popup_id = $1 ORDER BY market_id, day, device`,
        [popupId],
      )
    ).rows.map((row) => [row.market_id, row.day, row.device, row.shown, row.used, row.closed]);

  it('adds to one row per screen class and UTC day, and reads the days back', async () => {
    const popupId = newPopup(code);
    await send(anonymous, popupId, 'phone', 'shown');
    await send(anonymous, popupId, 'phone', 'shown');
    await send(anonymous, popupId, 'phone', 'used');
    await send(anonymous, popupId, 'desktop', 'shown');
    clock.set(Temporal.Instant.from('2026-12-24T00:00:00Z'));
    await send(anonymous, popupId, 'phone', 'closed');
    expect(await rowsOf(popupId)).toEqual([
      [code, '2026-12-23', 'desktop', 1, 0, 0],
      [code, '2026-12-23', 'phone', 2, 1, 0],
      [code, '2026-12-24', 'phone', 0, 0, 1],
    ]);

    const read = await new ViewPopupStats(gate, deps).execute(admin, {
      query: { ids: popupId, from: '2026-12-23', to: '2026-12-23' },
    });
    expect(read.ok && read.value.popups).toEqual([
      {
        popupId,
        shown: 3,
        used: 1,
        closed: 0,
        phone: { shown: 2, used: 1, closed: 0 },
        desktop: { shown: 1, used: 0, closed: 0 },
        days: [
          {
            day: Temporal.PlainDate.from('2026-12-23'),
            shown: 3,
            used: 1,
            closed: 0,
            phone: { shown: 2, used: 1, closed: 0 },
            desktop: { shown: 1, used: 0, closed: 0 },
          },
        ],
      },
    ]);
  });

  it('loses no count when requests arrive at once, the first of the day included', async () => {
    const popupId = newPopup(code);
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, n) =>
        send(anonymous, popupId, 'phone', n % 3 === 0 ? 'closed' : 'shown'),
      ),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    expect(await rowsOf(popupId)).toEqual([[code, '2026-12-23', 'phone', 8, 0, 4]]);
  });

  it('counts only a popup live in the caller’s Market, and keeps Markets apart', async () => {
    const both = newPopup(code, other.marketId);
    const elsewhere = newPopup(other.marketId);
    await send(anonymous, both, 'phone', 'shown');
    await send(anonymous, elsewhere, 'phone', 'shown');
    await send(anonymous, both, 'phone', 'shown', true);
    await send(anonymousOther, both, 'phone', 'used');
    expect(await rowsOf(elsewhere)).toEqual([]);
    expect(await rowsOf(both)).toEqual(
      [
        [code, '2026-12-23', 'phone', 1, 0, 0],
        [other.marketId, '2026-12-23', 'phone', 0, 1, 0],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    const read = await new ViewPopupStats(gate, deps).execute(admin, {
      query: { ids: both, from: '2026-12-01', to: '2026-12-31' },
    });
    expect(read.ok && read.value.popups[0]).toMatchObject({ shown: 1, used: 0, closed: 0 });
  });

  it('refuses a negative count, another screen class and a malformed scope; no personal column', async () => {
    const popupId = newPopup(code);
    await send(anonymous, popupId, 'phone', 'shown');
    const codeOf = async (client: Client, set: string) => {
      try {
        await client.query(`UPDATE engagement.popup_counts SET ${set} WHERE popup_id = $1`, [
          popupId,
        ]);
        return 'ok';
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    for (const set of ['shown = -1', 'used = -1', 'closed = -1']) {
      expect(await codeOf(sql, set)).toBe(CHECK);
    }
    // The application role may not change the screen class; the owner meets the CHECK.
    for (const set of ["device = 'tablet'", "market_id = 'au'"]) {
      expect(await codeOf(owner, set)).toBe(CHECK);
    }
    const columns = await owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'engagement' AND table_name = 'popup_counts' ORDER BY column_name`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'closed',
      'day',
      'device',
      'market_id',
      'popup_id',
      'shown',
      'tenant_id',
      'updated_at',
      'used',
    ]);
  });

  it('purges this Market’s rows older than 13 months, and leaves the other Market’s', async () => {
    const popupId = ids.next<'StorefrontPopup'>();
    for (const marketId of [code, other.marketId]) {
      for (const day of ['2025-11-22', '2025-11-23']) {
        await owner.query(
          `INSERT INTO engagement.popup_counts
             (market_id, tenant_id, popup_id, day, device, shown, used, closed, updated_at)
           VALUES ($1, 'default', $2, $3, 'phone', 1, 0, 0, now())`,
          [marketId, popupId, day],
        );
      }
    }
    const purge = new PurgeExpiredPopupCounts(gate, deps);
    const first = await purge.execute(system, {});
    const second = await purge.execute(system, {});
    expect(first.ok && first.value.popupCounts).toBeGreaterThanOrEqual(1);
    expect(second).toEqual({ ok: true, value: { popupCounts: 0 } });
    expect((await rowsOf(popupId)).map((row) => `${row[0]}:${row[1]}`)).toEqual(
      [code, other.marketId]
        .sort()
        .flatMap((marketId) =>
          marketId === code
            ? [`${marketId}:2025-11-23`]
            : [`${marketId}:2025-11-22`, `${marketId}:2025-11-23`],
        ),
    );
  });
});
