import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import type { ConnectionCheckOutcome } from '../../../platform/connections/connection-probe';
import { ConnectionCatalogue } from '../../../platform/connections/connection-service';
import type {
  ConnectionCheckRecord,
  ConnectionRecord,
  ConnectionStore,
  ConnectionValueRecord,
} from '../../../platform/connections/connection-store';
import type { ConnectionState } from '../../../platform/connections/connections';
import { ConnectionValues } from '../../../platform/connections/connection-values';
import { ABN_LOOKUP_CONNECTION } from '../../../platform/connections/services/abn-lookup';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  testAppConfig,
} from '../../../../test/support/test-config';
import type { SettingsDependencies } from './settings-dependencies';
import {
  applyConnectionDraft,
  draftConnection,
  runConnectionCommand,
  testConnection,
  viewConnections,
  type ConnectionsDependencies,
} from './connections';

// Testing a connection in the flows of Settings > Connections (Connections PR 2), on both Market
// fixtures: what is tested, what each outcome stops, and what the page shows of it. The service is a
// stand-in; the "keys" are invented.

const OLD = '0a1b2c3d-1111-2222-3333-0123456789ab';
const NEW = '9f8e7d6c-4444-5555-6666-ba9876543210';
const THIRD = '5a5b5c5d-7777-8888-9999-abcdefabcdef';
const T0 = Temporal.Instant.from('2026-12-27T00:00:00Z');
const SERVICE = ABN_LOOKUP_CONNECTION.code;

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

it('offers ABN Lookup only where the Market names its register', () => {
  const used = TEST_MARKET_IDS.map((one) => ABN_LOOKUP_CONNECTION.usedIn!(markets.get(one)));
  expect(used).toEqual(TEST_MARKET_IDS.map((one) => one === 'AU'));
});

/** One service in one Market, as the tables hold it. */
class MemoryConnections implements ConnectionStore {
  record: ConnectionRecord | null = null;
  rows: ConnectionValueRecord[] = [];
  kept: ConnectionCheckRecord[] = [];

  list = () => Promise.resolve(this.record === null ? [] : [this.record]);
  find = () => Promise.resolve(this.record);
  values = (_market: MarketContext, ids: readonly string[]) =>
    Promise.resolve(this.rows.filter((row) => ids.includes(row.id)));
  lock = () => Promise.resolve();
  addDraft = (_market: MarketContext, draft: ConnectionValueRecord) => {
    this.rows = [...this.rows.filter((row) => row.appliedAt !== null), draft];
    return Promise.resolve();
  };
  apply: ConnectionStore['apply'] = (_market, { record, previousExpiresAt }) => {
    this.record = record;
    this.rows = this.rows.map((row) => {
      if (row.id === record.currentValueId) {
        return { ...row, appliedAt: record.updatedAt, expiresAt: null };
      }
      return row.id === record.previousValueId
        ? { ...row, expiresAt: previousExpiresAt }
        : { ...row, sealed: null };
    });
    return Promise.resolve(true);
  };
  eraseExpired = () => Promise.resolve(0);
  history = () => Promise.resolve([]);
  checks = (_market: MarketContext, ids: readonly string[]) =>
    Promise.resolve(this.kept.filter(({ valueId }) => valueId === null || ids.includes(valueId)));
  saveCheck: ConnectionStore['saveCheck'] = (_market, _id, check) => {
    this.kept = [...this.kept.filter(({ valueId }) => valueId !== check.valueId), check];
    return Promise.resolve();
  };
  firstEvents = () => Promise.resolve([]);
  saveFirstEvent = () => Promise.resolve();
}

