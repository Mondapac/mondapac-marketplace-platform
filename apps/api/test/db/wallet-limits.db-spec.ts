import { ok } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import {
  announceStartedLimits,
  storedWalletLimits,
  walletLimitDependencies,
} from '../../src/modules/wallet/application/wallet-limits-flow';
import { WALLET_EVENTS } from '../../src/modules/wallet/domain/events';
import {
  WALLET_LIMIT_DEFINITIONS,
  type WalletLimitSetting,
} from '../../src/modules/wallet/domain/wallet-limits';
import { ConfigWalletPolicy } from '../../src/modules/wallet/infrastructure/config-wallet-policy';
import { PrismaWalletLimitRepository } from '../../src/modules/wallet/infrastructure/prisma-wallet-limit.repository';
import { SystemClock } from '../../src/platform/clock/system-clock';
import {
  approveLimit,
  cancelLimit,
  changeLimit,
  viewLimitHistory,
  viewLimits,
} from '../../src/platform/dated-limits';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { RecordingModuleOutbox } from '../support/recording-module-outbox';
import { FakeStepUp } from '../support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The wallet's numbers on their real tables, as the application role, in both Market fixtures: the
// flow end to end on the database clock, and what the CHECKs and the guard refuse without it.

const policy = new ConfigWalletPolicy(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);
const REASON = 'Agreed with the finance team.';
const [CHECK, RESTRICT, UNIQUE, NO_PRIVILEGE] = ['23514', '23001', '23505', '42501'];
const HOURS = 3_600_000;

