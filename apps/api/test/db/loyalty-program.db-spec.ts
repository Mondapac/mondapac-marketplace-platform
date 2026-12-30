import { err, minorUnitExponent, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { ProgramDependencies } from '../../src/modules/loyalty/application/program-dependencies';
import {
  cancelProgramChange,
  listProgramVersions,
  publishProgram,
  renameProgram,
  viewProgram,
} from '../../src/modules/loyalty/application/program-flow';
import { LAW_RULES, type LawRuleNumberField } from '../../src/modules/settings/domain/law-rules';
import { ConfigLoyaltyPolicy } from '../../src/modules/loyalty/infrastructure/config-loyalty-policy';
import { PrismaActivityRepository } from '../../src/modules/loyalty/infrastructure/prisma-activity.repository';
import { PrismaPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-points.repository';
import { PrismaProgramRepository } from '../../src/modules/loyalty/infrastructure/prisma-program.repository';
import { PrismaRedemptionRepository } from '../../src/modules/loyalty/infrastructure/prisma-redemption.repository';
import { rewardJson } from '../../src/modules/loyalty/domain/rewards';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';
import { truncateRefusal } from './truncate-support';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// The points program as the application role (marketing PR 6.2): versions, one cancellation and the
// name on the real tables, two admins at once, and the checks, triggers and grants. The rows are
// never deleted, and test/db/loyalty-points-ledger.db-spec.ts publishes in the two Markets itself, so
// each runs here under a Market id of its own with the settings of the fixture.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
// Now: the database compares a cancellation with its own clock too.
const T0 = Temporal.Instant.fromEpochMilliseconds(Temporal.Now.instant().epochMilliseconds);
const CHECK = '23514';
const DENIED = '42501';
const RESTRICT = '23001';
const GOLD = '01990000-0000-7000-8000-000000000001' as Id<'MembershipPlan'>;

describe.each(TEST_MARKETS)('the points program with the settings of market %s', (code) => {
  const market = testMarketContext(`${code}_PROG`, PLATFORM_TENANT_ID);
  const { marketId } = market;
  const policy = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics());
  const settings = policy.program(marketOf(code))!;
  const unit = 10n ** BigInt(minorUnitExponent(settings.currency));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'points-program-0001',
  );
  let db: Persistence;
  let sql: Client;
  let deps: ProgramDependencies;
  let points: PrismaPointsRepository;
  const audited: AuditEntry[] = [];

  const draft = (base: number, rewards?: readonly unknown[]) => ({
    rates: [{ fromMinor: '0', on: true, base, plans: { [GOLD]: 200 } }],
    rewards: rewards ?? [
      {
        id: null,
        kind: 'COUPON',
        on: true,
        points: 500,
        perMonth: 1,
        perYear: null,
        amountMinor: String(5n * unit),
        minSpendMinor: String(40n * unit),
        days: 30,
      },
    ],
    expiryMonths: 12,
  });
  const publish = (input: object, expectedVersion: number) =>
    publishProgram(deps, admin, { startsOn: null, expectedVersion, ...input });
  const view = async () => {
    const read = await viewProgram(deps, admin);
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const refused = (statement: string, state: string, client = sql) =>
    expect(client.query(statement)).rejects.toMatchObject({ code: state });

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    points = new PrismaPointsRepository(db.service, ids);
    deps = {
      unitOfWork: db.unitOfWork,
      programs: new PrismaProgramRepository(db.service),
      redemptions: new PrismaRedemptionRepository(db.service),
      activities: new PrismaActivityRepository(db.service),
      peers: {
        plans: () =>
          Promise.resolve([{ id: GOLD, name: 'Gold', programName: 'Club', published: true }]),
        salesOfLastMonth: () => Promise.resolve(null),
        planNames: () => Promise.resolve(new Map()),
        memberLevels: () => Promise.resolve(null),
        adminNames: () => Promise.resolve(new Map()),
        settledAdmins: () => Promise.resolve(null),
      },
      policy: {
        program: () => ({ ...settings, lossNoticeOn: true }),
        inForce: () => Promise.resolve({ ...settings, lossNoticeOn: true }),
        inForceInUnit: () => Promise.resolve({ ...settings, lossNoticeOn: true }),
        taxConfirmed: () => Promise.resolve(true),
      },
      // The shortest notice the rule allows: the table takes it.
      notice: {
        days: () =>
          Promise.resolve((LAW_RULES['points-notice'].fields[0] as LawRuleNumberField).min),
      },
      stepUp: {
        consume: () =>
          Promise.resolve({
            ok: true,
            value: { sessionId: ids.next<'Session'>(), verifiedAt: clock.now() },
          }),
      },
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  it('keeps names and versions, and lets one of two admins win', async () => {
    const names = await Promise.all(
      ['Mondapoint', 'Star points'].map((name) =>
        renameProgram(deps, admin, { name, expectedVersion: 0 }),
      ),
    );
    expect(names.filter(({ ok }) => ok)).toHaveLength(1);
    const both = await Promise.all([publish(draft(100), 0), publish(draft(110), 0)]);
    expect(both.filter(({ ok }) => ok)).toHaveLength(1);
    expect(both.find(({ ok }) => !ok)).toEqual(err({ code: 'loyalty.program-changed' }));
    const won = both.find(({ ok }) => ok)!;
    const { current, lastVersion, name } = await view();
    expect([current, lastVersion, name?.version]).toEqual([won.ok && won.value, 1, 1]);
    expect(audited).toHaveLength(2);
  });

  it('never puts a cancelled version in force, for the ledger too', async () => {
    const { current, earliestWorseStart } = await view();
    const lower = {
      ...draft(50, current!.rewards.map(rewardJson)),
      startsOn: earliestWorseStart.toString(),
    };
    expect(await publish(lower, 1)).toMatchObject({ value: { version: 2, worse: true } });
    expect((await view()).scheduled?.version.version).toBe(2);
    const twice = await Promise.all(
      [1, 2].map(() => cancelProgramChange(deps, admin, { version: 2 })),
    );
    expect(twice.filter(({ ok }) => ok)).toHaveLength(1);
    expect((await view()).scheduled).toBeNull();
    const later = T0.add({ hours: 24 * 100 });
    const inForce = await db.unitOfWork.run(market, async () => ({
      ok: true as const,
      value: [
        (await points.programAt(market, later))?.version,
        (await deps.programs.inForce(market, later))?.version,
      ],
    }));
    expect(inForce).toMatchObject({ value: [1, 1] });
    expect(await listProgramVersions(deps, admin, {})).toMatchObject({
      value: {
        next: null,
        items: [
          { version: { version: 2, cancelledAt: T0 }, publishedByName: null },
          { version: { version: 1, cancelledAt: null } },
        ],
      },
    });
  });

  it('keeps the missions of a version, for the ledger too (marketing PR 6.5)', async () => {
    const activities = {
      ways: [
        { kind: 'FIRST_ORDER', on: true, points: 100, perMonth: null, shops: null },
        { kind: 'NEW_SHOP', on: false, points: 30, perMonth: 3, shops: null },
      ],
      monthCap: 200,
      monthBudget: 5000,
    };
    const { current, lastVersion } = await view();
    expect(current!.activities).toBeNull();
    const rewards = current!.rewards.map(rewardJson);
    const input = { ...draft(current!.rows[0]!.base, rewards), activities };
    expect(await publish(input, lastVersion)).toMatchObject({ value: { worse: false } });
    expect((await view()).current).toMatchObject({ version: lastVersion + 1, activities });
    const read = await db.unitOfWork.run(market, async () => ({
      ok: true as const,
      value: await points.programAt(market, T0),
    }));
    expect(read).toMatchObject({ value: { version: lastVersion + 1, activities } });
  });

  it('holds the notice time, the shapes and the history, whoever writes', async () => {
    const version = (over: Record<string, string> = {}) => {
      const row = {
        market_id: `'${marketId}'`,
        tenant_id: `'default'`,
        version: '9',
        currency: `'${settings.currency}'`,
        rates: `'{"rows":[{"fromMinor":0,"on":true,"base":1,"plans":{}}]}'`,
        rewards: `'[]'`,
        expiry_months: '12',
        worse: 'false',
        effective_from: `'${T0.toString()}'`,
        published_at: `'${T0.toString()}'`,
        published_by_account_id: `'${ids.next()}'`,
        ...over,
      };
      return `INSERT INTO loyalty.program_versions (${Object.keys(row).join()}) VALUES (${Object.values(row).join()})`;
    };
    // The least the rule `points-notice` allows.
    const least = (LAW_RULES['points-notice'].fields[0] as LawRuleNumberField).min;
    const early = T0.add({ hours: 24 * least - 1 }).toString();
    await refused(version({ worse: 'true', effective_from: `'${early}'` }), CHECK);
    await refused(version({ rewards: `'{}'` }), CHECK);
    await refused(version({ expiry_months: '0' }), CHECK);
    for (const bad of ['[]', '{}', '{"ways":1}']) {
      await refused(version({ activities: `'${bad}'` }), CHECK);
    }

    const cancel = (n: number, at: Temporal.Instant) =>
      `INSERT INTO loyalty.program_cancellations VALUES ('${marketId}', 'default', ${n}, '${at.toString()}', '${ids.next()}')`;
    await refused(cancel(1, T0), RESTRICT);
    await refused(cancel(8, T0), RESTRICT);
    // Back-dated to before its start.
    await refused(cancel(1, T0.subtract({ hours: 1 })), RESTRICT);
    const name = (value: string) =>
      `INSERT INTO loyalty.program_names VALUES ('${marketId}', 'default', 9, '${value}', now(), '${ids.next()}')`;
    for (const bad of ['', ' x', 'a\nb']) await refused(name(bad), CHECK);

    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      for (const table of ['program_versions', 'program_cancellations', 'program_names']) {
        const update = `UPDATE loyalty.${table} SET version = 7 WHERE market_id = '${marketId}'`;
        await refused(update, DENIED);
        await refused(`DELETE FROM loyalty.${table} WHERE market_id = '${marketId}'`, DENIED);
        await refused(update, RESTRICT, owner);
        expect(await truncateRefusal(owner, `loyalty.${table}`)).toBe(RESTRICT);
      }
    } finally {
      await owner.end();
    }
  });
});
