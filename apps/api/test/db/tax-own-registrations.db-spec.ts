import { randomUUID } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { TaxSecondAdminRule } from '../../src/modules/settings';
import {
  ownRegistrationAt,
  recordOwnRegistration,
} from '../../src/modules/tax/application/own-registration-flow';
import type { TaxDependencies } from '../../src/modules/tax/application/tax-dependencies';
import { CreateOwnRegistration } from '../../src/modules/tax/application/use-cases/create-own-registration.use-case';
import { DiscardOwnRegistration } from '../../src/modules/tax/application/use-cases/discard-own-registration.use-case';
import { ListOwnRegistrations } from '../../src/modules/tax/application/use-cases/list-own-registrations.use-case';
import { ReadOwnRegistrations } from '../../src/modules/tax/application/use-cases/read-own-registrations.use-case';
import { ReadOwnTaxStatus } from '../../src/modules/tax/application/use-cases/read-own-tax-status.use-case';
import { RecordOwnRegistration } from '../../src/modules/tax/application/use-cases/record-own-registration.use-case';
import { WithdrawOwnRegistration } from '../../src/modules/tax/application/use-cases/withdraw-own-registration.use-case';
import type { PlacedOrders } from '../../src/modules/tax/contracts/placed-orders.contract';
import { ConfigTaxPolicy } from '../../src/modules/tax/infrastructure/config-tax-policy';
import { PrismaOwnRegistrationRepository } from '../../src/modules/tax/infrastructure/prisma-own-registration.repository';
import { PrismaRateVersionRepository } from '../../src/modules/tax/infrastructure/prisma-rate-version.repository';
import { OwnTaxStatusFacadeImplementation } from '../../src/modules/tax/presentation/own-tax-status.facade';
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

// Mondapac's own tax registration on PostgreSQL, as the application role, in both Market fixtures
// (ADR-0073 decision 6): the life of a period through the real use cases, the status they give, and what
// the guard trigger refuses to everybody. Every test ends with no recorded period.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-12-26T05:00:00Z');
const REASON = 'The registration was confirmed today.';
const REFUSED = '23001';

