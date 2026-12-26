import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { FakeLivePopup } from '../../src/modules/engagement/application/testing/in-memory-popup-counts';
import { PurgeExpiredSignUpCounts } from '../../src/modules/engagement/application/use-cases/purge-expired-sign-up-counts.use-case';
import { RecordSignUpStep } from '../../src/modules/engagement/application/use-cases/record-sign-up-step.use-case';
import { SIGN_UP_STEPS } from '../../src/modules/engagement/domain/sign-up-count';
import { PrismaSignUpCountRepository } from '../../src/modules/engagement/infrastructure/prisma-sign-up-count.repository';
import { CountedSignUpsOfDay } from '../../src/modules/identity/application/use-cases/counted-sign-ups-of-day.use-case';
import { ForgetSignUpDay } from '../../src/modules/identity/application/use-cases/forget-sign-up-day.use-case';
import { SignUpDaysToCount } from '../../src/modules/identity/application/use-cases/sign-up-days-to-count.use-case';
import type { SignUpSource } from '../../src/modules/identity/domain/sign-up-source';
import { PrismaSignUpSourceRepository } from '../../src/modules/identity/infrastructure/sign-up-sources/prisma-sign-up-source.repository';
import { SignUpSourcesFacadeImplementation } from '../../src/modules/identity/presentation/sign-up-sources.facade';
import { RollUpGuestSignUps } from '../../src/modules/reporting/application/use-cases/roll-up-guest-sign-ups.use-case';
import { FacadeGuestSignUpSources } from '../../src/modules/reporting/infrastructure/facade-guest-sign-up-sources';
import { PrismaGuestSignUpStore } from '../../src/modules/reporting/infrastructure/prisma-guest-sign-up-store';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { expectSystemOnly } from '../support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Guest sign-up measurement (PR 1.2) as the application role, in both Market fixtures: the steps of
// the popup are added to in the database; where an account was created is read for days that are due
// only, with its confirmed accounts, becomes one row of totals per place and group, and is deleted;
// it goes with its account and by day 34 whatever the roll-up did; the CHECKs keep the closed lists.
// Ordering's read is a fake here (its own db-spec: ordering-reporting-reads).