describe.each(TEST_MARKETS)("the wallet's numbers in market %s (database)", (code) => {
  const market = marketOf(code);
  const starting = policy.startingLimits(market)!;
  const clock = new SystemClock();
  const ids = new UuidV7IdGenerator(clock);
  const [SARA, OMAR] = [ids.next<'Account'>(), ids.next<'Account'>()];
  const audit: AuditEntry[] = [];
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let repository: PrismaWalletLimitRepository;
  let outbox: RecordingModuleOutbox;
  let deps: ReturnType<typeof walletLimitDependencies>;

  const as = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'wallet-limits-db-0001',
    );
  const inForce = async () => {
    const read = await db.unitOfWork.run(market, async () =>
      ok(await storedWalletLimits(repository, policy).inForceAt(market, clock.now())),
    );
    if (!read.ok) throw new Error('read failed');
    return read.value;
  };
  const follows = async (setting: WalletLimitSetting) => {
    const view = await viewLimits(deps, as(SARA));
    if (!view.ok) throw new Error(view.error.code);
    return view.value.limits.find(({ definition }) => definition.setting === setting)!.followsId;
  };
  const change = async (setting: WalletLimitSetting, amount: bigint, by = SARA) =>
    changeLimit(deps, as(by), {
      setting,
      amount: String(amount),
      followsId: await follows(setting),
      reason: REASON,
    });

  /** One raw row, for what the flow would never send. */
  const insert = (row: Record<string, unknown>, client = sql) => {
    const now = new Date();
    const full = {
      id: randomUUID(),
      market_id: code,
      tenant_id: 'default',
      setting: 'expiring-soon-days',
      amount: 5,
      amount_before: 6,
      supersedes_id: null,
      reason: REASON,
      requested_at: now,
      requested_by: SARA,
      needs_approval: false,
      starts_at: now,
      ...row,
    };
    const columns = Object.keys(full);
    return client.query(
      `INSERT INTO wallet.limit_versions (${columns.join(', ')})
       VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
      Object.values(full),
    );
  };

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    repository = new PrismaWalletLimitRepository(db.service);
    outbox = new RecordingModuleOutbox(WALLET_EVENTS);
    deps = walletLimitDependencies({
      unitOfWork: db.unitOfWork,
      clock,
      ids,
      stepUp: new FakeStepUp(),
      policy,
      outbox,
      audit: {
        record: (_context, entry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      repository,
      namesOf: () => Promise.resolve(new Map([[SARA, 'Sara']])),
      settledAdmins: () => Promise.resolve([SARA, OMAR]),
    });
  });

  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  it('holds the hard limits of the code for every number, and knows no other number', async () => {
    for (const { setting, min, max } of WALLET_LIMIT_DEFINITIONS) {
      for (const amount of [min - 1n, max + 1n]) {
        await expect(insert({ setting, amount })).rejects.toMatchObject({
          code: CHECK,
          constraint: 'limit_versions_amount_check',
        });
      }
      for (const amount of [min, max]) {
        await sql.query('BEGIN');
        await insert({
          setting,
          amount,
          amount_before: max + 1n,
          starts_at: new Date(Date.now() + 73 * HOURS),
        });
        await sql.query('ROLLBACK');
      }
    }
    await expect(insert({ setting: 'spend-at-checkout', amount: 1 })).rejects.toMatchObject({
      code: CHECK,
    });
  });

  it('refuses what the flow would never write', async () => {
    const at = (hours: number) => new Date(Date.now() + hours * HOURS);
    for (const row of [
      { needs_approval: true, starts_at: null },
      { starts_at: at(71) },
      { starts_at: null },
      { reason: 'too short' },
    ]) {
      await expect(insert(row)).rejects.toMatchObject({ code: CHECK });
    }
    for (const row of [
      { requested_at: at(-1), starts_at: at(-1) },
      { announced_at: new Date() },
      { approved_at: new Date(), approved_by: OMAR },
    ]) {
      await expect(insert(row)).rejects.toMatchObject({ code: RESTRICT });
    }
    await expect(sql.query('DELETE FROM wallet.limit_versions')).rejects.toMatchObject({
      code: NO_PRIVILEGE,
    });
    await expect(sql.query('UPDATE wallet.limit_versions SET amount = 1')).rejects.toMatchObject({
      code: NO_PRIVILEGE,
    });
    await expect(owner.query('TRUNCATE wallet.limit_versions CASCADE')).rejects.toMatchObject({
      code: RESTRICT,
    });
  });

  it('lets no change in the risky direction start at once or without a second admin', async () => {
    const risky = [
      ['balance-cap', 5, 4],
      ['spend-confirm-above', 5, 4],
      ['promo-expiry-months', 5, 4],
      ['promo-expiry-months', 5, 6],
      ['admin-issue-cap', 5, 4],
      ['admin-daily-cap', 5, 4],
      // Nothing changes.
      ['expiring-soon-days', 5, 5],
    ] as const;
    for (const [setting, amount, before] of risky) {
      await expect(insert({ setting, amount, amount_before: before })).rejects.toMatchObject({
        code: CHECK,
        constraint: 'limit_versions_direction_check',
      });
    }
    // Nor does a cap of an admin wait without one.
    await expect(
      insert({
        setting: 'admin-issue-cap',
        amount_before: 4,
        starts_at: new Date(Date.now() + 73 * HOURS),
      }),
    ).rejects.toMatchObject({ constraint: 'limit_versions_direction_check' });
  });

  it('a safe change is in force at once; the next one follows it', async () => {
    const first = starting.expiringSoonDays + 1;
    expect(await change('expiring-soon-days', BigInt(first))).toMatchObject({ ok: true });
    expect(await inForce()).toEqual({ ...starting, expiringSoonDays: first });
    expect(await change('expiring-soon-days', BigInt(first + 1))).toMatchObject({ ok: true });
    expect(await inForce()).toEqual({ ...starting, expiringSoonDays: first + 1 });
    // The amount it says it replaces is the one of the change it follows.
    const followed = await follows('expiring-soon-days');
    await expect(
      insert({ amount: 7, amount_before: first, supersedes_id: followed }),
    ).rejects.toMatchObject({ code: RESTRICT });
    // Two changes never follow the same one.
    await expect(insert({ amount: 7 })).rejects.toMatchObject({ code: UNIQUE });
  });

  it('a raise waits, one at a time, and can be cancelled', async () => {
    const more = starting.balanceCapMinor + 1n;
    const asked = await change('balance-cap', more);
    if (!asked.ok) throw new Error(asked.error.code);
    expect((await inForce()).balanceCapMinor).toBe(starting.balanceCapMinor);
    expect(await change('balance-cap', more + 1n)).toEqual({
      ok: false,
      error: { code: 'limit.pending' },
    });
    expect(await cancelLimit(deps, as(OMAR), { id: asked.value.id, reason: REASON })).toMatchObject(
      { ok: true },
    );
    // A decided row stays as it is.
    await expect(
      owner.query('UPDATE wallet.limit_versions SET cancel_reason = $1 WHERE id = $2', [
        'Another reason altogether.',
        asked.value.id,
      ]),
    ).rejects.toMatchObject({ code: RESTRICT });
    expect(await change('balance-cap', more)).toMatchObject({ ok: true });
  });

  it('a higher staff cap waits for a second admin, also in the database', async () => {
    const asked = await change('admin-daily-cap', starting.adminDailyCapMinor + 1n);
    if (!asked.ok) throw new Error(asked.error.code);
    await expect(
      sql.query(
        `UPDATE wallet.limit_versions SET approved_at = now(), approved_by = $1,
           starts_at = now() + interval '73 hours' WHERE id = $2`,
        [SARA, asked.value.id],
      ),
    ).rejects.toMatchObject({ code: CHECK, constraint: 'limit_versions_approval_check' });
    expect(await approveLimit(deps, as(OMAR), { id: asked.value.id })).toMatchObject({ ok: true });
    expect((await inForce()).adminDailyCapMinor).toBe(starting.adminDailyCapMinor);
    const history = await viewLimitHistory(deps, as(OMAR));
    expect(history.ok && history.value[0]).toMatchObject({
      version: {
        id: asked.value.id,
        amountBefore: starting.adminDailyCapMinor,
        approvedBy: OMAR,
      },
      requestedBy: 'Sara',
    });
  });

  it('two admins at the same moment: one change is stored', async () => {
    const answers = await Promise.all(
      [SARA, OMAR].map((by) =>
        changeLimit(deps, as(by), {
          setting: 'request-expiry-days',
          amount: String(starting.adminRequestExpiryDays + 1),
          followsId: null,
          reason: REASON,
        }),
      ),
    );
    expect(answers.filter(({ ok: stored }) => stored)).toHaveLength(1);
  });

  it('tells the admins once that a change whose wait ended is in force', async () => {
    const id = randomUUID();
    // Only the past can hold such a row, so the guard is off while the owner writes it.
    await owner.query('BEGIN');
    await owner.query('ALTER TABLE wallet.limit_versions DISABLE TRIGGER limit_versions_guard');
    await insert(
      {
        id,
        setting: 'spend-confirm-above',
        amount: 7,
        amount_before: 8,
        requested_at: new Date(Date.now() - 80 * HOURS),
        starts_at: new Date(Date.now() - 8 * HOURS),
      },
      owner,
    );
    await owner.query('ALTER TABLE wallet.limit_versions ENABLE TRIGGER limit_versions_guard');
    await owner.query('COMMIT');
    expect((await inForce()).spendConfirmAboveMinor).toBe(7n);
    const system = testCallContext(market, 'system', 'wallet-limits-db-0002');
    const announce = () =>
      announceStartedLimits({ unitOfWork: db.unitOfWork, clock, outbox, repository }, system);
    const told = outbox.events.length;
    expect(await announce()).toEqual(ok(1));
    expect(outbox.events.slice(told)).toMatchObject([
      { aggregateId: id, payload: { setting: 'spend-confirm-above', news: 'started' } },
    ]);
    expect(await announce()).toEqual(ok(0));
    await expect(
      owner.query('UPDATE wallet.limit_versions SET announced_at = NULL WHERE id = $1', [id]),
    ).rejects.toMatchObject({ code: RESTRICT });
  });
});
