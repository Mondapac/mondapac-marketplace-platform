import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type {
  ConnectionAction,
  ConnectionValueRecord,
} from '../../src/platform/connections/connection-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PrismaConnectionStore } from '../../src/platform/persistence/connections/prisma-connection-store';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The keys of outside services as the application role on both Market fixtures (ADR-0080): one version at
// a time, an entered set that never changes and is erased for good, and a history nobody can rewrite.

const T0 = Temporal.Instant.from('2026-12-27T01:00:00Z');
const [CHECK, UNIQUE, RESTRICT, NO_PRIVILEGE] = ['23514', '23505', '23001', '42501'];
const FOREIGN_KEY = '23503';
const [VALUES, CONNECTIONS, HISTORY, CHECKS, EVENTS] = [
  'platform.service_connection_values',
  'platform.service_connections',
  'platform.service_connection_history',
  'platform.service_connection_checks',
  'platform.service_connection_events',
];

describe.each(TEST_MARKETS)('connections in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(TEST_MARKETS.find((one) => one !== code)!);
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const ADMIN = ids.next<'Account'>();
  let db: Persistence;
  let store: PrismaConnectionStore;
  let app: Client;
  let owner: Client;
  let service: string;
  let count = 0;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaConnectionStore(db.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([app.connect(), owner.connect()]);
  });
  afterAll(async () => {
    await Promise.all([app.end(), owner.end()]);
    await db.close();
  });
  // A service of its own per test: nothing is ever deleted.
  beforeEach(() => {
    service = `test-${code.toLowerCase()}-${(count += 1)}`;
  });

  const inUnit = async <T>(work: () => Promise<T>, where: MarketContext = market): Promise<T> => {
    const result = await db.unitOfWork.run(where, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };
  const draftOf = (patch: Partial<ConnectionValueRecord> = {}): ConnectionValueRecord => ({
    ...{ id: ids.next<'ServiceConnectionValue'>(), service, seenVersion: 0 },
    sealed: { wrappedKey: 'wrapped', wrappingKeyId: 'key-1', fields: { guid: 'v1.sealed' } },
    ...{ hints: { guid: 'abcd', word: null }, createdAt: T0, createdBy: ADMIN, appliedAt: null },
    expiresAt: T0.add({ minutes: 15 }),
    ...patch,
  });
  const addDraft = async (patch: Partial<ConnectionValueRecord> = {}) => {
    const draft = draftOf(patch);
    await inUnit(() => store.addDraft(market, draft));
    return draft.id;
  };
  const set = (id: Id<'ServiceConnectionValue'>, where = market) =>
    inUnit(async () => (await store.values(where, [id]))[0], where);
  const change = async (
    action: ConnectionAction,
    currentValueId: Id<'ServiceConnectionValue'> | null,
    options: {
      version?: number;
      previous?: Id<'ServiceConnectionValue'> | null;
      confirmed?: Id<'ServiceConnectionValue'> | null;
    } = {},
  ) => {
    const before = await inUnit(() => store.find(market, service));
    const previousValueId =
      options.previous === undefined ? (before?.currentValueId ?? null) : options.previous;
    return inUnit(() =>
      store.apply(market, {
        record: {
          ...{ id: before?.id ?? ids.next<'ServiceConnection'>(), service, scope: 'market' },
          version: options.version ?? (before?.version ?? 0) + 1,
          ...{ lastAction: action, currentValueId, previousValueId, updatedAt: T0 },
          confirmedValueId:
            options.confirmed === undefined
              ? (before?.confirmedValueId ?? null)
              : options.confirmed,
          updatedBy: ADMIN,
        },
        previousExpiresAt: previousValueId === null ? null : T0.add({ hours: 24 }),
      }),
    );
  };
  const refused = async (client: Client, sql: string, params: unknown[], sqlstate: string) =>
    expect(client.query(sql, params)).rejects.toMatchObject({ code: sqlstate });

  it('keeps a draft, puts it in force and keeps the one before it for a restore', async () => {
    const first = await addDraft();
    expect(await set(first)).toMatchObject({
      ...{ service, seenVersion: 0, createdBy: ADMIN, appliedAt: null },
      ...{ hints: { guid: 'abcd', word: null }, sealed: { fields: { guid: 'v1.sealed' } } },
    });
    expect(await change('saved', first)).toBe(true);
    expect(await set(first)).toMatchObject({ appliedAt: T0, expiresAt: null });

    const secondSet = await addDraft({ seenVersion: 1 });
    await change('replaced', secondSet);
    expect(await inUnit(() => store.find(market, service))).toMatchObject({
      ...{ version: 2, lastAction: 'replaced', currentValueId: secondSet, previousValueId: first },
    });
    expect((await set(first))!.expiresAt!.toString()).toBe('2026-12-28T01:00:00Z');

    // The next change erases what neither pointer names.
    const third = await addDraft({ seenVersion: 2 });
    await change('replaced', third);
    expect((await set(first))!.sealed).toBeNull();
    expect((await set(secondSet))!.sealed).not.toBeNull();

    await change('leaked', null, { previous: null });
    for (const id of [first, secondSet, third]) expect((await set(id))!.sealed).toBeNull();
    const history = await inUnit(() => store.history(market, service, 10));
    expect(history.map((row) => [row.version, row.action, row.hints?.guid ?? null])).toEqual([
      ...[
        [4, 'leaked', null],
        [3, 'replaced', 'abcd'],
        [2, 'replaced', 'abcd'],
        [1, 'saved', 'abcd'],
      ],
    ]);
    expect(await inUnit(() => store.history(market, service, 1))).toHaveLength(1);
  });

  it('confirms the account of the set in force only, and only by a confirmation', async () => {
    const first = await addDraft();
    // No set is confirmed by being saved, and no service begins with a confirmation.
    for (const action of ['saved', 'confirmed']) {
      await refused(
        app,
        `INSERT INTO ${CONNECTIONS} (market_id, tenant_id, id, service, scope, version, current_value_id,
           confirmed_value_id, last_action, updated_at, updated_by_account_id)
         VALUES ($1, $6, gen_random_uuid(), $2, 'market', 1, $3, $3, $4, now(), $5)`,
        [market.marketId, service, first, action, ADMIN, market.tenantId],
        RESTRICT,
      );
    }
    await change('saved', first);
    const second = await addDraft({ seenVersion: 1 });
    await change('replaced', second);
    const update = (set: string, sqlstate: string) =>
      refused(
        app,
        `UPDATE ${CONNECTIONS} SET version = version + 1, ${set}
         WHERE market_id = $1 AND service = $2`,
        [market.marketId, service],
        sqlstate,
      );
    // Not beside another change, not without a set or for another one, and no set moves with it.
    await update("last_action = 'restored', confirmed_value_id = current_value_id", RESTRICT);
    await update("last_action = 'confirmed'", CHECK);
    await update("last_action = 'confirmed', confirmed_value_id = previous_value_id", CHECK);
    await update(
      `last_action = 'confirmed', confirmed_value_id = previous_value_id,
       current_value_id = previous_value_id, previous_value_id = current_value_id`,
      RESTRICT,
    );
    await change('confirmed', second, { previous: first, confirmed: second });
    const third = await addDraft({ seenVersion: 3 });
    await change('replaced', third);
    // Restoring the confirmed set needs no second confirmation.
    await change('restored', second);
    expect(await inUnit(() => store.find(market, service))).toMatchObject({
      ...{ version: 5, currentValueId: second, confirmedValueId: second },
    });
    const history = await inUnit(() => store.history(market, service, 10));
    expect(history.map(({ action }) => action)).toEqual([
      ...['restored', 'replaced', 'confirmed', 'replaced', 'saved'],
    ]);
  });

  it('keeps one open draft per service', async () => {
    const first = await addDraft();
    const second = await addDraft();
    expect((await set(first))!.sealed).toBeNull();
    expect((await set(second))!.sealed).not.toBeNull();
  });

  it('refuses to put an erased set in force; the caller rolls the unit back', async () => {
    const first = await addDraft();
    await addDraft();
    const record = {
      ...{ id: ids.next<'ServiceConnection'>(), service, scope: 'market' as const, version: 1 },
      ...{ lastAction: 'saved' as const, currentValueId: first, previousValueId: null },
      confirmedValueId: null,
      ...{ updatedAt: T0, updatedBy: ADMIN },
    };
    const answer = await db.unitOfWork.run<never, { readonly code: 'lost' }>(market, async () => {
      expect(await store.apply(market, { record, previousExpiresAt: null })).toBe(false);
      return err({ code: 'lost' });
    });
    expect(answer.ok).toBe(false);
    expect(await inUnit(() => store.find(market, service))).toBeNull();
  });

  it('puts the set before a replacement or a removal in force again', async () => {
    const [first, secondSet] = [await addDraft(), draftOf({ seenVersion: 1 })];
    await change('saved', first);
    await inUnit(() => store.addDraft(market, secondSet));
    await change('replaced', secondSet.id);
    expect(await change('restored', first)).toBe(true);
    expect(await set(first)).toMatchObject({ appliedAt: T0, expiresAt: null });
    expect((await set(secondSet.id))!.expiresAt).not.toBeNull();
    await change('removed', null);
    expect((await set(secondSet.id))!.sealed).toBeNull();
    expect(await change('restored', first, { previous: null })).toBe(true);
    expect(await set(first)).toMatchObject({ expiresAt: null, sealed: { wrappedKey: 'wrapped' } });
    expect(await inUnit(() => store.find(market, service))).toMatchObject({
      ...{ version: 5, lastAction: 'restored', currentValueId: first, previousValueId: null },
    });
  });

  it('makes the writers of one service wait for each other, and of no other service', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const taken = new Promise<void>((resolve) => (locked = resolve));
    const order: string[] = [];
    const first = inUnit(async () => {
      await store.lock(market, service);
      locked();
      await held;
      order.push('first');
    });
    await taken;
    const next = inUnit(async () => {
      await store.lock(market, service);
      order.push('next');
    });
    await inUnit(() => store.lock(market, `${service}-b`));
    await inUnit(() => store.lock(other, service), other);
    order.push('others');
    release();
    await Promise.all([first, next]);
    expect(order).toEqual(['others', 'first', 'next']);
  });

  it('lets one of two changes of a version win, and writes nothing for the other', async () => {
    const [first, second] = [await addDraft(), draftOf()];
    expect(await change('saved', first)).toBe(true);
    expect(await change('removed', null, { version: 1 })).toBe(false);
    await inUnit(() => store.addDraft(market, second));
    const both = await Promise.all([
      change('replaced', second.id, { version: 2 }),
      change('removed', null, { version: 2 }),
    ]);
    expect([...both].sort()).toEqual([false, true]);
    expect(await inUnit(() => store.history(market, service, 10))).toHaveLength(2);
    // The winner's change whole, and nothing of the other one.
    const [replaced] = both;
    expect(await inUnit(() => store.find(market, service))).toMatchObject({
      ...{ version: 2, lastAction: replaced ? 'replaced' : 'removed', previousValueId: first },
      currentValueId: replaced ? second.id : null,
    });
    expect((await set(first))!.sealed).not.toBeNull();
    expect((await set(second.id))!.sealed === null).toBe(!replaced);
  });

  it('erases what is past its time, never what is in force', async () => {
    const first = await addDraft();
    await change('saved', first);
    const open = await addDraft({ seenVersion: 1 });
    const erase = (at: Temporal.Instant) => inUnit(() => store.eraseExpired(market, at));
    await erase(T0.add({ minutes: 14 }));
    expect((await set(open))!.sealed).not.toBeNull();
    expect(await erase(T0.add({ minutes: 15 }))).toBeGreaterThanOrEqual(1);
    expect((await set(open))!.sealed).toBeNull();
    expect((await set(first))!.sealed).not.toBeNull();
    // The set before a change goes at the end of its 24 hours.
    const next = await addDraft({ seenVersion: 1 });
    await change('replaced', next);
    await erase(T0.add({ hours: 23 }));
    expect((await set(first))!.sealed).not.toBeNull();
    await erase(T0.add({ hours: 24 }));
    expect((await set(first))!.sealed).toBeNull();
    expect((await set(next))!.sealed).not.toBeNull();
    const { rows } = await app.query<Record<string, unknown>>(
      `SELECT wrapped_key, wrapping_key_id, sealed_fields, erased_at IS NOT NULL AS erased
       FROM ${VALUES} WHERE id = $1`,
      [open],
    );
    expect(rows).toEqual([
      { wrapped_key: null, wrapping_key_id: null, sealed_fields: null, erased: true },
    ]);
  });

  it('keeps the last test of each set and of the value of the server, also when two are written at once', async () => {
    const mine = await addDraft();
    const check = (
      valueId: Id<'ServiceConnectionValue'> | null,
      outcome: 'working' | 'refused' | 'no-answer',
      where = market,
    ) =>
      inUnit(
        () =>
          store.saveCheck(where, ids.next<'ServiceConnectionCheck'>(), {
            ...{ service, valueId, outcome, checkedAt: T0, checkedBy: ADMIN },
          }),
        where,
      );
    const kept = async (where = market) =>
      (await inUnit(() => store.checks(where, [mine]), where))
        .filter((row) => row.service === service)
        .map(({ valueId, outcome }) => [valueId, outcome]);
    await Promise.all([check(mine, 'no-answer'), check(mine, 'no-answer')]);
    await check(mine, 'working');
    await check(null, 'no-answer');
    await check(null, 'refused');
    expect(await kept()).toEqual(
      expect.arrayContaining([
        [mine, 'working'],
        [null, 'refused'],
      ]),
    );
    expect(await kept()).toHaveLength(2);
    // Another Market sees none of it, and cannot keep a test of this Market's set.
    expect(await kept(other)).toEqual([]);
    await expect(check(mine, 'working', other)).rejects.toThrow();
    // Nor one of another service's set.
    const strange = await addDraft({ service: `${service}-b` });
    await expect(check(strange, 'working')).rejects.toThrow();
    // The application changes the outcome only, and deletes nothing.
    const where = `WHERE service = $1`;
    await refused(app, `UPDATE ${CHECKS} SET value_id = NULL ${where}`, [service], NO_PRIVILEGE);
    await refused(app, `UPDATE ${CHECKS} SET outcome = 'fine' ${where}`, [service], CHECK);
    await refused(app, `DELETE FROM ${CHECKS} ${where}`, [service], NO_PRIVILEGE);
  });

  it('keeps the first event of each secret, also when two servers write it at once', async () => {
    const mine = await addDraft();
    const event = (
      valueId: Id<'ServiceConnectionValue'>,
      minutes: number,
      field = 'webhook-secret',
      where = market,
    ) =>
      inUnit(
        () =>
          store.saveFirstEvent(where, ids.next<'ServiceConnectionEvent'>(), {
            ...{ service, field, valueId, firstEventAt: T0.add({ minutes }) },
          }),
        where,
      );
    const kept = async (where = market) =>
      (await inUnit(() => store.firstEvents(where, [mine]), where))
        .filter((row) => row.service === service)
        .map(({ valueId, field, firstEventAt }) => [valueId, field, firstEventAt.toString()]);
    await Promise.all([event(mine, 1), event(mine, 1)]);
    await event(mine, 5);
    await event(mine, 4, 'other-secret');
    const at = (minutes: number) => T0.add({ minutes }).toString();
    expect(await kept()).toEqual(
      expect.arrayContaining([
        [mine, 'webhook-secret', at(1)],
        [mine, 'other-secret', at(4)],
      ]),
    );
    expect(await kept()).toHaveLength(2);
    // Another Market sees none of it, and cannot keep an event of this Market's set.
    expect(await kept(other)).toEqual([]);
    await expect(event(mine, 1, 'webhook-secret', other)).rejects.toThrow();
    const where = `WHERE service = $1`;
    const rewrite = `UPDATE ${EVENTS} SET first_event_at = now() ${where}`;
    await refused(app, rewrite, [service], NO_PRIVILEGE);
    await refused(app, `DELETE FROM ${EVENTS} ${where}`, [service], NO_PRIVILEGE);
    // The owner cannot either.
    await refused(owner, rewrite, [service], RESTRICT);
    await refused(owner, `DELETE FROM ${EVENTS} ${where}`, [service], RESTRICT);
    await refused(owner, `TRUNCATE ${EVENTS}`, [], RESTRICT);
  });

  it('shows nothing of another Market', async () => {
    const mine = await addDraft();
    await change('saved', mine);
    expect(await set(mine, other)).toBeUndefined();
    const theirs = await inUnit(() => store.list(other), other);
    expect(theirs.map((row) => row.service)).not.toContain(service);
    expect(await inUnit(() => store.history(other, service, 10), other)).toEqual([]);
  });

  it('holds one row in the whole database for a service every Market shares', async () => {
    const insert = `INSERT INTO ${CONNECTIONS} (market_id, tenant_id, service, id, scope, version, last_action,
      current_value_id, previous_value_id, updated_at, updated_by_account_id)
      VALUES ($1, $2, $3, $4, 'site', 1, 'removed', NULL, NULL, now(), $5)`;
    const row = (where: MarketContext) => [
      ...[where.marketId, where.tenantId, service, ids.next(), ADMIN],
    ];
    await app.query(insert, row(market));
    await refused(app, insert, row(other), UNIQUE);
  });

  it('never changes an entered set, whoever asks, and erases it whole or not at all', async () => {
    const id = await addDraft();
    await change('saved', id);
    const update = (assignment: string) => `UPDATE ${VALUES} SET ${assignment} WHERE id = $1`;
    await refused(app, update(`hints = '{}'`), [id], NO_PRIVILEGE);
    await refused(owner, update(`hints = '{}'`), [id], RESTRICT);
    await refused(app, update(`sealed_fields = '{"guid":"other"}'`), [id], RESTRICT);
    await refused(app, update(`applied_at = now()`), [id], RESTRICT);
    const erase = 'wrapped_key = NULL, wrapping_key_id = NULL, sealed_fields = NULL';
    // In force: neither the application nor the owner can empty it.
    for (const client of [app, owner]) {
      await refused(client, update(`${erase}, erased_at = now()`), [id], RESTRICT);
    }
    await change('removed', null);
    await refused(app, update('wrapped_key = NULL, erased_at = now()'), [id], CHECK);
    await refused(app, update('erased_at = now()'), [id], CHECK);
    await app.query(update(`${erase}, erased_at = now()`), [id]);
    await refused(app, update('expires_at = NULL'), [id], RESTRICT);
  });

  it('moves one version at a time, and a leaked connection keeps nothing', async () => {
    const id = await addDraft();
    await change('saved', id);
    const update = (assignment: string) => `UPDATE ${CONNECTIONS} SET ${assignment}
      WHERE service = $1`;
    await refused(app, update('version = version + 2'), [service], RESTRICT);
    await refused(app, update('updated_at = now()'), [service], RESTRICT);
    await refused(app, update(`scope = 'site'`), [service], NO_PRIVILEGE);
    await refused(owner, update(`scope = 'site', version = version + 1`), [service], RESTRICT);
    await refused(app, update(`version = version + 1, last_action = 'removed'`), [service], CHECK);
    await refused(
      app,
      update(`version = version + 1, last_action = 'leaked', previous_value_id = current_value_id,
        current_value_id = NULL`),
      [service],
      CHECK,
    );
  });

  it("has nothing in force that was not confirmed, that ends, or that is another service's", async () => {
    const point = `UPDATE ${CONNECTIONS} SET version = version + 1, last_action = 'replaced',
      current_value_id = $2, previous_value_id = NULL WHERE service = $1`;
    await change('saved', await addDraft());
    const open = await addDraft({ seenVersion: 1 });
    await refused(app, point, [service, open], RESTRICT);
    await refused(owner, point, [service, open], RESTRICT);
    const strange = await addDraft({ service: `${service}-b` });
    await app.query(`UPDATE ${VALUES} SET applied_at = now(), expires_at = NULL WHERE id = $1`, [
      strange,
    ]);
    await refused(app, point, [service, strange], FOREIGN_KEY);
  });

  it('deletes nothing and rewrites no history, not even as the owner', async () => {
    await change('saved', await addDraft());
    for (const table of [VALUES, CONNECTIONS, HISTORY]) {
      await refused(app, `DELETE FROM ${table} WHERE service = $1`, [service], NO_PRIVILEGE);
      await refused(owner, `DELETE FROM ${table} WHERE service = $1`, [service], RESTRICT);
      await refused(owner, `TRUNCATE ${table} CASCADE`, [], RESTRICT);
    }
    const rewrite = `UPDATE ${HISTORY} SET action = 'restored' WHERE service = $1`;
    await refused(app, rewrite, [service], NO_PRIVILEGE);
    await refused(owner, rewrite, [service], RESTRICT);
  });
});