const NOW = Temporal.Instant.from('2024-06-30T00:10:00Z');
const DUE = Temporal.PlainDate.from('2024-05-31');
const CHECK = '23514';
const DENIED = '42501';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('guest sign-up measurement in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, null);
  const system = testCallContext(market, 'system');
  let db: Persistence;
  let app: Client;
  let owner: Client;
  let sources: PrismaSignUpSourceRepository;
  let created: string[] = [];

  beforeAll(async () => {
    db = createPersistence();
    sources = new PrismaSignUpSourceRepository(db.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await app.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await app.end();
    await owner.end();
  });
  beforeEach(() => clock.set(NOW));
  afterEach(async () => {
    await owner.query('DELETE FROM identity.accounts WHERE id = ANY($1::uuid[])', [created]);
    await owner.query('DELETE FROM reporting.guest_sign_up_days');
    await owner.query('DELETE FROM engagement.sign_up_counts');
    created = [];
  });

  /** An account of the Market with what its sign-up said on `day`. */
  async function signedUp(
    day: Temporal.PlainDate,
    said: SignUpSource,
    { confirmed = true, where = market } = {},
  ): Promise<Id<'Account'>> {
    const id = ids.next<'Account'>();
    created.push(id);
    const email = `guest-${randomUUID()}@example.com`;
    const at = '2024-01-01T00:00:00Z';
    await owner.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', 'customer', $3, $3, 'active', $4, $5, 1, $5)`,
      [id, where.marketId, email, confirmed ? at : null, at],
    );
    await db.unitOfWork.run(where, async () => ok(await sources.put(where, id, said, day)));
    return id;
  }
  const rowsOf = async (accountIds: readonly string[]) =>
    (
      await app.query<{ account_id: string; source: string; arm: string | null; day: string }>(
        `SELECT account_id, source, arm, to_char(created_day, 'YYYY-MM-DD') AS day
           FROM identity.sign_up_sources WHERE account_id = ANY($1::uuid[]) ORDER BY account_id`,
        [accountIds],
      )
    ).rows;
  const totals = async () =>
    (
      await app.query<Record<string, unknown>>(
        `SELECT market_id, to_char(created_day, 'YYYY-MM-DD') AS day, source, arm, signed_up, ordered
           FROM reporting.guest_sign_up_days ORDER BY market_id, created_day, source, arm`,
      )
    ).rows.map((row) => Object.values(row));
  const facade = () => {
    const deps = { unitOfWork: db.unitOfWork, signUpSources: sources, clock };
    return new SignUpSourcesFacadeImplementation(
      new SignUpDaysToCount(gate, deps),
      new CountedSignUpsOfDay(gate, deps),
      new ForgetSignUpDay(gate, deps),
    );
  };
  const rollUp = (ordered: readonly string[]) =>
    new RollUpGuestSignUps(gate, {
      unitOfWork: db.unitOfWork,
      store: new PrismaGuestSignUpStore(db.service),
      sources: new FacadeGuestSignUpSources(facade(), {
        firstOrdersPaidBefore: (_context, { accountIds }) =>
          Promise.resolve(ok(accountIds.filter((id) => ordered.includes(id)))),
      }),
      clock,
    }).execute(system, {});

  it('adds up the two groups of the test over the days asked for, in this Market only', async () => {
    const store = new PrismaGuestSignUpStore(db.service);
    const counts = new PrismaSignUpCountRepository(db.service);
    const [from, to] = [DUE.subtract({ days: 6 }), DUE];
    const groups = (n: number) => [
      { source: 'popup', arm: 'A', accounts: n, ordered: 1 },
      { source: 'checkout', arm: 'A', accounts: n, ordered: 0 },
      { source: 'cart', arm: 'B', accounts: n, ordered: 0 },
      { source: 'popup', arm: 'none', accounts: 50, ordered: 50 },
    ];
    const write = (where: typeof market, day: Temporal.PlainDate, n: number) =>
      db.unitOfWork.run(where, async () => {
        for (const arm of ['A', 'A', 'B'] as const) {
          await counts.add(where, day, NOW, { arm, device: 'phone', step: 'reached' });
        }
        await counts.add(where, day, NOW, { arm: 'A', device: 'desktop', step: 'reached' });
        await counts.add(where, day, NOW, { arm: 'B', device: 'phone', step: 'shown' });
        return ok(await store.insertDay(where, day, groups(n), NOW));
      });
    await write(market, from, 2);
    await write(market, to, 3);
    await write(market, from.subtract({ days: 1 }), 100);
    await write(market, to.add({ days: 1 }), 100);
    await write(other, to, 100);
    const read = await db.unitOfWork.run(
      market,
      async () =>
        ok([
          await store.totalsByGroup(market, from, to),
          await counts.reachedByArm(market, from, to),
          await store.totalsByGroup(market, to.add({ days: 5 }), to.add({ days: 9 })),
          await counts.reachedByArm(market, to.add({ days: 5 }), to.add({ days: 9 })),
        ]),
      { readOnly: true },
    );
    expect(read).toEqual(
      ok([
        { A: { accounts: 10, ordered: 2 }, B: { accounts: 5, ordered: 0 } },
        { A: 6, B: 2 },
        { A: { accounts: 0, ordered: 0 }, B: { accounts: 0, ordered: 0 } },
        { A: 0, B: 0 },
      ]),
    );
  });

  it('rolls a due day up into totals, deletes it, and leaves other days and Markets', async () => {
    const popup: SignUpSource = { source: 'popup', arm: 'A' };
    const a = await signedUp(DUE, popup);
    const b = await signedUp(DUE, popup);
    const c = await signedUp(DUE, { source: 'checkout', arm: null });
    const unconfirmed = await signedUp(DUE, popup, { confirmed: false });
    const early = await signedUp(DUE.add({ days: 1 }), popup);
    const elsewhere = await signedUp(DUE, popup, { where: other });

    expect(await rollUp([a])).toEqual(ok({ days: 1, failedDays: 0, purged: 0 }));
    const expected = [
      [code, '2024-05-31', 'checkout', 'none', 1, 0],
      [code, '2024-05-31', 'popup', 'A', 2, 1],
    ];
    expect(await totals()).toEqual(expected);
    const left = await rowsOf([a, b, c, unconfirmed, early, elsewhere]);
    expect(left.map((row) => row.account_id)).toEqual([early, elsewhere].sort());

    // A second run has nothing to do; rows of a day that has totals never change them.
    await signedUp(DUE, popup);
    expect(await rollUp([])).toEqual(ok({ days: 1, failedDays: 0, purged: 0 }));
    expect(await totals()).toEqual(expected);

    clock.set(Temporal.Instant.from('2025-07-01T00:10:00Z'));
    expect(await rollUp([])).toMatchObject({ ok: true, value: { purged: 2 } });
  });

  it('pages a day by account id, and answers or deletes no day that is not due', async () => {
    const said: SignUpSource = { source: 'follow', arm: 'B' };
    const three = [
      await signedUp(DUE, said),
      await signedUp(DUE, said),
      await signedUp(DUE, said),
    ].sort();
    const page = (after: Id<'Account'> | null) =>
      db.unitOfWork.run(market, async () => ok(await sources.confirmedOf(market, DUE, after, 2)), {
        readOnly: true,
      });
    const first = await page(null);
    if (!first.ok) throw new Error('unit failed');
    expect(first.value.map((row) => row.accountId)).toEqual(three.slice(0, 2));
    const second = await page(first.value[1]!.accountId);
    expect(second).toEqual(ok([{ accountId: three[2], ...said }]));

    const refused = { ok: false, error: { code: 'validation.failed' } };
    const day = DUE.add({ days: 1 });
    expect(await facade().signUpsOf(system, { day, after: null })).toEqual(refused);
    expect(await facade().forgetDay(system, { day })).toEqual(refused);
    expect(await rowsOf(three)).toHaveLength(3);

    // On the day the purge deletes it, the day is no longer read: never half a count.
    clock.set(NOW.add({ hours: 24 * 3 }));
    expect(await facade().daysToCount(system)).toEqual(ok([DUE]));
    clock.set(NOW.add({ hours: 24 * 4 }));
    expect(await facade().daysToCount(system)).toEqual(ok([]));
    expect(await facade().signUpsOf(system, { day: DUE, after: null })).toEqual(refused);
    clock.set(NOW);

    await expectSystemOnly(code, (context) => facade().daysToCount(context));
    await expectSystemOnly(code, (context) =>
      facade().signUpsOf(context, { day: DUE, after: null }),
    );
    await expectSystemOnly(code, (context) => facade().forgetDay(context, { day: DUE }));
  });

  it('replaces or removes what an account said, and loses it with the account and by its day', async () => {
    const today = Temporal.PlainDate.from('2024-06-30');
    const kept = await signedUp(today.subtract({ days: 33 }), { source: 'popup', arm: 'A' });
    const old = await signedUp(today.subtract({ days: 34 }), { source: 'cart', arm: null });
    const quiet = await signedUp(today, { source: 'other', arm: null });
    const erased = await signedUp(today, { source: 'popup', arm: 'B' });
    await db.unitOfWork.run(market, async () => {
      await sources.put(market, quiet, null, today);
      return ok(await sources.purgeUntil(market, today.subtract({ days: 34 })));
    });
    // The application role deletes the account; the row goes by the cascade.
    await app.query('DELETE FROM identity.accounts WHERE id = $1', [erased]);
    expect((await rowsOf([kept, old, quiet, erased])).map((row) => row.account_id)).toEqual([kept]);

    await db.unitOfWork.run(market, async () =>
      ok(await sources.put(market, kept, { source: 'checkout', arm: null }, today)),
    );
    expect(await rowsOf([kept])).toEqual([
      { account_id: kept, source: 'checkout', arm: null, day: '2024-06-30' },
    ]);
  });

  it('adds the steps up per group and screen class, losing none, and purges by the day', async () => {
    const live = new FakeLivePopup();
    const popupId = ids.next<'StorefrontPopup'>();
    live.serve(code, popupId, 1);
    live.signUpForms.add(popupId);
    const deps = {
      unitOfWork: db.unitOfWork,
      signUpCounts: new PrismaSignUpCountRepository(db.service),
      livePopup: live,
      clock,
    };
    const record = new RecordSignUpStep(gate, deps);
    const send = (step: string, arm = 'A') =>
      record.execute(testCallContext(market, 'anonymous'), {
        body: { popupId, versionNo: 1, arm, device: 'phone', step },
        globalPrivacyControl: false,
      });
    const sent = await Promise.all([
      ...SIGN_UP_STEPS.map((step) => send(step)),
      ...Array.from({ length: 6 }, () => send('reached')),
      send('shown', 'B'),
    ]);
    expect(sent.every((answer) => answer.ok && answer.value.recorded)).toBe(true);
    const rows = async () =>
      (
        await app.query<Record<string, unknown>>(
          `SELECT arm, device, reached, shown, closed, code_requested, code_confirmed,
                  account_created
             FROM engagement.sign_up_counts WHERE market_id = $1 ORDER BY arm`,
          [code],
        )
      ).rows.map((row) => Object.values(row));
    expect(await rows()).toEqual([
      ['A', 'phone', 7, 1, 1, 1, 1, 1],
      ['B', 'phone', 0, 1, 0, 0, 0, 0],
    ]);
    const purge = new PurgeExpiredSignUpCounts(gate, deps);
    clock.set(Temporal.Instant.from('2025-07-30T10:00:00Z'));
    expect(await purge.execute(system, {})).toEqual(ok({ signUpCounts: 0 }));
    // 31 July less 13 months is 30 June too: June has no 31st.
    clock.set(Temporal.Instant.from('2025-08-01T10:00:00Z'));
    expect(await purge.execute(system, {})).toEqual(ok({ signUpCounts: 2 }));
  });

  it('refuses values outside the lists, and a change of a day’s totals', async () => {
    const id = await signedUp(DUE, { source: 'popup', arm: 'A' });
    const codeOf = async (client: Client, statement: string, values: unknown[] = []) => {
      try {
        await client.query(statement, values);
        return 'ok';
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    for (const set of ["source = 'home'", "arm = 'C'"]) {
      expect(
        await codeOf(app, `UPDATE identity.sign_up_sources SET ${set} WHERE account_id = $1`, [id]),
      ).toBe(CHECK);
    }
    const day = (source: string, arm: string, accounts: number, ordered: number) =>
      codeOf(
        app,
        `INSERT INTO reporting.guest_sign_up_days
           (market_id, tenant_id, created_day, source, arm, signed_up, ordered, recorded_at)
         VALUES ($1, 'default', '2024-05-01', $2, $3, $4, $5, now())`,
        [code, source, arm, accounts, ordered],
      );
    expect(await day('home', 'A', 1, 0)).toBe(CHECK);
    expect(await day('popup', 'C', 1, 0)).toBe(CHECK);
    expect(await day('popup', 'A', 0, 0)).toBe(CHECK);
    expect(await day('popup', 'A', 1, 2)).toBe(CHECK);
    expect(await day('popup', 'A', 2, 1)).toBe('ok');
    expect(await codeOf(app, 'UPDATE reporting.guest_sign_up_days SET signed_up = 9')).toBe(DENIED);
    const count = (arm: string, device: string, reached: number) =>
      codeOf(
        app,
        `INSERT INTO engagement.sign_up_counts
           (market_id, tenant_id, day, arm, device, reached, updated_at)
         VALUES ($1, 'default', '2024-05-01', $2, $3, $4, now())`,
        [code, arm, device, reached],
      );
    expect(await count('C', 'phone', 1)).toBe(CHECK);
    expect(await count('A', 'tablet', 1)).toBe(CHECK);
    expect(await count('A', 'phone', -1)).toBe(CHECK);
  });
});
