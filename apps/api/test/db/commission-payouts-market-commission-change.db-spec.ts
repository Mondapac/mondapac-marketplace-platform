import { MarketCommissionReader } from '../../src/modules/commission-payouts/application/market-commission-reader';
import { Logger } from '@nestjs/common';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { AnnouncementDependencies } from '../../src/modules/commission-payouts/application/market-commission-announcements';
import type { MarketCommissionDependencies } from '../../src/modules/commission-payouts/application/market-commission-flow';
import { PayoutTermsResolver } from '../../src/modules/commission-payouts/application/payout-terms-resolver';
import { CancelMarketCommission } from '../../src/modules/commission-payouts/application/use-cases/cancel-market-commission.use-case';
import { RecordMarketCommissionStarts } from '../../src/modules/commission-payouts/application/use-cases/record-market-commission-starts.use-case';
import { ScheduleMarketCommission } from '../../src/modules/commission-payouts/application/use-cases/schedule-market-commission.use-case';
import { ViewMarketCommission } from '../../src/modules/commission-payouts/application/use-cases/view-market-commission.use-case';
import type { LedgerEntry } from '../../src/modules/commission-payouts/domain/ledger';
import { MARKET_COMMISSION_SETTINGS } from '../../src/modules/commission-payouts/domain/market-commission-change';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { ConfigSafetyLimits } from '../../src/modules/commission-payouts/infrastructure/config-safety-limits';
import { PrismaCommissionPreviewReader } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-preview.reader';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { ConfigPayoutTermsPolicy } from '../../src/modules/commission-payouts/infrastructure/config-payout-terms-policy';
import { PrismaCategoryDifferenceRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-category-difference.repository';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaOfferCategoryRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-offer-category.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { FakeTaxTopics } from '../support/fake-tax-topics';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { AllowingStepUp } from '../support/commission-payouts-fakes';
import { RecordingCpOutbox } from '../support/commission-payouts-dispute-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { holdMarketCommissionTable } from './market-commission-table';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The commission settings of an admin on the real tables as the application role, in both Market
// fixtures (ADR-0077): the first version is written with its follower in one unit, two admins at the
// same time, a start that is recorded once, and the sums behind the preview.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const VERSIONS = 'commission_payouts.market_commission_versions';
const STARTS = 'commission_payouts.market_commission_starts';
const REASON = 'Agreed for the new season.';

describe.each(TEST_MARKETS)('a change of the commission in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = { now: () => Temporal.Now.instant().round('millisecond') };
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const first = policy.firstValues(market)!;
  const { currency, timeZone } = policy.settings(market)!;
  const by = ids.next<'Account'>();
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: by,
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'commission-change-db',
  );
  const system = testCallContext(market, 'system', 'commission-change-sy');
  let db: Persistence;
  let versions: PrismaMarketCommissionRepository;
  let preview: PrismaCommissionPreviewReader;
  let deps: MarketCommissionDependencies & AnnouncementDependencies;
  let sql: Client;
  let owner: Client;

  /** The guards of the table stop everybody, so the owner switches them off to clean or to set back. */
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
    versions = new PrismaMarketCommissionRepository(db.service);
    preview = new PrismaCommissionPreviewReader(db.service);
    const payoutTerms = new ConfigPayoutTermsPolicy(markets);
    // Other specs plan and start changes of single sellers in the same database: only the Market's own
    // changes count here. What a seller's waiting change does to one is in the unit spec.
    const sellerSettings = new PrismaSellerSettingRepository(db.service);
    sellerSettings.waiting = () => Promise.resolve([]);
    sellerSettings.startedUnrecorded = () => Promise.resolve([]);
    deps = {
      unitOfWork: db.unitOfWork,
      versions,
      differences: new PrismaCategoryDifferenceRepository(db.service),
      offerCategories: new PrismaOfferCategoryRepository(db.service),
      marketCommission: new MarketCommissionReader(policy, versions),
      policy,
      payoutTerms,
      sellerSettings,
      terms: new PayoutTermsResolver(payoutTerms, versions, sellerSettings),
      cursors: new PrismaPayoutCursorRepository(db.service),
      preview,
      safety: new ConfigSafetyLimits(markets),
      sellers: { approved: () => Promise.resolve(new Set()) },
      names: { namesOf: () => Promise.resolve(new Map()) },
      storeNames: {
        storeNames: (_context, ids) =>
          Promise.resolve(new Map(ids.map((id) => [id, 'Green Shop']))),
      },
      stepUp: new AllowingStepUp(),
      audit: { record: () => Promise.resolve() },
      outbox: new RecordingCpOutbox(),
      ids,
      clock,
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
  const schedule = (rateBps: number, followsId: string | null = null) =>
    new ScheduleMarketCommission(gate, deps).execute(admin, {
      setting: 'general-rate',
      value: { rateBps },
      startsOn: dayIn(40),
      followsId,
      reason: REASON,
    });
  const done = async (rateBps: number, followsId: string | null = null) => {
    const result = await schedule(rateBps, followsId);
    if (!result.ok) throw new Error(result.error.code);
    return result.value.id;
  };
  const view = async () => {
    const result = await new ViewMarketCommission(gate, deps).execute(admin, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it('stores the Market file value and the change that follows it, and reads both back', async () => {
    const id = await done(first.generalRateBps + 100);
    const stored = await inUnit(() => versions.live(market));
    expect(stored).toHaveLength(2);
    const copy = stored.find(({ startsAt }) => startsAt === null)!;
    expect(copy).toMatchObject({ value: { rateBps: first.generalRateBps }, scheduledBy: null });
    expect(await inUnit(() => versions.find(market, id))).toMatchObject({
      supersedesId: copy.id,
      value: { rateBps: first.generalRateBps + 100 },
      scheduledBy: by,
      reason: REASON,
      cancelled: null,
    });
    // What orders read, and the page.
    const read = await inUnit(() => versions.versions(market));
    expect(read.generalRate).toHaveLength(2);
    expect(await view()).toMatchObject({
      settings: [
        { versionId: copy.id, next: { id, cancellable: true } },
        ...Array.from({ length: MARKET_COMMISSION_SETTINGS.length - 1 }, () => ({
          versionId: null,
        })),
      ],
      versions: [{ id, state: 'scheduled' }],
    });
    expect(await inUnit(() => versions.find(other, id), other)).toBeNull();
    expect(await inUnit(() => versions.history(other, 10), other)).toEqual([]);
  });

  it('stores the lead days of disputes the same way, from the next day on', async () => {
    const result = await new ScheduleMarketCommission(gate, deps).execute(admin, {
      setting: 'dispute-lead-days',
      value: { leadDays: 5 },
      startsOn: dayIn(2),
      followsId: null,
      reason: REASON,
    });
    expect(result).toMatchObject({ ok: true });
    const live = await inUnit(() => versions.live(market));
    expect(live.map(({ value }) => value)).toEqual(
      expect.arrayContaining([{ leadDays: first.disputeLeadDays }, { leadDays: 5 }]),
    );
    expect(await inUnit(() => versions.disputeLeadDays(market))).toHaveLength(2);
  });

  it('cancels it once and lets the next one follow the same version', async () => {
    const id = await done(first.generalRateBps + 100);
    const cancel = () =>
      new CancelMarketCommission(gate, deps).execute(admin, { versionId: id, reason: REASON });
    const both = await Promise.all([cancel(), cancel()]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect(both.find((result) => !result.ok)).toMatchObject({
      error: { code: 'commission-payouts.version-conflict' },
    });
    const shown = await view();
    expect(shown.versions).toMatchObject([
      { id, state: 'cancelled', cancelled: { reason: REASON } },
    ]);
    await done(first.generalRateBps + 200, shown.settings[0]!.versionId);
    expect((await view()).versions.map(({ state }) => state)).toEqual(['scheduled', 'cancelled']);
  });

  it('lets one of several admins win, and says to the others that it changed', async () => {
    const results = await Promise.all([1, 2, 3].map((n) => schedule(first.generalRateBps + n)));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    for (const result of results) {
      if (result.ok) continue;
      // Who read after the first commit sees the waiting change itself.
      expect([
        'commission-payouts.version-conflict',
        'commission-payouts.market-commission-pending',
      ]).toContain(result.error.code);
    }
    expect(await inUnit(() => versions.live(market))).toHaveLength(2);
  });

  it('records a start once, by one of several runs', async () => {
    const id = await done(first.generalRateBps + 100);
    await unguarded(() =>
      owner.query(
        `UPDATE ${VERSIONS} SET created_at = now() - interval '40 days', starts_at = now() - interval '1 minute' WHERE id = $1`,
        [id],
      ),
    );
    const run = () => new RecordMarketCommissionStarts(gate, deps).execute(system, {});
    const runs = await Promise.all([run(), run(), run()]);
    const recorded = runs.map((result) => (result.ok ? result.value.recorded : -1));
    expect(recorded.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(await run()).toEqual(ok({ recorded: 0 }));
    await expect(
      sql.query(`UPDATE ${STARTS} SET recorded_at = now() WHERE version_id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("locks every seller's payout cursor in the order a dispute sync takes several", async () => {
    const cursors = new PrismaPayoutCursorRepository(db.service);
    const [low, high] = [ids.next<'Seller'>(), ids.next<'Seller'>()].sort() as [
      Id<'Seller'>,
      Id<'Seller'>,
    ];
    const now = clock.now();
    // Stored the other way round: a lock in the order of the table would begin with the second.
    for (const sellerId of [high, low]) await inUnit(() => cursors.ensure(market, sellerId, now));
    const lock = (sellerId: Id<'Seller'>) =>
      sql.query(
        'UPDATE commission_payouts.payout_schedule_cursors SET version = version + 1 WHERE market_id = $1 AND seller_id = $2',
        [market.marketId, sellerId],
      );
    await sql.query('BEGIN');
    await lock(low);
    let attempts = 0;
    const moving = inUnit(() => {
      attempts += 1;
      return cursors.lookAgainAt(market, null, now.add({ hours: 1 }), now);
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await lock(high);
    await sql.query('COMMIT');
    await moving;
    // The unit of work would retry a deadlock and hide it.
    expect(attempts).toBe(1);
    for (const sellerId of [low, high]) {
      expect(await inUnit(() => cursors.find(market, sellerId))).toMatchObject({ version: 3 });
    }
  });

  it('adds up the commission lines of the last days by how their rate was found', async () => {
    const now = clock.now();
    const [plain, own] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const line = (
      sellerId: Id<'Seller'>,
      over: Partial<LedgerEntry> = {},
      kind: LedgerEntry['kind'] = 'commission',
    ): LedgerEntry => ({
      id: ids.next<'LedgerEntry'>(),
      sellerId,
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderLineId: ids.next(),
      kind,
      amount: money(150n, currency),
      rateBps: kind === 'commission' ? 1500 : null,
      baseAmount: kind === 'commission' ? 1000n : null,
      sourceId: null,
      occurredAt: now,
      recordedAt: now,
      ...over,
    });
    const old = now.subtract({ hours: 31 * 24 });
    // The Market of the test is shared with other specs: only the difference counts.
    const read = async () => {
      const rows = await inUnit(() =>
        preview.salesSince(market, {
          currency,
          since: now.subtract({ hours: 720 }),
          ownRate: [own],
        }),
      );
      const total = (kept: (row: (typeof rows)[number]) => boolean) => {
        const some = rows.filter(kept);
        return {
          lines: some.reduce((lines, row) => lines + row.lines, 0),
          base: some.reduce((base, row) => base + row.base, 0n),
        };
      };
      return {
        ordinary: total((row) => !row.ownRate && row.standardRateBps === null),
        exclusive: total((row) => row.standardRateBps !== null),
        own: total((row) => row.ownRate),
      };
    };
    const before = await read();
    await inUnit(() =>
      new PrismaLedgerRepository(db.service).append(market, [
        line(plain),
        line(plain, { baseAmount: 500n }),
        line(own),
        line(plain, {}, 'sale'),
        line(plain, { occurredAt: old, recordedAt: old }),
      ]),
    );
    const after = await read();
    const added = (part: keyof typeof before) => ({
      lines: after[part].lines - before[part].lines,
      base: after[part].base - before[part].base,
    });
    expect(added('ordinary')).toEqual({ lines: 2, base: 1500n });
    expect(added('own')).toEqual({ lines: 1, base: 1000n });
    expect(added('exclusive')).toEqual({ lines: 0, base: 0n });
  });
});
