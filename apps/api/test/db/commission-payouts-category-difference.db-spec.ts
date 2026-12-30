import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CategoryDifferenceDependencies } from '../../src/modules/commission-payouts/application/category-difference-flow';
import type { AnnouncementDependencies } from '../../src/modules/commission-payouts/application/market-commission-announcements';
import { MarketCommissionReader } from '../../src/modules/commission-payouts/application/market-commission-reader';
import { PayoutTermsResolver } from '../../src/modules/commission-payouts/application/payout-terms-resolver';
import { CancelCategoryDifference } from '../../src/modules/commission-payouts/application/use-cases/cancel-category-difference.use-case';
import { RecordMarketCommissionStarts } from '../../src/modules/commission-payouts/application/use-cases/record-market-commission-starts.use-case';
import { ScheduleCategoryDifference } from '../../src/modules/commission-payouts/application/use-cases/schedule-category-difference.use-case';
import { ViewCategoryDifferences } from '../../src/modules/commission-payouts/application/use-cases/view-category-differences.use-case';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../../src/modules/commission-payouts/infrastructure/config-payout-terms-policy';
import { PrismaCategoryDifferenceRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-category-difference.repository';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { PrismaOfferCategoryRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-offer-category.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { RecordingCpOutbox } from '../support/commission-payouts-dispute-fakes';
import { AllowingStepUp, FakeCommissionCategories } from '../support/commission-payouts-fakes';
import { FakeTaxTopics } from '../support/fake-tax-topics';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { holdMarketCommissionTable } from './market-commission-table';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The categories' dated commission differences (ADR-0077) as the application role, in both Market
// fixtures: schedule, cancel and start through the use cases, two admins at a time, and what the CHECKs
// and the guard trigger refuse to everybody.

const VERSIONS = 'commission_payouts.category_difference_versions';
const STARTS = 'commission_payouts.category_difference_starts';
const REASON = 'Agreed for the new season.';
const FUTURE = '2099-01-01T00:00:00Z';
const [CHECK, REFUSED, UNIQUE, DENIED] = ['23514', '23001', '23505', '42501'];
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('category differences in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const { timeZone } = policy.settings(market)!;
  // The guards read the clock of the database.
  const clock = { now: () => Temporal.Now.instant() };
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-26T10:00:00Z')));
  const by = ids.next<'Account'>();
  const [pantry, dates, olives] = [
    ids.next<'Category'>(),
    ids.next<'Category'>(),
    ids.next<'Category'>(),
  ];
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: by,
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'category-difference-db',
  );
  const system = testCallContext(market, 'system', 'category-difference-sy');
  let db: Persistence;
  let differences: PrismaCategoryDifferenceRepository;
  let numbers: PrismaMarketCommissionRepository;
  let deps: CategoryDifferenceDependencies & AnnouncementDependencies;
  let sql: Client;
  let owner: Client;

  const unguarded = async (work: () => Promise<unknown>) => {
    await owner.query('BEGIN');
    await owner.query(`ALTER TABLE ${VERSIONS} DISABLE TRIGGER USER`);
    await work();
    await owner.query(`ALTER TABLE ${VERSIONS} ENABLE TRIGGER USER`);
    await owner.query('COMMIT');
  };
  const clean = async () => {
    await owner.query(`DELETE FROM ${STARTS} WHERE market_id = $1`, [market.marketId]);
    await unguarded(() =>
      owner.query(`DELETE FROM ${VERSIONS} WHERE market_id = $1`, [market.marketId]),
    );
  };

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    db = createPersistence();
    differences = new PrismaCategoryDifferenceRepository(db.service);
    numbers = new PrismaMarketCommissionRepository(db.service);
    // Other specs plan changes of single sellers in the same database.
    const sellerSettings = new PrismaSellerSettingRepository(db.service);
    sellerSettings.waiting = () => Promise.resolve([]);
    sellerSettings.startedUnrecorded = () => Promise.resolve([]);
    const categories = new FakeCommissionCategories();
    categories.nodes = [
      { id: pantry, path: [pantry], name: 'Pantry' },
      { id: dates, path: [dates, pantry], name: 'Dates' },
      { id: olives, path: [olives, pantry], name: 'Olives' },
    ];
    deps = {
      ...{ policy, sellerSettings, differences, categories, ids, clock },
      unitOfWork: db.unitOfWork,
      offerCategories: new PrismaOfferCategoryRepository(db.service),
      versions: numbers,
      marketCommission: new MarketCommissionReader(policy, numbers),
      terms: new PayoutTermsResolver(new ConfigPayoutTermsPolicy(markets), numbers, sellerSettings),
      sellers: { approved: () => Promise.resolve(new Set()) },
      names: { namesOf: () => Promise.resolve(new Map()) },
      storeNames: { storeNames: () => Promise.resolve(new Map()) },
      stepUp: new AllowingStepUp(),
      audit: { record: () => Promise.resolve() },
      outbox: new RecordingCpOutbox(),
    };
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    await holdMarketCommissionTable(owner);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await db.close();
    await sql.end();
    await owner.end();
    jest.restoreAllMocks();
  });

  const inUnit = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const result: Result<T, never> = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const dayIn = (days: number) =>
    clock.now().toZonedDateTimeISO(timeZone).toPlainDate().add({ days }).toString();
  const schedule = (categoryId: Id<'Category'>, over: object = {}) =>
    new ScheduleCategoryDifference(gate, deps).execute(admin, {
      ...{ categoryId, differenceBps: 300, startsOn: dayIn(40), followsId: null, reason: REASON },
      ...over,
    });
  const done = async (categoryId: Id<'Category'>, over: object = {}) => {
    const result = await schedule(categoryId, over);
    if (!result.ok) throw new Error(result.error.code);
    return result.value.id;
  };
  const start = (versionId: string) =>
    unguarded(() =>
      owner.query(
        `UPDATE ${VERSIONS} SET created_at = now() - interval '40 days', starts_at = now() - interval '1 minute' WHERE id = $1`,
        [versionId],
      ),
    );
  const live = () => inUnit(() => differences.live(market));
  const refusedWith = (work: Promise<unknown>, state: string) =>
    expect(work).rejects.toMatchObject({ code: state });

  it('stores "none" and the change that follows it, and reads both back', async () => {
    const versionId = await done(dates);
    const rows = await live();
    expect(rows).toHaveLength(2);
    const first = rows.find(({ decided }) => decided === null)!;
    expect(first).toMatchObject({ categoryId: dates, differenceBps: null });
    expect(await inUnit(() => differences.find(market, versionId))).toMatchObject({
      ...{ categoryId: dates, differenceBps: 300, cancelled: null },
      decided: {
        ...{ supersedesId: first.id, categoryPath: 'Pantry > Dates', by, reason: REASON },
        ...{ beforeBps: 0, afterBps: 300, noticeHours: 720 },
      },
    });
    // What every reader of a commission sees.
    const read = await inUnit(() => numbers.categoryDifferences(market));
    expect(
      read
        .get(dates)
        ?.map(({ value }) => value)
        .sort(),
    ).toEqual([300, null]);
    expect(await inUnit(() => differences.find(other, versionId), other)).toBeNull();
    expect((await inUnit(() => numbers.categoryDifferences(other), other)).has(dates)).toBe(false);
  });

  it('cancels it once, keeps it in the history, and lets the next one follow "none"', async () => {
    const versionId = await done(dates);
    const cancel = () =>
      new CancelCategoryDifference(gate, deps).execute(admin, { versionId, reason: REASON });
    const both = await Promise.all([cancel(), cancel()]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect(both.find((result) => !result.ok)).toMatchObject({
      error: { code: 'commission-payouts.version-conflict' },
    });
    const [none] = await live();
    await done(dates, { differenceBps: -300, followsId: none!.id });
    const shown = await new ViewCategoryDifferences(gate, deps).execute(admin, {});
    expect(shown).toMatchObject({
      ok: true,
      value: { versions: [{ state: 'scheduled' }, { state: 'cancelled' }] },
    });
    const since = clock.now();
    expect(await inUnit(() => differences.recent(market, since))).toHaveLength(2);
  });

  it('lets one change wait along a path when admins decide above and below at once', async () => {
    const results = await Promise.all([pantry, dates, olives].map((id) => schedule(id)));
    const won = results.filter((result) => result.ok).length;
    // Dates and Olives are beside each other: both, or Pantry alone.
    expect([1, 2]).toContain(won);
    const waiting = (await live()).filter(({ decided }) => decided !== null);
    expect(waiting).toHaveLength(won);
    if (waiting.some(({ categoryId }) => categoryId === pantry)) expect(won).toBe(1);
    for (const result of results) {
      if (result.ok) continue;
      expect(result.error.code).toBe('commission-payouts.category-change-pending');
    }
  });

  it('records a start once, by one of several runs', async () => {
    const versionId = await done(dates);
    await start(versionId);
    const run = () => new RecordMarketCommissionStarts(gate, deps).execute(system, {});
    const runs = await Promise.all([run(), run(), run()]);
    const recorded = runs.map((result) => (result.ok ? result.value.recorded : -1));
    expect(recorded.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(await run()).toEqual(ok({ recorded: 0 }));
  });

  describe('refuses to everybody', () => {
    const insert = (over: Record<string, unknown>, client: Client = sql) => {
      const row = {
        ...{ id: ids.next(), market_id: market.marketId, tenant_id: market.tenantId },
        ...{ category_id: dates, difference_bps: 300, category_path: 'Pantry > Dates' },
        ...{ effect_before_bps: 0, effect_after_bps: 300, notice_hours: 720, starts_at: FUTURE },
        ...{ created_at: Temporal.Now.instant().toString(), scheduled_by: by, reason: REASON },
        ...over,
      };
      const names = Object.keys(row);
      return client.query(
        `INSERT INTO ${VERSIONS} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };
    const none = {
      ...{ difference_bps: null, category_path: null, effect_before_bps: null },
      ...{ effect_after_bps: null, notice_hours: null, starts_at: null, scheduled_by: null },
      reason: null,
    };

    it('a second waiting version, one after a waiting one, and a first one alone', async () => {
      const versionId = await done(dates);
      const first = (await live()).find(({ decided }) => decided === null)!.id;
      await refusedWith(insert({ supersedes_id: first }), UNIQUE);
      await refusedWith(insert({ supersedes_id: versionId }), REFUSED);
      await refusedWith(insert(none), UNIQUE);
      await refusedWith(insert({ ...none, category_id: olives }), REFUSED);
    });

    it('a number, an effect or a wait that does not fit', async () => {
      const versionId = await done(dates);
      await start(versionId);
      const follows = { supersedes_id: versionId };
      for (const wrong of [
        { difference_bps: 3001, effect_after_bps: 3001 },
        { difference_bps: 200 },
        { difference_bps: null, effect_after_bps: 0, notice_hours: 72 },
        { effect_before_bps: 300, effect_after_bps: 300, notice_hours: 72 },
        { effect_before_bps: 400, notice_hours: 720 },
        { starts_at: Temporal.Now.instant().add({ hours: 700 }).toString() },
        { category_path: '' },
        { reason: 'short' },
        { scheduled_by: null },
      ]) {
        await refusedWith(insert({ ...follows, ...wrong }), CHECK);
      }
      // The version of another category.
      await refusedWith(insert({ ...follows, category_id: olives }), '23503');
      await insert(follows);
    });

    it('a change of a stored version, a late cancellation, a delete and an emptied table', async () => {
      const versionId = await done(dates);
      const update = (set: string, client: Client = sql) =>
        client.query(`UPDATE ${VERSIONS} SET ${set} WHERE id = $1`, [versionId]);
      const cancelled = `cancelled_at = now(), cancelled_by = '${by}', cancel_reason = '${REASON}'`;
      await refusedWith(update('difference_bps = 100'), DENIED);
      await refusedWith(update('difference_bps = 100', owner), REFUSED);
      await refusedWith(sql.query(`DELETE FROM ${VERSIONS}`), DENIED);
      await refusedWith(owner.query(`DELETE FROM ${VERSIONS} WHERE id = $1`, [versionId]), REFUSED);
      await expect(owner.query(`TRUNCATE ${VERSIONS} CASCADE`)).rejects.toThrow();
      await start(versionId);
      await refusedWith(update(cancelled), REFUSED);
      await refusedWith(sql.query(`UPDATE ${STARTS} SET recorded_at = now()`), DENIED);
    });
  });
});
