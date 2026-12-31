import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type {
  AuditActionDefinition,
  AuditEntry,
  CallContext,
  Id,
  PendingEvent,
  Result,
} from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryConnectionStore } from '../../../../test/support/memory-connection-store';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { AppConfig } from '../../../platform/config/app-config';
import {
  ConnectionCatalogue,
  type ConnectionService,
} from '../../../platform/connections/connection-service';
import { ConnectionVault } from '../../../platform/connections/connection-vault';
import { FileKeyWrapper } from '../../../platform/connections/file-key-wrapper';
import { LiveConnections } from '../../../platform/connections/live-connections';
import { CONNECTION_SERVICES } from '../../../platform/connections/services';
import { CONNECTION_ACTIONS } from '../../../platform/connections/connection-store';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { KeyWrapperUnavailableError } from '../../../platform/subject-keys/kms-key-wrapper';
import {
  CONNECTION_ACTION_CODES,
  CONNECTION_SERVICE_CODES as NOTICE_SERVICES,
} from '../../notifications/domain/in-app-notice';
import { SETTINGS_AUDIT_ACTIONS } from '../domain/audit';
import { CONNECTION_CHANGE_ACTIONS, CONNECTION_SERVICE_CODES } from '../domain/events';
import type { ConnectionsDependencies } from './connections';
import { ApplyConnectionDraft } from './use-cases/apply-connection-draft.use-case';
import { ConfirmConnectionAccount } from './use-cases/confirm-connection-account.use-case';
import { DraftConnection } from './use-cases/draft-connection.use-case';
import { EraseExpiredConnections } from './use-cases/erase-expired-connections.use-case';
import { MarkConnectionLeaked } from './use-cases/mark-connection-leaked.use-case';
import { RemoveConnection } from './use-cases/remove-connection.use-case';
import { RestoreConnection } from './use-cases/restore-connection.use-case';
import { ViewConnectionHistory } from './use-cases/view-connection-history.use-case';
import { ViewConnections } from './use-cases/view-connections.use-case';

// Settings > Connections (ADR-0080) on both Market fixtures: a draft and the code of exactly that draft,
// restore, remove and leaked, who may do it, and that no value reaches an answer, an audit row, an event
// or a log.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-27T01:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [SARA, TOM] = [id<'Account'>(1), id<'Account'>(2)];
const SESSION = id<'Session'>(0x61);
const GUID = (n: number) => `c0a1d0e0-5ec2-4e7a-9b1c-00000000000${n}`;

// `abn-lookup` stands for any service here: two fields, a high-risk form and an environment value.
const SERVICE: ConnectionService = {
  code: 'abn-lookup',
  scope: 'market',
  fields: [
    { code: 'guid', kind: 'secret', pattern: /^[0-9a-f-]{36}$/ },
    { code: 'word', kind: 'password', pattern: /^\S+$/ },
  ],
  highRisk: ({ word }) => word!.startsWith('live-'),
  serverValues: () => null,
};
const WORD = 'canary-password-1';
const wrappingKey = randomBytes(32);

/** Units over the memory store: a refusal leaves nothing behind, as in the database. */
class RollingBack extends FakeUnitOfWork {
  constructor(private readonly store: MemoryConnectionStore) {
    super();
  }
  override async run<T, E>(...args: Parameters<FakeUnitOfWork['run']>): Promise<Result<T, E>> {
    const back = this.store.savepoint();
    const result = (await super.run(...args)) as Result<T, E>;
    if (!result.ok) back();
    return result;
  }
}

it('has the same services and actions in the catalogue, the event and the notice', () => {
  const codes = CONNECTION_SERVICES.map(({ code }) => code);
  expect(CONNECTION_SERVICE_CODES).toEqual(codes);
  expect(NOTICE_SERVICES).toEqual(codes);
  expect(CONNECTION_CHANGE_ACTIONS).toEqual(CONNECTION_ACTIONS);
  expect(CONNECTION_ACTION_CODES).toEqual(CONNECTION_ACTIONS);
});

