import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { MemoryConnectionStore } from '../../../test/support/memory-connection-store';
import { TEST_MARKETS } from '../../../test/support/test-config';
import type { AppConfig } from '../config/app-config';
import { KeyWrapperUnavailableError } from '../subject-keys/kms-key-wrapper';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import { ConnectionCatalogue, type ConnectionService } from './connection-service';
import type { ConnectionAction } from './connection-store';
import { ConnectionVault } from './connection-vault';
import { FileKeyWrapper } from './file-key-wrapper';
import { LiveConnections } from './live-connections';

// What an adapter gets for a service, on both Market fixtures (ADR-0080 decision 5): a stored row wins
// over the environment, also a removed one; an outage keeps what is held, never what was taken away.

const T0 = Temporal.Instant.from('2026-12-27T01:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(1);
const FIELDS = [{ code: 'key', kind: 'secret', pattern: /^\S+$/ }] as const;
const ONE: ConnectionService = {
  code: 'one',
  scope: 'market',
  fields: FIELDS,
  highRisk: () => false,
  serverValues: (_config, marketId) => ({ key: `server-${marketId}` }),
};
const SHARED: ConnectionService = { ...ONE, code: 'shared', scope: 'site' };
const OURS: ConnectionService = { ...ONE, code: 'ours', accountConfirmation: true };
const AWAY: ConnectionService = { ...ONE, code: 'away', offered: () => false };
const UNSET: ConnectionService = { ...ONE, code: 'unset', serverValues: () => null };

describe.each(TEST_MARKETS)('LiveConnections in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(
    TEST_MARKETS.find((one) => one !== code)!,
    'default',
  );
  let store: MemoryConnectionStore;
  let keysDown: boolean;
  let vault: ConnectionVault;
  let live: LiveConnections;
  let logged: string[];
  let sets: number;

  const make = () => {
    const unitOfWork = {
      run: async (_market: MarketContext, work: () => Promise<unknown>) => work(),
    } as unknown as UnitOfWork;
    return new LiveConnections({
      catalogue: new ConnectionCatalogue([ONE, SHARED, UNSET, OURS, AWAY]),
      store,
      vault,
      unitOfWork,
      hosted: { all: () => [market, other] },
      config: {} as AppConfig,
    });
  };
  /** One change as the use cases write it; `value` null takes the key away. */
  const write = async (
    service: ConnectionService,
    action: ConnectionAction,
    value: string | null,
    where = market,
  ) => {
    const before = await store.find(where, service.code);
    let currentValueId: Id<'ServiceConnectionValue'> | null = null;
    if (value !== null) {
      currentValueId = id(0x100 + (sets += 1));
      const sealed = await vault.seal(service, where.marketId, currentValueId, { key: value });
      await store.addDraft(where, {
        ...{ id: currentValueId, service: service.code, seenVersion: before?.version ?? 0 },
        ...{ sealed, hints: {}, createdAt: T0, createdBy: ADMIN, appliedAt: null },
        expiresAt: T0.add({ minutes: 15 }),
      });
    }
    const previousValueId = action === 'leaked' ? null : (before?.currentValueId ?? null);
    const record = {
      ...{ id: id<'ServiceConnection'>(2), service: service.code, scope: service.scope },
      ...{ version: (before?.version ?? 0) + 1, lastAction: action, currentValueId },
      ...{ previousValueId, updatedAt: T0, updatedBy: ADMIN },
      confirmedValueId: before?.confirmedValueId ?? null,
    };
    expect(await store.apply(where, { record, previousExpiresAt: T0 })).toBe(true);
  };
  /** Confirms the account of the set in force. */
  const confirm = async (service: ConnectionService) => {
    const before = (await store.find(market, service.code))!;
    const record = {
      ...before,
      ...{ version: before.version + 1, lastAction: 'confirmed' as const },
      confirmedValueId: before.currentValueId,
    };
    expect(await store.apply(market, { record, previousExpiresAt: T0 })).toBe(true);
  };
  const seen = (service = 'one', where = market) => {
    const state = live.stateOf(where.marketId, service);
    return state.source === 'none' ? state.reason : `${state.source}:${state.values.get('key')}`;
  };

  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...line: unknown[]) => void logged.push(JSON.stringify(line)));
    }
    store = new MemoryConnectionStore();
    keysDown = false;
    sets = 0;
    const real = new FileKeyWrapper(randomBytes(32));
    vault = new ConnectionVault(
      {
        wrap: (binding, key) => real.wrap(binding, key),
        unwrap: (binding, wrapped) =>
          keysDown
            ? Promise.reject(new KeyWrapperUnavailableError('unwrap', 'down'))
            : real.unwrap(binding, wrapped),
      },
      'kms',
    );
    live = make();
  });
  afterEach(() => jest.restoreAllMocks());

  it('is off until the first read, then uses the environment while no row exists', async () => {
    expect(seen()).toBe('starting');
    await live.refresh();
    expect(seen()).toBe(`server:server-${code}`);
    expect(seen('unset')).toBe('not-set');
    // One client per Market and environment value, never one Market's client for another.
    expect(live.stateOf(market.marketId, 'one').revision).toBe(`server:${market.marketId}`);
    expect(live.stateOf(other.marketId, 'one').revision).toBe(`server:${other.marketId}`);
    expect(() => live.stateOf(market.marketId, 'nobody')).toThrow('not a declared connection');
  });

  it('uses a set only after its account was confirmed, and a new set asks again', async () => {
    await live.refresh();
    expect(seen('ours')).toBe(`server:server-${code}`);
    await write(OURS, 'saved', 'panel-key-1');
    await live.refresh();
    expect(seen('ours')).toBe('unconfirmed');
    await confirm(OURS);
    await live.refresh();
    expect(seen('ours')).toBe('panel:panel-key-1');
    // Closed at once, also while the key service is down: the key before it is not used on.
    keysDown = true;
    await write(OURS, 'replaced', 'panel-key-2');
    await live.refresh();
    expect(seen('ours')).toBe('unconfirmed');
    keysDown = false;
    await live.refresh();
    expect(seen('ours')).toBe('unconfirmed');
    await write(OURS, 'removed', null);
    await live.refresh();
    expect(seen('ours')).toBe('removed');
  });

  it('uses no set of a service that this server may not use, stored or its own', async () => {
    await live.refresh();
    expect(seen('away')).toBe('not-offered');
    await write(AWAY, 'saved', 'panel-key-1');
    await live.refresh();
    expect(seen('away')).toBe('not-offered');
  });

  it('follows a change, for its own Market only, and logs no value', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-1');
    expect(seen('one', other)).toBe(`server:server-${other.marketId}`);
    const first = live.stateOf(market.marketId, 'one').revision;
    await write(ONE, 'replaced', 'panel-key-2');
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-2');
    // An adapter that keeps a client by revision makes a new one.
    expect(live.stateOf(market.marketId, 'one').revision).not.toBe(first);
    expect(logged.join()).toContain('connections.opened');
    expect(logged.join()).not.toContain('panel-key');
  });

  it('opens a set once, not at every round', async () => {
    const opened = jest.spyOn(vault, 'open');
    await write(ONE, 'saved', 'panel-key-1');
    await live.refresh();
    await live.refresh();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('never goes back to the environment after a removal or a leak', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    await write(ONE, 'removed', null);
    await live.refresh();
    expect(seen()).toBe('removed');
    // Also for a service that only the environment had.
    await write(ONE, 'leaked', null, other);
    await live.refresh();
    expect(seen('one', other)).toBe('removed');
    // A process that starts now, too.
    live = make();
    await live.refresh();
    expect(seen()).toBe('removed');
  });

  it('answers one shared set in every Market, whichever holds the row', async () => {
    await write(SHARED, 'saved', 'site-key', other);
    await live.refresh();
    expect(seen('shared')).toBe('panel:site-key');
    expect(seen('shared', other)).toBe('panel:site-key');
  });

  it('keeps what it holds while the database is down, and is off when it never read it', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    await live.refresh();
    store.down = true;
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-1');
    live = make();
    await live.refresh();
    expect(seen()).toBe('starting');
    expect(seen('shared')).toBe('starting');
  });

  it('tries a set again whose read failed, and keeps the one before meanwhile', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    await live.refresh();
    await write(ONE, 'replaced', 'panel-key-2');
    const read = jest.spyOn(store, 'values').mockRejectedValue(new Error('timeout'));
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-1');
    read.mockRestore();
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-2');
  });

  it('keeps a set that is in force again when it cannot be read just now', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    await live.refresh();
    const record = (await store.find(market, 'one'))!;
    // Replaced and restored between two rounds.
    store.records.set(`${code}|one`, { ...record, version: 3, lastAction: 'restored' });
    keysDown = true;
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-1');
  });

  it('switches a service off without waiting for the sets of the others', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    await write(SHARED, 'saved', 'site-key-1');
    await live.refresh();
    await write(ONE, 'leaked', null);
    await write(SHARED, 'replaced', 'site-key-2');
    let open = () => {};
    const waiting = new Promise<void>((resolve) => (open = resolve));
    const real = vault.open.bind(vault);
    const opened = jest.spyOn(vault, 'open').mockImplementation(async (...args) => {
      await waiting;
      return real(...args);
    });
    const round = live.refresh();
    while (opened.mock.calls.length === 0) await new Promise(setImmediate);
    expect(seen()).toBe('removed');
    expect(seen('shared')).toBe('panel:site-key-1');
    open();
    await round;
    expect(seen('shared')).toBe('panel:site-key-2');
  });

  it('is off, never on the environment, while the first set is being opened', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    const during: string[] = [];
    const real = vault.open.bind(vault);
    jest.spyOn(vault, 'open').mockImplementation((...args) => {
      during.push(seen());
      return real(...args);
    });
    await live.refresh();
    expect(during).toEqual(['starting']);
    expect(seen()).toBe('panel:panel-key-1');
  });

  it('gives everyone who asks during a round the one next round', async () => {
    const list = jest.spyOn(store, 'list');
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    // The running round has read its rows before the change below.
    list.mockImplementationOnce(() => waiting.then(() => []));
    const running = live.refresh();
    await write(ONE, 'saved', 'panel-key-1');
    const next = [live.refresh(), live.refresh(), live.refresh()];
    answer();
    await running;
    expect(seen()).toBe(`server:server-${code}`);
    await Promise.all(next);
    // Two rounds of two Markets.
    expect(list).toHaveBeenCalledTimes(4);
    expect(seen()).toBe('panel:panel-key-1');
  });

  it('never runs two rounds at once, also for a call just as one hands over to the next', async () => {
    let running = 0;
    let most = 0;
    const list = store.list.bind(store);
    jest.spyOn(store, 'list').mockImplementation(async (where) => {
      if (where.marketId !== market.marketId) return list(where);
      most = Math.max(most, (running += 1));
      try {
        return await list(where);
      } finally {
        running -= 1;
      }
    });
    const calls = [live.refresh(), live.refresh()];
    let over = false;
    void calls[1]!.then(() => (over = true));
    // One call at every step between the two rounds and after them.
    while (!over) {
      calls.push(live.refresh());
      await Promise.resolve();
      if (calls.length > 500) break;
    }
    await Promise.all(calls);
    expect(over).toBe(true);
    expect(most).toBe(1);
  });

  it('goes on with the next round when one fails in a way nobody expected', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    const list = jest.spyOn(store, 'list');
    jest.spyOn(Logger.prototype, 'warn').mockImplementationOnce(() => {
      throw new Error('log down');
    });
    list.mockRejectedValueOnce(new Error('timeout'));
    await live.refresh();
    expect(logged.join()).toContain('connections.round-failed');
    await live.refresh();
    expect(seen()).toBe('panel:panel-key-1');
  });

  it('puts one opened set in use while another still waits', async () => {
    await write(SHARED, 'saved', 'site-key-1');
    await write(ONE, 'saved', 'panel-key-1');
    let open = () => {};
    const waiting = new Promise<void>((resolve) => (open = resolve));
    const real = vault.open.bind(vault);
    jest.spyOn(vault, 'open').mockImplementation(async (service, ...rest) => {
      if (service.code === 'shared') await waiting;
      return real(service, ...rest);
    });
    const round = live.refresh();
    for (let turn = 0; turn < 50 && seen() === 'starting'; turn += 1) {
      await new Promise(setImmediate);
    }
    expect(seen()).toBe('panel:panel-key-1');
    expect(seen('shared')).toBe('starting');
    open();
    await round;
    expect(seen('shared')).toBe('panel:site-key-1');
  });

  describe('while the key service is down', () => {
    it('keeps the set before the change, and takes the new one when it answers again', async () => {
      await write(ONE, 'saved', 'panel-key-1');
      await live.refresh();
      await write(ONE, 'replaced', 'panel-key-2');
      keysDown = true;
      await live.refresh();
      await live.refresh();
      expect(seen()).toBe('panel:panel-key-1');
      keysDown = false;
      await live.refresh();
      expect(seen()).toBe('panel:panel-key-2');
    });

    it('does not keep a leaked set, or one that is no longer kept for a restore', async () => {
      await write(ONE, 'saved', 'panel-key-1');
      await live.refresh();
      keysDown = true;
      await write(ONE, 'leaked', null);
      await live.refresh();
      expect(seen()).toBe('removed');
      await write(ONE, 'saved', 'panel-key-2');
      await live.refresh();
      expect(seen()).toBe('unreadable');
      expect(seen()).not.toContain('server');
    });
  });

  it('is off, not on the environment, for a set another wrapping key sealed', async () => {
    await write(ONE, 'saved', 'panel-key-1');
    vault = new ConnectionVault(new FileKeyWrapper(randomBytes(32)), 'file');
    live = make();
    await live.refresh();
    expect(seen()).toBe('unreadable');
    vault = new ConnectionVault(null, 'none');
    live = make();
    await live.refresh();
    expect(seen()).toBe('unreadable');
  });

  it('reads at start and then by itself, until it is closed', async () => {
    jest.useFakeTimers();
    try {
      const refresh = jest.spyOn(live, 'refresh').mockResolvedValue();
      await live.onModuleInit();
      expect(refresh).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(15_000);
      expect(refresh).toHaveBeenCalledTimes(2);
      live.onModuleDestroy();
      jest.advanceTimersByTime(60_000);
      expect(refresh).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});