describe.each(TEST_MARKETS)('the own registration of Mondapac in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(START);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const zone = new ConfigTaxPolicy(markets).settings(market)!.timeZone;
  const midnight = (day: string) => Temporal.PlainDate.from(day).toZonedDateTime(zone).toInstant();
  const adminNamed = (n: number, where = market): CallContext =>
    testCallContext(
      where,
      testAuthenticatedActor(where, {
        population: 'admin',
        sellerId: null,
        sessionId: ids.next<'Session'>(),
        accountId: `01928a3c-0000-7000-8000-0000000000${n.toString(16)}` as Id<'Account'>,
      }),
    );
  const admin = adminNamed(0xb1);
  const second = adminNamed(0xb2);
  const system = testCallContext(market, 'system');

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: TaxDependencies;
  let audited: AuditEntry[];
  let codes: (readonly [string, string | undefined])[];
  let hasCode: boolean;
  let rule: TaxSecondAdminRule;
  let orders: number | null;
  let spans: Parameters<PlacedOrders['countIn']>[1][];
  /** What another admin does while the orders are counted. */
  let meanwhile: (() => Promise<unknown>) | null = null;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await db.close();
  });
  beforeEach(() => {
    [audited, codes, hasCode, orders, spans] = [[], [], true, 0, []];
    rule = { required: false, admins: [] };
    deps = {
      unitOfWork: db.unitOfWork,
      versions: new PrismaRateVersionRepository(db.service),
      ownRegistrations: new PrismaOwnRegistrationRepository(db.service),
      placedOrders: {
        countIn: async (_context, asked) => {
          spans.push(asked);
          const work = meanwhile;
          meanwhile = null;
          await work?.();
          return orders;
        },
      },
      policy: new ConfigTaxPolicy(markets),
      adminNames: { namesOf: () => Promise.resolve(new Map()) },
      secondAdmin: { rule: () => Promise.resolve(rule) },
      stepUp: {
        consume: (_context, actionKey, subject) => {
          codes.push([actionKey, subject]);
          return Promise.resolve(
            hasCode
              ? ok({ sessionId: ids.next<'Session'>(), verifiedAt: clock.now() })
              : err({ code: 'second-factor.required' as const, actionKey }),
          );
        },
      },
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids,
      clock,
      // The rest belongs to other flows of the module.
    } as Partial<TaxDependencies> as TaxDependencies;
  });
  afterEach(async () => {
    clock.set(START);
    [hasCode, orders] = [true, 0];
    rule = { required: false, admins: [] };
    const { draft, periods } = await list();
    if (draft !== null) await discard(draft.id);
    for (const { id } of periods) expect(await withdraw(id)).toMatchObject({ ok: true });
    expect(await status()).toBe('unknown');
  });

  const list = async (by = admin) => {
    const listed = await new ListOwnRegistrations(gate, deps).execute(by, {});
    if (!listed.ok) throw new Error(listed.error.code);
    return listed.value;
  };
  const prepare = (
    registered: boolean,
    startsOn: string,
    replacesId: string | null = null,
    by = admin,
  ) =>
    new CreateOwnRegistration(gate, deps).execute(by, {
      body: { registered, startsOn, replacesId },
    });
  const prepared = async (...args: Parameters<typeof prepare>) => {
    const made = await prepare(...args);
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    return made.value.id;
  };
  const record = (periodId: string, by = admin, reason = REASON) =>
    new RecordOwnRegistration(gate, deps).execute(by, { periodId, version: 1, reason });
  const recorded = async (...args: Parameters<typeof prepare>) => {
    const id = await prepared(...args);
    expect(await record(id)).toEqual(ok({ id, version: 2 }));
    return id;
  };
  const withdraw = (periodId: string, by = admin) =>
    new WithdrawOwnRegistration(gate, deps).execute(by, { periodId, version: 2, reason: REASON });
  const discard = (periodId: string) =>
    new DiscardOwnRegistration(gate, deps).execute(admin, { periodId, version: 1 });
  const status = async (context = system) => {
    const read = await new OwnTaxStatusFacadeImplementation(
      new ReadOwnTaxStatus(gate, deps),
      new ReadOwnRegistrations(gate, deps),
    ).ownTaxStatus(context);
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const refusedBy = async (client: Client, statement: string, values: unknown[]) =>
    client.query(statement, values).then(
      () => null,
      (error: { code?: string }) => error.code,
    );

  it('starts unknown, and a prepared period changes nothing until it is recorded', async () => {
    expect(await list()).toMatchObject({
      status: 'unknown',
      inForceId: null,
      draft: null,
      periods: [],
    });
    const id = await prepared(true, '2026-12-01');
    expect(await status()).toBe('unknown');
    expect(await list()).toMatchObject({
      status: 'unknown',
      draft: { id, status: 'draft', subject: `${id}:1`, blockedBy: null, registered: true },
    });
    expect(await record(id)).toEqual(ok({ id, version: 2 }));
    expect(codes).toEqual([['tax.own-registration.record', `${id}:1`]]);
    expect(await status()).toBe('registered');
    expect(await status(testCallContext(marketOf(otherMarketOf(code)), 'system'))).toBe('unknown');
    const seen = await list();
    expect(seen).toMatchObject({
      status: 'registered',
      inForceId: id,
      draft: null,
      periods: [{ id, status: 'recorded', recorded: { reason: REASON } }],
    });
    expect(seen.periods[0]!.startsOn.toString()).toBe('2026-12-01');

    expect(await withdraw(id)).toEqual(ok({ id, version: 3 }));
    expect(codes[1]).toEqual(['tax.own-registration.withdraw', `${id}:2`]);
    expect(await status()).toBe('unknown');
    expect((await list()).history[0]).toMatchObject({ id, status: 'withdrawn' });
    expect(audited.map(({ action }) => action)).toEqual([
      'tax.own-registration.create',
      'tax.own-registration.record',
      'tax.own-registration.withdraw',
    ]);
    // The audit says that a reason was given, never the reason.
    expect(JSON.stringify(audited)).not.toContain(REASON);
  });

  it('gives each moment the period of its day, from midnight in the zone of the Market', async () => {
    const no = await recorded(false, '2026-11-01');
    const yes = await recorded(true, '2027-01-10');
    const at = async (instant: Temporal.Instant) => {
      const read = await ownRegistrationAt(deps, system, instant);
      return read.ok ? read.value : read.error;
    };
    const change = midnight('2027-01-10');
    expect(await at(midnight('2026-11-01').subtract({ milliseconds: 1 }))).toEqual({
      registered: null,
      periodId: null,
    });
    expect(await at(change.subtract({ milliseconds: 1 }))).toEqual({
      registered: false,
      periodId: no,
    });
    expect(await at(change)).toEqual({ registered: true, periodId: yes });
    expect(await status()).toBe('not-registered');
    // A period in the middle is not withdrawn: the one after it would lose its meaning.
    expect(await withdraw(no)).toMatchObject({ error: { code: 'tax.own-registration-state' } });
  });

  it('counts the orders of the time a change touches, and prepares nothing without the number', async () => {
    orders = 12;
    const first = await recorded(false, '2026-12-01');
    expect(spans[0]).toEqual([{ from: midnight('2026-12-01'), to: START }]);
    // Withdrawing it touches the same time.
    expect((await list()).periods[0]!.ordersAffected).toBe(12);
    spans.length = 0;
    // A start in the future touches no placed order, so nobody is asked.
    const later = await prepared(true, '2027-02-01');
    expect(spans).toHaveLength(0);
    expect((await list()).draft!.ordersAffected).toBe(0);
    await discard(later);

    orders = null;
    expect(await prepare(true, '2026-12-20')).toEqual(err({ code: 'tax.unavailable' }));
    expect((await list()).draft).toBeNull();
    expect((await list()).inForceId).toBe(first);
  });

  it('counts again when a prepared period is recorded later, and when one is withdrawn', async () => {
    const id = await prepared(true, '2026-12-27');
    expect(spans).toEqual([]);
    clock.advance(Temporal.Duration.from({ hours: 72 }));
    orders = 9;
    expect((await list()).draft!.ordersAffected).toBe(9);
    // Without the number nothing is recorded, and the page says that it is not known.
    orders = null;
    expect(await record(id)).toEqual(err({ code: 'tax.unavailable' }));
    expect((await list()).draft!.ordersAffected).toBeNull();
    orders = 10;
    expect(await record(id)).toMatchObject({ ok: true });
    expect(spans.at(-1)).toEqual([{ from: midnight('2026-12-27'), to: clock.now() }]);
    expect(audited.at(-1)).toMatchObject({ after: { ordersAffected: 10 } });
    orders = 11;
    expect(await withdraw(id)).toMatchObject({ ok: true });
    expect(audited.at(-1)).toMatchObject({
      action: 'tax.own-registration.withdraw',
      after: { ordersAffected: 11 },
    });
  });

  it('withdraws nothing on a count that another admin made old', async () => {
    const first = await recorded(false, '2026-11-01');
    const last = await recorded(true, '2026-12-10');
    meanwhile = () => recorded(false, '2026-11-15', first);
    expect(await withdraw(last)).toEqual(err({ code: 'conflict.stale' }));
    expect((await list()).periods.map(({ id }) => id)).toContain(last);
  });

  it('corrects a recorded period and keeps the old row as replaced', async () => {
    const first = await recorded(false, '2026-11-01');
    const wrong = await recorded(true, '2026-12-10');
    // It stays after the one before it, and says something else than its neighbours.
    expect(await prepare(true, '2026-11-01', wrong)).toMatchObject({
      error: {
        code: 'validation.failed',
        fields: [{ path: 'startsOn', code: 'not-after-previous' }],
      },
    });
    expect(await prepare(false, '2026-12-15', wrong)).toMatchObject({
      error: { fields: [{ path: 'registered', code: 'unchanged' }] },
    });
    expect(await prepare(true, '2026-12-15', randomUUID())).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'replacesId' }] },
    });
    const right = await recorded(true, '2026-12-15', wrong);
    // Only the days between the two starts change.
    expect(spans.at(-1)).toEqual([{ from: midnight('2026-12-10'), to: midnight('2026-12-15') }]);
    const { periods, history } = await list();
    expect(periods.map(({ id }) => id)).toEqual([right, first]);
    expect(history.find(({ id }) => id === wrong)).toMatchObject({
      status: 'replaced',
      ended: { reason: null },
    });
    expect(audited.at(-1)).toMatchObject({
      action: 'tax.own-registration.record',
      before: { replacedRegistered: true },
    });
  });

  it('holds one prepared period, and withdraws nothing beside it', async () => {
    const first = await recorded(true, '2026-12-01');
    const draft = await prepared(false, '2027-03-01');
    expect(await prepare(false, '2027-04-01')).toMatchObject({
      error: { code: 'tax.own-registration-prepared' },
    });
    expect(await withdraw(first)).toMatchObject({
      error: { code: 'tax.own-registration-prepared' },
    });
    expect(await discard(draft)).toEqual(ok({ id: draft, version: 1 }));
    expect(await discard(draft)).toMatchObject({
      error: { code: 'tax.own-registration-not-found' },
    });
    expect(audited.at(-1)?.action).toBe('tax.own-registration.discard');
  });

  it('changes nothing without the code, with a short reason or on a stale page', async () => {
    const id = await prepared(true, '2026-12-01');
    hasCode = false;
    expect(await record(id)).toMatchObject({ error: { code: 'second-factor.required' } });
    expect(await status()).toBe('unknown');
    hasCode = true;
    expect(await record(id, admin, 'short')).toMatchObject({
      error: { code: 'validation.failed' },
    });
    expect(await withdraw(id)).toMatchObject({ error: { code: 'conflict.stale' } });
    expect(await record(id)).toMatchObject({ ok: true });
    expect(await record(id)).toMatchObject({ error: { code: 'conflict.stale' } });
    hasCode = false;
    expect(await withdraw(id)).toMatchObject({ error: { code: 'second-factor.required' } });
    expect(await status()).toBe('registered');
  });

  it('lets only another admin record while two are required, and withdraws nothing', async () => {
    const id = await prepared(true, '2026-12-01');
    const accountOf = ({ actor }: CallContext) =>
      actor.kind === 'authenticated' ? [actor.accountId] : [];
    rule = { required: true, admins: [admin, second].flatMap(accountOf) };
    expect(await record(id)).toMatchObject({ error: { code: 'tax.second-admin-required' } });
    expect((await list()).draft!.blockedBy).toBe('tax.second-admin-required');
    expect((await list(second)).draft!.blockedBy).toBeNull();
    expect(await record(id, second)).toMatchObject({ ok: true });
    expect((await list(second)).periods[0]!.blockedBy).toBe('tax.second-admin-no-step');
    for (const by of [admin, second]) {
      expect(await withdraw(id, by)).toMatchObject({ error: { code: 'tax.second-admin-no-step' } });
    }
    expect(await status()).toBe('registered');
  });

  it('refuses an admin without the key, a support session and another Market', async () => {
    const id = await prepared(true, '2026-12-01');
    const without = createUseCaseGate(markets, {
      check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
    });
    const denied = err({ code: 'access.denied' });
    const decision = { periodId: id, version: 1, reason: REASON };
    expect(await new ListOwnRegistrations(without, deps).execute(admin, {})).toEqual(denied);
    expect(await new RecordOwnRegistration(without, deps).execute(admin, decision)).toEqual(denied);
    // The gate takes no context made by hand, so the marker is checked behind it.
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: randomUUID() } },
    } as unknown as CallContext;
    expect(await recordOwnRegistration(deps, actingAs, decision)).toEqual(denied);
    // The status itself is for the system.
    expect(await new ReadOwnTaxStatus(gate, deps).execute(admin, {})).toMatchObject({ ok: false });

    const elsewhere = adminNamed(0xb1, marketOf(otherMarketOf(code)));
    expect((await list(elsewhere)).draft).toBeNull();
    expect(await record(id, elsewhere)).toMatchObject({
      error: { code: 'tax.own-registration-not-found' },
    });
  });

  it('is unavailable, and never "unknown", when the periods cannot be read', async () => {
    const down = {
      ...deps,
      ownRegistrations: Object.assign(new PrismaOwnRegistrationRepository(db.service), {
        inForceAt: () => Promise.reject(new Error('down')),
      }),
    };
    expect(await new ReadOwnTaxStatus(gate, down).execute(system, {})).toEqual(
      err({ code: 'tax.unavailable' }),
    );
  });

  it('keeps a recorded period as it is, whoever asks', async () => {
    const id = await recorded(true, '2026-12-01');
    for (const client of [sql, owner]) {
      expect(await refusedBy(client, 'DELETE FROM tax.own_registrations WHERE id = $1', [id])).toBe(
        REFUSED,
      );
      const back = "UPDATE tax.own_registrations SET status = 'draft', version = 1 WHERE id = $1";
      expect(await refusedBy(client, back, [id])).toBe(REFUSED);
    }
    const flip = 'UPDATE tax.own_registrations SET registered = false WHERE id = $1';
    expect(await refusedBy(owner, flip, [id])).toBe(REFUSED);
    // The application cannot even name the content columns.
    expect(await refusedBy(sql, flip, [id])).toBe('42501');
    const copy = `INSERT INTO tax.own_registrations SELECT (jsonb_populate_record(r, jsonb_build_object(
      'id', $2::text, 'starts_on', '2026-12-02'))).* FROM tax.own_registrations r WHERE id = $1`;
    expect(await refusedBy(owner, copy, [id, randomUUID()])).toBe(REFUSED);
    expect(await refusedBy(owner, 'TRUNCATE tax.own_registrations', [])).toBe(REFUSED);
  });
});