describe.each(TEST_MARKETS)('the Connections page in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const second = testMarketContext(
    TEST_MARKETS.find((one) => one !== code)!,
    'default',
  );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const by = (
    accountId: Id<'Account'>,
    population: 'admin' | 'seller' = 'admin',
    actingAs = false,
  ): CallContext => {
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: SESSION,
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      'connections-abcd',
    );
    const actor = { ...context.actor, actingAs: { adminAccountId: TOM } };
    return actingAs ? { ...context, actor } : context;
  };

  let clock: FixedClock;
  let store: MemoryConnectionStore;
  let entries: AuditEntry[];
  let events: PendingEvent[];
  let logged: string[];
  let codes: string[];
  let keysDown: boolean;
  let deps: ConnectionsDependencies;
  let live: LiveConnections;

  const build = (
    options: { service?: ConnectionService; mode?: 'none' | 'file' | 'kms'; both?: boolean } = {},
  ) => {
    const { service = SERVICE, mode = 'file', both = false } = options;
    const real = new FileKeyWrapper(wrappingKey);
    const down = () => Promise.reject(new KeyWrapperUnavailableError('unwrap', 'down'));
    const vault = new ConnectionVault(
      mode === 'none'
        ? null
        : {
            wrap: (binding, key) => (keysDown ? down() : real.wrap(binding, key)),
            unwrap: (binding, wrapped) => (keysDown ? down() : real.unwrap(binding, wrapped)),
          },
      mode,
    );
    const unitOfWork = new RollingBack(store);
    const catalogue = new ConnectionCatalogue([service]);
    const hosted = { all: () => (both ? [market, second] : [market]) };
    live = new LiveConnections({
      ...{ catalogue, store, vault, unitOfWork, hosted, config: {} as AppConfig },
      ...{ clock, ids: new SequenceIdGenerator(clock) },
    });
    deps = {
      settings: {
        unitOfWork,
        clock,
        audit: {
          record: (_context, entry) => {
            entries.push(entry);
            return Promise.resolve();
          },
        },
        stepUp: {
          consume: (_context, actionKey, subject) => {
            const at = codes.indexOf(`${actionKey} ${subject}`);
            if (at < 0) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
            codes.splice(at, 1);
            return Promise.resolve(ok({ sessionId: SESSION, verifiedAt: T0 }));
          },
        },
      },
      ...{ catalogue, store, vault, live, hosted },
      outbox: {
        append: (_context, added) => {
          events.push(...added);
          return Promise.resolve();
        },
      },
      names: { namesOf: () => Promise.resolve(new Map([[SARA, 'Sara']])) },
      ids: new SequenceIdGenerator(clock),
      // SERVICE has no probe, so nothing is tested here: connection-tests.spec covers the tests.
      tester: { test: () => Promise.reject(new Error('not tested here')) },
      testLimit: { take: () => Promise.reject(new Error('not tested here')) },
      switches: new Map(),
      markets,
      config: {} as AppConfig,
      startedAt: T0,
    };
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    store = new MemoryConnectionStore();
    entries = [];
    events = [];
    logged = [];
    codes = [];
    keysDown = false;
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...line: unknown[]) => void logged.push(inspect(line, { depth: 9 })));
    }
    build();
  });
  afterEach(() => jest.restoreAllMocks());

  const view = async () => {
    const read = await new ViewConnections(gate, deps).execute(by(SARA), {});
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const row = async () => (await view()).services[0]!;
  const draft = (values: unknown, expectedVersion: unknown = 0, context: CallContext = by(SARA)) =>
    new DraftConnection(gate, deps).execute(context, {
      ...{ service: 'abn-lookup', values, expectedVersion },
    });
  const drafted = async (values: unknown, version = 0) => {
    const made = await draft(values, version);
    if (!made.ok) throw new Error(made.error.code);
    return made.value;
  };
  const prove = (subject: string) => codes.push(`settings.connections.change ${subject}`);
  const apply = (draftId: string, context: CallContext = by(SARA)) =>
    new ApplyConnectionDraft(gate, deps).execute(context, { draftId });
  /** Enters values and confirms them. */
  const save = async (guid: number, version = 0) => {
    const made = await drafted({ guid: GUID(guid), word: WORD }, version);
    prove(made.subject);
    const saved = await apply(made.id);
    if (!saved.ok) throw new Error(saved.error.code);
    return saved.value;
  };
  const commands = {
    restore: RestoreConnection,
    remove: RemoveConnection,
    leaked: MarkConnectionLeaked,
    confirm: ConfirmConnectionAccount,
  } as const;
  const run = (
    command: keyof typeof commands,
    expectedVersion: unknown,
    context: CallContext = by(SARA),
  ) =>
    new commands[command](gate, deps).execute(context, {
      ...{ service: 'abn-lookup', expectedVersion },
    });
  /** Runs a command with the code the page asks for. */
  const confirmed = async (command: keyof typeof commands) => {
    const { version, subjects } = await row();
    prove(subjects[command]);
    return run(command, version);
  };
  const inUse = () => {
    const state = deps.live.stateOf(market.marketId, 'abn-lookup');
    return state.source === 'none' ? state.reason : state.values.get('guid');
  };
  const refused = (expected: string) => ({ ok: false, error: { code: expected } });

  it('puts nothing in force before the code of exactly that draft', async () => {
    const made = await drafted({ guid: GUID(1), word: WORD });
    expect(made.subject).toBe(`${made.id}:0`);
    expect(made.expiresAt.toString()).toBe('2026-12-27T01:15:00Z');
    expect(await row()).toMatchObject({ version: 0, source: 'none', reason: 'not-set' });

    prove(`${id(9)}:0`);
    prove('remove:abn-lookup:0');
    expect(await apply(made.id)).toMatchObject(refused('second-factor.required'));

    prove(made.subject);
    expect(await apply(made.id)).toEqual(ok({ service: 'abn-lookup', version: 1 }));
    expect(inUse()).toBe(GUID(1));
    expect(await row()).toMatchObject({
      ...{ version: 1, source: 'panel', reason: null, lastAction: 'saved', updatedBy: 'Sara' },
      fields: [
        { code: 'guid', kind: 'secret', hint: '0001' },
        { code: 'word', kind: 'password', hint: null },
      ],
      ...{ restorableUntil: null, blockedBy: null },
    });
    // Used once.
    prove(made.subject);
    expect(await apply(made.id)).toMatchObject(refused('settings.connection-draft-not-found'));
  });

  it('answers a public value whole and no other kind, and fills a blank field from its fallback', async () => {
    const [guidField, wordField] = SERVICE.fields;
    build({
      service: {
        ...SERVICE,
        fields: [
          guidField!,
          wordField!,
          { code: 'style', kind: 'public', pattern: /^[a-z]+$/, fallback: 'plain' },
        ],
      },
    });
    expect((await row()).fields.map(({ value, optional }) => [value, optional])).toEqual([
      [null, false],
      [null, false],
      [null, true],
    ]);
    await save(1);
    const values = async () => (await row()).fields.map(({ value }) => value);
    expect(await values()).toEqual([null, null, 'plain']);

    const own = await drafted({ style: 'mine' }, 1);
    prove(own.subject);
    expect(await apply(own.id)).toMatchObject({ ok: true });
    expect(await values()).toEqual([null, null, 'mine']);
    // Left blank later, it keeps the saved value, not the fallback.
    const other = await drafted({ guid: GUID(2) }, 2);
    prove(other.subject);
    expect(await apply(other.id)).toMatchObject({ ok: true });
    expect(await values()).toEqual([null, null, 'mine']);
  });

  it('takes a draft of the same admin only, in time, and only the newest one', async () => {
    const first = await drafted({ guid: GUID(1), word: WORD });
    prove(first.subject);
    expect(await apply(first.id, by(TOM))).toMatchObject(
      refused('settings.connection-draft-not-found'),
    );
    const newer = await drafted({ guid: GUID(2), word: WORD });
    expect(await apply(first.id)).toMatchObject(refused('settings.connection-draft-not-found'));
    clock.set(T0.add({ minutes: 15 }));
    prove(newer.subject);
    expect(await apply(newer.id)).toMatchObject(refused('settings.connection-draft-not-found'));
    for (const wrong of ['x', id(0x999), undefined]) {
      expect(await apply(wrong as string)).toMatchObject(
        refused('settings.connection-draft-not-found'),
      );
    }
  });

  it('takes no key while the server lacks what the service needs, and says so on the page', async () => {
    build({ service: { ...SERVICE, isServerReady: () => false } });
    const blockedBy = 'settings.connection-server-not-ready';
    expect(await row()).toMatchObject({ blockedBy });
    expect(await draft({ guid: GUID(1), word: WORD })).toMatchObject(refused(blockedBy));
  });

  it('refuses a draft and a command made against an older version', async () => {
    const made = await drafted({ guid: GUID(1), word: WORD });
    // Another admin's change comes in between and ends the draft.
    const theirs = await draft({ guid: GUID(2), word: WORD }, 0, by(TOM));
    if (!theirs.ok) throw new Error(theirs.error.code);
    prove(theirs.value.subject);
    expect((await apply(theirs.value.id, by(TOM))).ok).toBe(true);
    prove(made.subject);
    expect((await apply(made.id)).ok).toBe(false);
    expect(await draft({ guid: GUID(3), word: WORD }, 0)).toMatchObject(
      refused('settings.conflict'),
    );
    prove('remove:abn-lookup:0');
    expect(await run('remove', 0)).toMatchObject(refused('settings.conflict'));
    expect(inUse()).toBe(GUID(2));
  });

  it('keeps a saved value for a field left blank, and refuses a set that changes nothing', async () => {
    await save(1);
    const made = await drafted({ guid: GUID(2), word: '  ' }, 1);
    prove(made.subject);
    await apply(made.id);
    const state = deps.live.stateOf(market.marketId, 'abn-lookup');
    if (state.source === 'none') throw new Error(state.reason);
    expect(state.values.get('guid')).toBe(GUID(2));
    expect(state.values.get('word')).toBe(WORD);
    expect(await draft({ guid: GUID(2) }, 2)).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'values', code: 'unchanged' }] }),
    );
  });

  it('answers a bad entry with field codes only', async () => {
    const secret = 'canary-in-the-wrong-form';
    const cases: [unknown, string, string][] = [
      [{ guid: secret, word: WORD }, 'values.guid', 'format'],
      [{ guid: GUID(1) }, 'values.word', 'required'],
      [{ guid: GUID(1), word: WORD, extra: secret }, 'values', 'value'],
      [{ guid: [secret] }, 'values', 'value'],
      [secret, 'values', 'value'],
      [null, 'values', 'value'],
    ];
    for (const [values, path, issue] of cases) {
      const answer = await draft(values);
      expect(answer).toEqual(err({ code: 'validation.failed', fields: [{ path, code: issue }] }));
    }
    expect(await draft({ guid: GUID(1), word: WORD }, '0')).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'expectedVersion', code: 'type' }] }),
    );
    expect(store.sets.size).toBe(0);
  });

  it('restores the set before the change for 24 hours, and going back does not make it longer', async () => {
    await save(1);
    await save(2, 1);
    const until = T0.add({ hours: 24 }).toString();
    expect((await row()).restorableUntil?.toString()).toBe(until);
    clock.set(T0.add({ hours: 5 }));
    expect(await confirmed('restore')).toEqual(ok({ service: 'abn-lookup', version: 3 }));
    expect(inUse()).toBe(GUID(1));
    expect((await row()).restorableUntil?.toString()).toBe(until);
    clock.set(T0.add({ hours: 23 }));
    expect((await confirmed('restore')).ok).toBe(true);
    expect(inUse()).toBe(GUID(2));
    clock.set(T0.add({ hours: 24 }));
    expect((await row()).restorableUntil).toBeNull();
    expect(await confirmed('restore')).toMatchObject(
      refused('settings.connection-nothing-to-restore'),
    );
  });

  it('removes a key, keeps it for a restore, and then has nothing left to remove', async () => {
    await save(1);
    expect((await confirmed('remove')).ok).toBe(true);
    expect(inUse()).toBe('removed');
    expect(await row()).toMatchObject({ source: 'none', reason: 'removed', version: 2 });
    expect(await confirmed('remove')).toMatchObject(
      refused('settings.connection-nothing-to-remove'),
    );
    expect((await confirmed('restore')).ok).toBe(true);
    expect(inUse()).toBe(GUID(1));
  });

  it('erases every stored set of a leaked key at once', async () => {
    await save(1);
    await save(2, 1);
    expect((await confirmed('leaked')).ok).toBe(true);
    expect(inUse()).toBe('removed');
    expect([...store.sets.values()].map(({ sealed }) => sealed)).toEqual([null, null]);
    expect(await confirmed('restore')).toMatchObject(
      refused('settings.connection-nothing-to-restore'),
    );
    // Also the one that a removal left for a restore.
    await save(3, 3);
    await confirmed('remove');
    expect((await confirmed('leaked')).ok).toBe(true);
    expect([...store.sets.values()].every(({ sealed }) => sealed === null)).toBe(true);
    // The next key starts a new set.
    await save(4, 6);
    expect(inUse()).toBe(GUID(4));
  });

  it('erases a leaked set also when its restore time has passed but no clean-up ran yet', async () => {
    await save(1);
    await confirmed('remove');
    clock.set(T0.add({ hours: 25 }));
    expect((await row()).restorableUntil).toBeNull();
    expect((await confirmed('leaked')).ok).toBe(true);
    expect([...store.sets.values()].every(({ sealed }) => sealed === null)).toBe(true);
    expect(await confirmed('leaked')).toMatchObject(
      refused('settings.connection-nothing-to-remove'),
    );
  });

  it('answers a conflict when the set to put in force was erased in between, and changes nothing', async () => {
    await save(1);
    await save(2, 1);
    const apply = store.apply.bind(store);
    jest.spyOn(store, 'apply').mockImplementationOnce(async (where, change) => {
      const set = store.sets.get(change.record.currentValueId!)!;
      store.sets.set(set.id, { ...set, sealed: null });
      return apply(where, change);
    });
    expect(await confirmed('restore')).toMatchObject(refused('settings.conflict'));
    expect((await row()).version).toBe(2);
    expect(inUse()).toBe(GUID(2));
  });

  it('takes the lock of the service before it reads what it decides on', async () => {
    const order: string[] = [];
    const [lock, find] = [store.lock.bind(store), store.find.bind(store)];
    jest.spyOn(store, 'lock').mockImplementation((...args) => {
      order.push(`lock ${args[1]}`);
      return lock(...args);
    });
    jest.spyOn(store, 'find').mockImplementation((...args) => {
      order.push('find');
      return find(...args);
    });
    await save(1);
    // The first read is outside the unit that writes: only to open the set in force.
    expect(order).toEqual(['find', ...['lock abn-lookup', 'find', 'lock abn-lookup', 'find']]);
    order.length = 0;
    await confirmed('remove');
    expect(order).toEqual(['lock abn-lookup', 'find']);
  });

  it('takes away a value that only the environment has', async () => {
    build({ service: { ...SERVICE, serverValues: () => ({ guid: GUID(8), word: WORD }) } });
    expect(await row()).toMatchObject({ source: 'server', version: 0 });
    expect(inUse()).toBe(GUID(8));
    expect((await confirmed('leaked')).ok).toBe(true);
    expect(inUse()).toBe('removed');
  });

  it('keeps nothing without a wrapping key, but still takes a key away', async () => {
    await save(1);
    build({ mode: 'none' });
    expect((await view()).storage).toBe('none');
    expect(await row()).toMatchObject({
      ...{ blockedBy: 'settings.connections-no-key-store', source: 'none', reason: 'unreadable' },
    });
    const full = { guid: GUID(2), word: WORD };
    expect(await draft(full, 1)).toMatchObject(refused('settings.connections-no-key-store'));
    expect(await confirmed('restore')).toMatchObject(refused('settings.connections-no-key-store'));
    expect((await confirmed('leaked')).ok).toBe(true);
  });

  it('offers a service only where the Market uses it, but takes a stored key away anywhere', async () => {
    await save(1);
    build({ service: { ...SERVICE, usedIn: ({ code: used }) => used !== code } });
    expect(await draft({ guid: GUID(2), word: WORD }, 1)).toMatchObject(
      refused('settings.connection-not-found'),
    );
    prove('restore:abn-lookup:1');
    expect(await run('restore', 1)).toMatchObject(refused('settings.connection-not-found'));
    // Still on the page, because a key is stored.
    expect((await confirmed('leaked')).ok).toBe(true);
    store.records.clear();
    expect((await view()).services).toEqual([]);
  });

  it('refuses a high-risk value where the wrapping key is a file', async () => {
    const live = { guid: GUID(1), word: 'live-word' };
    expect(await draft(live)).toMatchObject(refused('settings.connection-high-risk'));
    build({ mode: 'kms' });
    expect((await draft(live)).ok).toBe(true);
  });

  it('saves and restores nothing while the server is not told which account is ours', async () => {
    await save(1);
    await save(2, 1);
    build({ service: { ...SERVICE, canSave: () => false } });
    await live.refresh();
    expect((await row()).blockedBy).toBe('settings.connection-account-not-set');
    const blocked = refused('settings.connection-account-not-set');
    expect(await draft({ guid: GUID(3) }, 2)).toMatchObject(blocked);
    expect(await confirmed('restore')).toMatchObject(blocked);
    // What it already uses goes on, and can be taken away.
    expect(inUse()).toBe(GUID(2));
    expect((await confirmed('remove')).ok).toBe(true);
  });

  it('saves and restores nothing where the keys are set on the server only, but takes one away', async () => {
    await save(1);
    await save(2, 1);
    build({ service: { ...SERVICE, serverOnly: () => true } });
    await live.refresh();
    expect((await row()).blockedBy).toBe('settings.connection-server-only');
    const blocked = refused('settings.connection-server-only');
    expect(await draft({ guid: GUID(3) }, 2)).toMatchObject(blocked);
    expect(await confirmed('restore')).toMatchObject(blocked);
    expect((await confirmed('remove')).ok).toBe(true);
  });

  it('does not take away a value that is set on the server only', async () => {
    const serverValues = () => ({ guid: GUID(8), word: WORD });
    build({ service: { ...SERVICE, serverValues, serverOnly: () => true } });
    await live.refresh();
    for (const command of ['remove', 'leaked'] as const) {
      expect(await confirmed(command)).toMatchObject(refused('settings.connection-server-only'));
    }
    expect(inUse()).toBe(GUID(8));
  });

  it('saves and restores no set for the whole site while more than one Market is hosted, but takes one away', async () => {
    const site: ConnectionService = { ...SERVICE, scope: 'site' };
    build({ service: site });
    await save(1);
    await save(2, 1);
    const waiting = await drafted({ guid: GUID(3) }, 2);
    prove(waiting.subject);
    // The stack hosts a second Market from now on.
    build({ service: site, both: true });
    expect((await row()).blockedBy).toBe('settings.connection-shared-by-markets');
    for (const answer of [
      await draft({ guid: GUID(4) }, 2),
      await apply(waiting.id),
      await confirmed('restore'),
    ]) {
      expect(answer).toMatchObject(refused('settings.connection-shared-by-markets'));
    }
    expect(inUse()).toBe(GUID(2));
    expect((await confirmed('leaked')).ok).toBe(true);
    expect(inUse()).toBe('removed');
  });

  it("leaves the server's value for the whole site in use while more than one Market is hosted", async () => {
    const values = { guid: GUID(8), word: WORD };
    const site: ConnectionService = { ...SERVICE, scope: 'site', serverValues: () => values };
    build({ service: site, both: true });
    for (const command of ['remove', 'leaked'] as const) {
      expect(await confirmed(command)).toMatchObject(
        refused('settings.connection-shared-by-markets'),
      );
    }
    expect(inUse()).toBe(GUID(8));
    // With one Market it can be taken away, as before.
    build({ service: site });
    expect((await confirmed('remove')).ok).toBe(true);
    expect(inUse()).toBe('removed');
  });

  it('changes nothing while the key service does not answer', async () => {
    await save(1);
    keysDown = true;
    expect(await draft({ guid: GUID(2) }, 1)).toMatchObject(
      refused('settings.connections-unavailable'),
    );
    expect(inUse()).toBe(GUID(1));
    // A key can be taken away even then.
    expect((await confirmed('leaked')).ok).toBe(true);
    expect(inUse()).toBe('removed');
  });

  it('is for admins, never in an acting-as session, and knows declared services only', async () => {
    const full = { guid: GUID(1), word: WORD };
    for (const context of [by(SARA, 'seller'), by(SARA, 'admin', true)]) {
      expect((await draft(full, 0, context)).ok).toBe(false);
      expect((await run('leaked', 0, context)).ok).toBe(false);
      expect((await apply(id(9), context)).ok).toBe(false);
    }
    expect((await new ViewConnections(gate, deps).execute(by(SARA, 'seller'), {})).ok).toBe(false);
    for (const service of ['stripe', '__proto__', 7, undefined]) {
      const answers = [
        await new DraftConnection(gate, deps).execute(by(SARA), {
          ...{ service, values: full, expectedVersion: 0 },
        }),
        await new RemoveConnection(gate, deps).execute(by(SARA), { service, expectedVersion: 0 }),
        await new ViewConnectionHistory(gate, deps).execute(by(SARA), { service }),
      ];
      for (const answer of answers) {
        expect(answer).toMatchObject(refused('settings.connection-not-found'));
      }
    }
  });

  it('erases drafts nobody confirmed and sets past their time, never the one in force', async () => {
    const erase = () =>
      new EraseExpiredConnections(gate, deps).execute(testCallContext(market, 'system'), {});
    await save(1);
    await save(2, 1);
    await drafted({ guid: GUID(3) }, 2);
    expect(await erase()).toEqual(ok({ erased: 0 }));
    clock.set(T0.add({ minutes: 15 }));
    expect(await erase()).toEqual(ok({ erased: 1 }));
    clock.set(T0.add({ hours: 24 }));
    expect(await erase()).toEqual(ok({ erased: 1 }));
    expect(await erase()).toEqual(ok({ erased: 0 }));
    const kept = [...store.sets.values()].filter(({ sealed }) => sealed !== null);
    expect(kept.map(({ hints }) => hints.guid)).toEqual(['0002']);
  });

  describe('a service whose account an admin confirms', () => {
    const OURS: ConnectionService = { ...SERVICE, accountConfirmation: true };
    beforeEach(() => build({ service: OURS }));

    it('uses a key only after the code of exactly that confirmation, and asks again for a new one', async () => {
      await save(1);
      expect(inUse()).toBe('unconfirmed');
      expect(await row()).toMatchObject({
        ...{ source: 'panel', reason: null, needsAccount: true, accountConfirmed: false },
      });
      // Neither no code nor the code of another action or version opens it.
      prove('restore:abn-lookup:1');
      prove('confirm:abn-lookup:0');
      expect(await run('confirm', 1)).toMatchObject(refused('second-factor.required'));
      expect(inUse()).toBe('unconfirmed');
      expect(await confirmed('confirm')).toEqual(ok({ service: 'abn-lookup', version: 2 }));
      expect(inUse()).toBe(GUID(1));
      expect(await row()).toMatchObject({ accountConfirmed: true, lastAction: 'confirmed' });
      expect(await confirmed('confirm')).toMatchObject(
        refused('settings.connection-nothing-to-confirm'),
      );

      // A new key closes the service at once.
      await save(2, 2);
      expect(inUse()).toBe('unconfirmed');
      expect(events.map(({ payload }) => (payload as { action: string }).action)).toEqual([
        ...['saved', 'confirmed', 'replaced'],
      ]);
    });

    it('opens a restored key that was confirmed before, and no other', async () => {
      await save(1);
      await confirmed('confirm');
      await save(2, 2);
      expect((await confirmed('restore')).ok).toBe(true);
      expect(inUse()).toBe(GUID(1));
      expect((await confirmed('restore')).ok).toBe(true);
      expect(inUse()).toBe('unconfirmed');
      // Confirming the second one leaves the first unconfirmed again, and its end where it was.
      const until = (await row()).restorableUntil!.toString();
      clock.set(T0.add({ hours: 1 }));
      await confirmed('confirm');
      expect((await row()).restorableUntil!.toString()).toBe(until);
      await confirmed('restore');
      expect(inUse()).toBe('unconfirmed');
    });

    it('has nothing to confirm without a key of the panel, and refuses what may not confirm', async () => {
      expect(await row()).toMatchObject({ needsAccount: true, accountConfirmed: null });
      expect(await confirmed('confirm')).toMatchObject(
        refused('settings.connection-nothing-to-confirm'),
      );
      await save(1);
      for (const context of [by(SARA, 'seller'), by(SARA, 'admin', true)]) {
        prove('confirm:abn-lookup:1');
        expect((await run('confirm', 1, context)).ok).toBe(false);
      }
      expect(await run('confirm', 0)).toMatchObject(refused('settings.conflict'));
      await confirmed('remove');
      expect(await confirmed('confirm')).toMatchObject(
        refused('settings.connection-nothing-to-confirm'),
      );
      // A service that does not ask for it.
      build();
      await save(3, 2);
      expect(await row()).toMatchObject({ needsAccount: false, accountConfirmed: null });
      expect(await confirmed('confirm')).toMatchObject(
        refused('settings.connection-nothing-to-confirm'),
      );
    });

    it('uses the server value as before, which nobody confirms here', async () => {
      build({ service: { ...OURS, serverValues: () => ({ guid: GUID(8), word: WORD }) } });
      expect(inUse()).toBe('starting');
      expect(await row()).toMatchObject({ source: 'server', accountConfirmed: null });
      expect(inUse()).toBe(GUID(8));
      expect(await confirmed('confirm')).toMatchObject(
        refused('settings.connection-nothing-to-confirm'),
      );
    });
  });

  it('hides a service that this server may not use, and only takes its stored key away', async () => {
    await save(1);
    const away: ConnectionService = { ...SERVICE, offered: () => false };
    build({ service: away });
    expect(await row()).toMatchObject({
      ...{ source: 'none', reason: 'not-offered', testable: false },
      blockedBy: 'settings.connection-not-offered',
    });
    expect(inUse()).toBe('not-offered');
    const no = refused('settings.connection-not-offered');
    expect(await draft({ guid: GUID(2), word: WORD }, 1)).toMatchObject(no);
    expect(await confirmed('restore')).toMatchObject(no);
    expect(await confirmed('confirm')).toMatchObject(no);
    expect((await confirmed('leaked')).ok).toBe(true);
    expect((await view()).services).toEqual([]);
  });

  it('takes the server value of a service that this server may not use away too', async () => {
    const serverValues = () => ({ guid: GUID(8), word: WORD });
    build({ service: { ...SERVICE, serverValues, offered: () => false } });
    expect(await row()).toMatchObject({ source: 'none', reason: 'not-offered', version: 0 });
    expect(inUse()).toBe('not-offered');
    expect((await confirmed('leaked')).ok).toBe(true);
    expect((await view()).services).toEqual([]);
  });

  it('writes who did what, tells the admins, and puts no value anywhere', async () => {
    await save(1);
    await save(2, 1);
    await confirmed('restore');
    await confirmed('remove');
    await confirmed('leaked');
    const history = await new ViewConnectionHistory(gate, deps).execute(by(SARA), {
      service: 'abn-lookup',
    });
    if (!history.ok) throw new Error(history.error.code);
    expect(
      history.value.map(({ version, action, hints, changedBy }) => [
        ...[version, action, hints?.guid ?? null, changedBy],
      ]),
    ).toEqual([
      [5, 'leaked', null, 'Sara'],
      [4, 'removed', null, 'Sara'],
      [3, 'restored', '0001', 'Sara'],
      [2, 'replaced', '0002', 'Sara'],
      [1, 'saved', '0001', 'Sara'],
    ]);
    expect(events.map(({ type, payload }) => [type, payload])).toEqual(
      ['saved', 'replaced', 'restored', 'removed', 'leaked'].map((action) => [
        'settings.connection-changed.v1',
        { service: 'abn-lookup', action },
      ]),
    );
    expect(
      entries.map(({ action }) => action).filter((one) => one.endsWith('.changed')),
    ).toHaveLength(5);
    // Every entry fits its declared shape.
    const definitions = new Map<string, AuditActionDefinition>(
      SETTINGS_AUDIT_ACTIONS.map((one) => [one.action, one as AuditActionDefinition]),
    );
    const keys = { isKnownPermissionKey: () => false };
    const encoded = entries.map((entry) => {
      const shape = definitions.get(entry.action)!;
      return [
        ...(entry.before === null ? [] : [encodeAuditFields(shape.before!, entry.before, keys)]),
        ...(entry.after === null ? [] : [encodeAuditFields(shape.after!, entry.after, keys)]),
      ];
    });

    const everything = inspect(
      [encoded, entries, events, logged, history.value, await view(), [...store.sets.values()]],
      { depth: 12, maxStringLength: null, maxArrayLength: null },
    );
    for (const secret of [GUID(1), GUID(2), WORD]) expect(everything).not.toContain(secret);
  });

  describe('of a service that signs its events', () => {
    const SIGNED: ConnectionService = {
      ...SERVICE,
      fields: [
        { code: 'key', kind: 'secret', pattern: /^\S+$/ },
        { code: 'hook', kind: 'secret', pattern: /^\S+$/, webhook: true },
      ],
      highRisk: () => false,
      serverValues: () => ({ key: 'server-key-0001', hook: 'server-hook-0001' }),
    };
    const [KEY, HOOK] = ['canary-key-000001', 'canary-hook-00001'];
    const put = async (values: unknown, version: number) => {
      const made = await drafted(values, version);
      prove(made.subject);
      expect(await apply(made.id)).toMatchObject({ ok: true });
    };
    const signed = (secret: string) =>
      live.signedWith(market.marketId, 'abn-lookup', 'hook', (one) => one === secret);
    const hook = async () => (await row()).fields[1]!;

    it('says how long the old secret counts, and when the first event came', async () => {
      build({ service: SIGNED });
      expect(await hook()).toMatchObject({ set: true, webhook: true, firstEventAt: null });
      await put({ key: KEY, hook: HOOK }, 0);
      // The server's secret counted until now, so its events go on for a day.
      expect((await hook()).overlapUntil).toEqual(T0.add({ hours: 24 }));
      expect(signed('server-hook-0001')).toBe(true);
      expect((await hook()).firstEventAt).toBeNull();
      expect(signed(HOOK)).toBe(true);
      expect((await hook()).firstEventAt).toEqual(T0);
      // Another key beside the same secret: nothing is waited for, and nothing else counts.
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      await put({ key: 'canary-key-000002' }, 1);
      expect(await hook()).toMatchObject({ firstEventAt: T0, overlapUntil: null });
      expect([signed(HOOK), signed('server-hook-0001')]).toEqual([true, false]);
      await put({ hook: 'canary-hook-00002' }, 2);
      expect(await hook()).toMatchObject({
        ...{ firstEventAt: null, overlapUntil: T0.add({ hours: 24, minutes: 1 }) },
      });
      expect([signed(HOOK), signed('server-hook-0001')]).toEqual([true, false]);
      const everything = inspect([await view(), entries, events, logged], { depth: 9 });
      expect(everything).not.toContain('canary');
      expect(everything).not.toContain('server-hook');
    });

    it('refuses a value that already counts for the other field', async () => {
      build({ service: SIGNED });
      const refusal = (code: string, field = 'hook') =>
        err({ code: 'validation.failed', fields: [{ path: `values.${field}`, code }] });
      expect(await draft({ key: KEY, hook: KEY })).toEqual(refusal('same-as-key'));
      expect(await draft({ key: 'server-hook-0001', hook: HOOK })).toEqual(
        refusal('counts-already', 'key'),
      );
      expect(await draft({ key: KEY, hook: 'server-key-0001' })).toEqual(refusal('counts-already'));
      await put({ key: KEY, hook: HOOK }, 0);
      expect(await draft({ key: HOOK, hook: 'canary-hook-00002' }, 1)).toEqual(
        refusal('counts-already', 'key'),
      );
    });

    it('counts nothing after a removal or a leak', async () => {
      for (const command of ['remove', 'leaked'] as const) {
        store = new MemoryConnectionStore();
        build({ service: SIGNED });
        await put({ key: KEY, hook: HOOK }, 0);
        await put({ hook: 'canary-hook-00002' }, 1);
        prove(`${command}:abn-lookup:2`);
        const Command = command === 'remove' ? RemoveConnection : MarkConnectionLeaked;
        expect(
          await new Command(gate, deps).execute(by(SARA), {
            ...{ service: 'abn-lookup', expectedVersion: 2 },
          }),
        ).toMatchObject({ ok: true });
        expect([signed(HOOK), signed('canary-hook-00002')]).toEqual([false, false]);
        expect((await hook()).overlapUntil).toBeNull();
        // Nor beside the next key: a set that was taken away never comes back this way.
        await put({ key: KEY, hook: 'canary-hook-00003' }, 3);
        expect([signed(HOOK), signed('canary-hook-00002')]).toEqual([false, false]);
        expect(signed('server-hook-0001')).toBe(false);
      }
    });
  });

  it('says at once that a server with a key file keeps no key of a high-risk service', async () => {
    build({ service: { ...SERVICE, highRisk: true } });
    expect((await row()).blockedBy).toBe('settings.connection-high-risk');
    expect(await draft({ guid: GUID(1), word: WORD })).toEqual(
      err({ code: 'settings.connection-high-risk' }),
    );
    build({ service: { ...SERVICE, highRisk: true }, mode: 'kms' });
    expect((await row()).blockedBy).toBeNull();
  });
});