describe.each(['AU', 'ZZ'])('testing a connection in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ADMIN,
      sessionId: id<'Session'>(0x62),
      sellerId: null,
    }),
    'connection-test-abcd',
  );
  let clock: FixedClock;
  let store: MemoryConnections;
  let deps: ConnectionsDependencies;
  /** The GUIDs the service was asked about, and what it answers. */
  let asked: string[];
  let outcome: ConnectionCheckOutcome;
  let wait: number | null;
  let serverGuid: string | null;
  let on: boolean;
  /** What each audit row says about the test. */
  let audited: unknown[];

  beforeEach(() => {
    clock = new FixedClock(T0);
    store = new MemoryConnections();
    asked = [];
    outcome = 'working';
    wait = null;
    serverGuid = null;
    on = false;
    audited = [];
    let next = 0x1000;
    const stateOf = (): ConnectionState => {
      const row = store.rows.find(({ id: row }) => row === store.record?.currentValueId);
      const guid = store.record === null ? serverGuid : row?.sealed?.fields.guid;
      return guid == null
        ? {
            source: 'none',
            revision: '0',
            reason: store.record === null ? 'not-set' : 'removed',
          }
        : {
            source: store.record === null ? 'server' : 'panel',
            revision: guid,
            values: new ConnectionValues({ guid }),
            overlap: null,
          };
    };
    deps = {
      settings: {
        unitOfWork: new FakeUnitOfWork(),
        audit: {
          record: (_context, { after }) => {
            audited.push((after as { test?: unknown } | null)?.test);
            return Promise.resolve();
          },
        },
        clock,
        stepUp: {
          consume: () => Promise.resolve(ok({ sessionId: id<'Session'>(0x99), verifiedAt: T0 })),
        },
      },
      catalogue: new ConnectionCatalogue([{ ...ABN_LOOKUP_CONNECTION, usedIn: () => true }]),
      store,
      vault: {
        mode: 'file',
        refusal: () => null,
        seal: (_service, _market, _id, fields) =>
          Promise.resolve({ wrappedKey: 'w', wrappingKeyId: 'k', fields }),
        open: (_service, _market, _id, { fields }) => Promise.resolve(fields),
      },
      live: { stateOf, refresh: () => Promise.resolve() },
      hosted: { all: () => [market] },
      outbox: { append: () => Promise.resolve() },
      names: { namesOf: () => Promise.resolve(new Map()) },
      ids: { next: <T extends string>() => id<T>(next++) },
      tester: {
        test: (_service, _market, values) => {
          asked.push(values.guid!);
          return Promise.resolve(outcome);
        },
      },
      testLimit: { take: () => Promise.resolve(wait) },
      switches: new Map([[SERVICE, () => on]]),
      markets,
      config: testAppConfig(),
      startedAt: T0,
    };
  });

  const draft = (guid: string, more: object = {}) =>
    draftConnection(deps, context, {
      service: SERVICE,
      values: { guid },
      expectedVersion: store.record?.version ?? 0,
      ...more,
    });
  const save = async (guid: string) => {
    const drafted = await draft(guid);
    if (!drafted.ok) throw new Error(drafted.error.code);
    const applied = await applyConnectionDraft(deps, context, { draftId: drafted.value.id });
    if (!applied.ok) throw new Error(applied.error.code);
  };
  const shown = async () => {
    const view = await viewConnections(deps, context);
    if (!view.ok) throw new Error(view.error.code);
    return view.value.services[0]!;
  };
  const restore = (more: object = {}) =>
    runConnectionCommand(deps, context, 'restore', {
      service: SERVICE,
      expectedVersion: store.record!.version,
      ...more,
    });

  it('tests entered values once before they are stored, and shows it with the key in use', async () => {
    await save(OLD);
    expect(asked).toEqual([OLD]);
    expect(await shown()).toMatchObject({
      source: 'panel',
      check: { outcome: 'working', checkedAt: T0 },
      testable: true,
      fields: [{ code: 'guid', hint: OLD.slice(-4) }],
    });
    expect(JSON.stringify(await shown())).not.toContain(OLD);
  });

  it('stores nothing the service refuses, whatever the admin accepts', async () => {
    outcome = 'refused';
    for (const acceptUnchecked of [false, true]) {
      expect(await draft(OLD, { acceptUnchecked })).toEqual({
        ok: false,
        error: { code: 'settings.connection-refused' },
      });
    }
    expect(store.rows).toEqual([]);
    expect(store.kept).toEqual([]);
  });

  it('stores values the service did not answer about only when the admin accepts that', async () => {
    outcome = 'no-answer';
    expect(await draft(OLD)).toMatchObject({ error: { code: 'settings.connection-no-answer' } });
    expect(await draft(OLD, { acceptUnchecked: 'true' })).toMatchObject({ ok: false });
    expect(store.rows).toEqual([]);
    expect((await draft(OLD, { acceptUnchecked: true })).ok).toBe(true);
    expect(store.rows).toHaveLength(1);
  });

  it('stores nothing without an answer for a service that must say yes itself', async () => {
    await save(OLD);
    await save(NEW);
    const strict = { ...ABN_LOOKUP_CONNECTION, usedIn: () => true, mustAnswer: true as const };
    deps = { ...deps, catalogue: new ConnectionCatalogue([strict]) };
    expect((await shown()).mustAnswer).toBe(true);
    outcome = 'no-answer';
    // The test of the save no longer counts.
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const none = { error: { code: 'settings.connection-no-answer' } };
    expect(await draft(THIRD, { acceptUnchecked: true })).toMatchObject(none);
    const command = { service: SERVICE, expectedVersion: 2, acceptUnchecked: true };
    // Neither the first restore nor the repeat that finds the kept outcome.
    for (let n = 0; n < 2; n += 1) {
      expect(await runConnectionCommand(deps, context, 'restore', command)).toMatchObject(none);
    }
    expect(store.record?.version).toBe(2);
  });

  it('does not ask about a value that has a mistake or is the one in use', async () => {
    expect(await draft('not-a-guid')).toMatchObject({ error: { code: 'validation.failed' } });
    expect(asked).toEqual([]);
    await save(OLD);
    expect(await draft(OLD)).toMatchObject({ error: { code: 'validation.failed' } });
    expect(asked).toEqual([OLD]);
  });

  it('tests the values in use on request, and a refusal takes nothing away', async () => {
    await save(OLD);
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    outcome = 'refused';
    expect(await testConnection(deps, context, { service: SERVICE })).toEqual({
      ok: true,
      value: { outcome: 'refused' },
    });
    expect(await shown()).toMatchObject({
      source: 'panel',
      version: 1,
      check: { outcome: 'refused', checkedAt: T0.add({ hours: 1 }) },
    });
  });

  it('tests the value of the server, and never takes its outcome for one saved later', async () => {
    serverGuid = OLD;
    expect((await shown()).check).toBeNull();
    outcome = 'refused';
    await testConnection(deps, context, { service: SERVICE });
    expect(asked).toEqual([OLD]);
    expect(await shown()).toMatchObject({ source: 'server', check: { outcome: 'refused' } });
    outcome = 'working';
    await save(NEW);
    expect(await shown()).toMatchObject({ source: 'panel', check: { outcome: 'working' } });
  });

  it('has nothing to test without a value, and tests no more than the limit', async () => {
    expect((await shown()).testable).toBe(false);
    expect(await testConnection(deps, context, { service: SERVICE })).toMatchObject({
      error: { code: 'settings.connection-nothing-to-test' },
    });
    expect(await testConnection(deps, context, { service: 'nope' })).toMatchObject({
      error: { code: 'settings.connection-not-found' },
    });
    wait = 90;
    expect(await draft(OLD)).toEqual({
      ok: false,
      error: { code: 'settings.connection-tests-used-up', retryAfterSeconds: 90 },
    });
    expect(asked).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it('forgets the last test of the server value when the server starts again', async () => {
    serverGuid = OLD;
    expect((await testConnection(deps, context, { service: SERVICE })).ok).toBe(true);
    expect((await shown()).check).toMatchObject({ outcome: 'working' });
    // The environment may hold another value from here on.
    deps = { ...deps, startedAt: T0.add({ seconds: 1 }) };
    expect(await shown()).toMatchObject({ source: 'server', check: null });
  });

  it('writes in the audit trail whether the values in force passed a test', async () => {
    outcome = 'no-answer';
    const drafted = await draft(OLD, { acceptUnchecked: true });
    if (!drafted.ok) throw new Error(drafted.error.code);
    await applyConnectionDraft(deps, context, { draftId: drafted.value.id });
    outcome = 'working';
    await save(NEW);
    await restore({ acceptUnchecked: true });
    const command = { service: SERVICE, expectedVersion: 3 };
    await runConnectionCommand(deps, context, 'leaked', command);
    expect(audited).toEqual([
      ...['no-answer', 'no-answer', 'working', 'working'],
      ...['no-answer', 'not-tested'],
    ]);
  });

  it('counts the tests of a save apart from the button, so the button never blocks a new key', async () => {
    const taken: string[] = [];
    deps = {
      ...deps,
      testLimit: {
        take: (_market, _by, _service, purpose) => {
          taken.push(purpose);
          return Promise.resolve(purpose === 'button' ? 60 : null);
        },
      },
    };
    await save(OLD);
    expect(await testConnection(deps, context, { service: SERVICE })).toMatchObject({
      error: { code: 'settings.connection-tests-used-up' },
    });
    await save(NEW);
    expect(taken).toEqual(['save', 'button', 'save']);
  });

  describe('a restore', () => {
    beforeEach(async () => {
      await save(OLD);
      await save(NEW);
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      asked.length = 0;
    });

    it('tests the set it brings back, once for the two requests of the code', async () => {
      expect((await shown()).restorableHints).toEqual({ guid: OLD.slice(-4) });
      const { record, rows } = store;
      deps = {
        ...deps,
        settings: {
          ...deps.settings,
          stepUp: {
            consume: (_context: CallContext, actionKey: string) => {
              // The refusal rolls the unit back; the unit of the fake does not.
              Object.assign(store, { record, rows });
              return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
            },
          } as unknown as SettingsDependencies['stepUp'],
        },
      };
      expect(await restore()).toMatchObject({ error: { code: 'second-factor.required' } });
      expect(await restore()).toMatchObject({ error: { code: 'second-factor.required' } });
      expect(asked).toEqual([OLD]);
    });

    it('brings back nothing the service refuses, and an unanswered one only when accepted', async () => {
      outcome = 'refused';
      expect(await restore({ acceptUnchecked: true })).toMatchObject({
        error: { code: 'settings.connection-refused' },
      });
      outcome = 'no-answer';
      expect(await restore()).toMatchObject({
        error: { code: 'settings.connection-no-answer' },
      });
      expect(store.record!.version).toBe(2);
      expect((await restore({ acceptUnchecked: true })).ok).toBe(true);
      expect(asked).toEqual([OLD, OLD]);
      expect(await shown()).toMatchObject({ version: 3, check: { outcome: 'no-answer' } });
    });

    it('is not tested when a key is taken away', async () => {
      outcome = 'refused';
      const removed = await runConnectionCommand(deps, context, 'remove', {
        service: SERVICE,
        expectedVersion: 2,
      });
      expect(removed.ok).toBe(true);
      expect(asked).toEqual([]);
    });
  });

  it('shows whether the service is in use, which no key changes', async () => {
    expect((await shown()).inUse).toBe('off');
    await save(OLD);
    expect((await shown()).inUse).toBe('off');
    on = true;
    expect((await shown()).inUse).toBe('on');
    deps = { ...deps, switches: new Map([[SERVICE, () => Promise.resolve(false)]]) };
    expect((await shown()).inUse).toBe('off');
    deps = { ...deps, switches: new Map() };
    expect((await shown()).inUse).toBe('always');
  });

  it("shows the Market's address that has to be registered with the service", async () => {
    expect((await shown()).callback).toBeNull();
    const withAddress = (address: string | null) => ({
      ...deps,
      catalogue: new ConnectionCatalogue([
        {
          ...ABN_LOOKUP_CONNECTION,
          usedIn: () => true,
          callbackAddress: ({ timezone }) => address && `${address}/${timezone}`,
        },
      ]),
    });
    deps = withAddress('https://shop.example');
    expect((await shown()).callback).toEqual({
      address: `https://shop.example/${markets.get(market.marketId).timezone}`,
    });
    deps = withAddress(null);
    expect((await shown()).callback).toEqual({ address: null });
  });
});
