import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeBrowser } from '../../../../test/support/fake-push-service';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  CUSTOMER_PUSH_DEVICES_PER_ACCOUNT,
  type CustomerPushDevice,
} from '../domain/customer-push';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type { CustomerPushDependencies } from './customer-push-flow';
import type { CustomerPushDeviceRepository } from './ports/customer-push-devices';
import { ConfirmCustomerPushDevice } from './use-cases/confirm-customer-push-device.use-case';
import { ListOwnCustomerPushDevices } from './use-cases/list-own-customer-push-devices.use-case';
import { StopOwnCustomerPush } from './use-cases/stop-own-customer-push.use-case';
import { TurnOffCustomerPushDevice } from './use-cases/turn-off-customer-push-device.use-case';
import { TurnOnCustomerPushDevice } from './use-cases/turn-on-customer-push-device.use-case';

// The customer's marketing notifications in memory on both Market fixtures: only the switch gives
// consent, opening the site never does, the last device takes the consent with it, and turning one
// off works while the Market has notifications off.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-25T10:00:00Z');
const KEY = 'B-public-key';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);

class MemoryDevices implements CustomerPushDeviceRepository {
  rows: { market: string; hash: string; device: CustomerPushDevice }[] = [];
  private of(market: MarketContext) {
    return this.rows.filter((row) => row.market === market.marketId);
  }
  private drop(gone: (row: (typeof this.rows)[0]) => boolean) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !gone(row));
    return before - this.rows.length;
  }
  ofAccount(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    const devices = this.of(market).map((row) => row.device);
    return Promise.resolve(
      devices
        .filter((one) => one.accountId === accountId)
        .filter((one) => Temporal.Instant.compare(one.renewedAt, since) >= 0)
        .reverse(),
    );
  }
  findByEndpoint(market: MarketContext, hash: Uint8Array) {
    const row = this.of(market).find((one) => one.hash === Buffer.from(hash).toString('hex'));
    return Promise.resolve(row?.device ?? null);
  }
  add(market: MarketContext, device: CustomerPushDevice, hash: Uint8Array) {
    this.rows.push({ market: market.marketId, hash: Buffer.from(hash).toString('hex'), device });
    return Promise.resolve();
  }
  renew(market: MarketContext, device: CustomerPushDevice) {
    this.rows = this.rows.map((row) =>
      row.market === market.marketId && row.device.id === device.id ? { ...row, device } : row,
    );
    return Promise.resolve();
  }
  remove(market: MarketContext, accountId: Id<'Account'>, deviceId: Id<'CustomerPushDevice'>) {
    const gone = this.drop(
      ({ market: on, device }) =>
        on === market.marketId && device.id === deviceId && device.accountId === accountId,
    );
    return Promise.resolve(gone > 0);
  }
  removeAll(market: MarketContext, accountId: Id<'Account'>) {
    const own = ({ market: on, device }: (typeof this.rows)[0]) =>
      on === market.marketId && device.accountId === accountId;
    return Promise.resolve(this.drop(own));
  }
  purge(market: MarketContext, before: Temporal.Instant) {
    const old = ({ market: on, device }: (typeof this.rows)[0]) =>
      on === market.marketId && Temporal.Instant.compare(device.renewedAt, before) < 0;
    return Promise.resolve(this.drop(old));
  }
}

describe.each(TEST_MARKETS)('customer notifications in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let devices: MemoryDevices;
  let clock: FixedClock;
  let units: FakeUnitOfWork;
  let deps: CustomerPushDependencies;
  let enabled: boolean;
  let publicKey: string | null;
  let agreed: Set<string>;
  let consentCalls: unknown[];
  /** Runs once, right before the next consent is recorded: what another tab does meanwhile. */
  let meanwhile: (() => Promise<unknown>) | null;
  let nextId: number;
  let logged: unknown[];

  const customer = (accountId = ALICE, session = 0x61): CallContext => {
    const actor = testAuthenticatedActor(market, {
      population: 'customer',
      accountId,
      sessionId: id<'Session'>(session),
      sellerId: null,
    });
    return testCallContext(market, actor, 'push-customer-0001');
  };
  const browserOf = (name: string) =>
    new FakeBrowser(`https://fcm.googleapis.com/fcm/send/${name}`);
  const bodyOf = (browser: FakeBrowser) => {
    const { endpoint, ...keys } = browser.subscription;
    return { endpoint, keys, device: 'chrome.android' };
  };
  const turnOn = (context: CallContext, browser: FakeBrowser, wording: unknown = 'phone-1') =>
    new TurnOnCustomerPushDevice(gate, deps).execute(context, { ...bodyOf(browser), wording });
  const confirm = (context: CallContext, browser: FakeBrowser) =>
    new ConfirmCustomerPushDevice(gate, deps).execute(context, bodyOf(browser));
  const turnOff = (context: CallContext, deviceId: string) =>
    new TurnOffCustomerPushDevice(gate, deps).execute(context, { deviceId });
  const stop = (context: CallContext) => new StopOwnCustomerPush(gate, deps).execute(context, {});
  const list = (context: CallContext) =>
    new ListOwnCustomerPushDevices(gate, deps).execute(context, {});
  const onDevice = async (context: CallContext, browser: FakeBrowser) => {
    const result = await turnOn(context, browser);
    if (!result.ok) throw new Error(result.error.code);
    return result.value.id;
  };

  beforeEach(() => {
    devices = new MemoryDevices();
    clock = new FixedClock(T0);
    units = new FakeUnitOfWork();
    enabled = true;
    publicKey = KEY;
    agreed = new Set();
    consentCalls = [];
    meanwhile = null;
    nextId = 0x1000;
    logged = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation((...[line]: unknown[]) => {
      logged.push(line);
    });
    const accountOf = (context: CallContext) =>
      (context.actor as { readonly accountId: string }).accountId;
    deps = {
      unitOfWork: units,
      customerDevices: devices,
      sealer: {
        hashOf: (endpoint) => new Uint8Array(Buffer.from(endpoint)),
        seal: (_market, accountId) => Promise.resolve(ok(`sealed-for-${accountId}`)),
        open: () => Promise.reject(new Error('never opened here')),
      },
      transport: {
        get publicKey() {
          return publicKey;
        },
      },
      legal: {
        ownPushConsent: (context) =>
          Promise.resolve(ok({ granted: agreed.has(accountOf(context)) })),
        setOwnPushConsent: async (context, consent) => {
          const before = meanwhile;
          meanwhile = null;
          await before?.();
          consentCalls.push(consent);
          if (consent.granted && consent.wording !== 'phone-1') {
            const fields = [{ path: 'wording', code: 'one-of' }];
            return err({ code: 'validation.failed', fields });
          }
          if (consent.granted) agreed.add(accountOf(context));
          else agreed.delete(accountOf(context));
          return ok({ granted: consent.granted });
        },
      },
      policy: { customerPushEnabled: () => enabled },
      ids: { next: <T extends string>() => id<T>(nextId++) },
      clock,
    };
  });
  afterEach(() => jest.restoreAllMocks());

  it('follows the switch of the Market configuration', () => {
    // Off for Australia until the owner switches it on.
    const policy = new ConfigNotificationsPolicy(markets);
    expect(policy.customerPushEnabled(market)).toBe(code !== 'AU');
  });

  it('turns a browser on with the consent, and answers without its address or keys', async () => {
    const browser = browserOf('one');
    const result = await turnOn(customer(), browser);
    const device = {
      id: id(0x1000),
      device: 'chrome.android',
      createdAt: T0.toString(),
      renewedAt: T0.toString(),
      current: true,
    };
    expect(result).toEqual({ ok: true, value: device });
    expect(consentCalls).toEqual([{ granted: true, wording: 'phone-1' }]);
    const own = await list(customer());
    expect(own).toEqual({
      ok: true,
      value: { publicKey: KEY, limit: 10, granted: true, devices: [device] },
    });
    const { endpoint, p256dh, auth } = browser.subscription;
    const seen = JSON.stringify([result, own, logged]);
    for (const secret of [endpoint, p256dh, auth, 'sealed-for']) expect(seen).not.toContain(secret);
    expect(units.units[0]!.options).toEqual({ isolation: 'serializable' });
  });

  it('keeps no device when the words were not the ones shown today', async () => {
    const refused = { ok: false, error: { code: 'validation.failed' } };
    expect(await turnOn(customer(), browserOf('one'), 'phone-0')).toMatchObject(refused);
    expect(devices.rows).toEqual([]);
    // A browser that was on already stays as it was.
    await onDevice(customer(), browserOf('two'));
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    expect(await turnOn(customer(), browserOf('two'), null)).toMatchObject(refused);
    expect(await turnOn(customer(BOB), browserOf('two'), 'phone-0')).toMatchObject(refused);
    expect(devices.rows.map((row) => row.device)).toMatchObject([
      { accountId: ALICE, renewedAt: T0 },
    ]);
  });

  it('is not overtaken: turned off or confirmed before the consent, nothing stays on', async () => {
    const conflict = { ok: false, error: { code: 'notifications.conflict' } };
    meanwhile = () => turnOff(customer(), devices.rows[0]!.device.id);
    expect(await turnOn(customer(), browserOf('one'))).toEqual(conflict);
    expect(agreed.has(ALICE)).toBe(false);
    meanwhile = () => confirm(customer(), browserOf('two'));
    expect(await turnOn(customer(), browserOf('two'))).toEqual(conflict);
    expect(agreed.has(ALICE)).toBe(false);
    expect(devices.rows).toEqual([]);
    // Another device that is on keeps the consent.
    await onDevice(customer(), browserOf('stays'));
    meanwhile = () => turnOff(customer(), devices.rows[1]!.device.id);
    expect(await turnOn(customer(), browserOf('three'))).toEqual(conflict);
    expect(agreed.has(ALICE)).toBe(true);
  });

  it('keeps one row per browser: renewed for its customer, replaced for the next', async () => {
    await onDevice(customer(), browserOf('one'));
    clock.advance(Temporal.Duration.from({ hours: 30 }));
    expect(await turnOn(customer(ALICE, 0x62), browserOf('one'))).toMatchObject({
      ok: true,
      value: { id: id(0x1000), renewedAt: clock.now().toString() },
    });
    await onDevice(customer(BOB), browserOf('one'));
    expect(devices.rows.map((row) => row.device.accountId)).toEqual([BOB]);
  });

  it('refuses one device more than the limit and records no consent for it', async () => {
    for (let n = 0; n < CUSTOMER_PUSH_DEVICES_PER_ACCOUNT; n += 1) {
      await onDevice(customer(), browserOf(`n${n}`));
    }
    consentCalls = [];
    expect(await turnOn(customer(), browserOf('more'))).toEqual({
      ok: false,
      error: { code: 'notifications.push-device-limit' },
    });
    expect(consentCalls).toEqual([]);
    await expect(turnOn(customer(BOB), browserOf('bob'))).resolves.toMatchObject({ ok: true });
  });

  describe('opening the site', () => {
    const notFound = { ok: false, error: { code: 'notifications.push-device-not-found' } };

    it('renews the own device and never touches the consent', async () => {
      await onDevice(customer(), browserOf('one'));
      consentCalls = [];
      clock.advance(Temporal.Duration.from({ hours: 24 * 80 }));
      expect(await confirm(customer(ALICE, 0x63), browserOf('one'))).toMatchObject({
        ok: true,
        value: { id: id(0x1000), renewedAt: clock.now().toString(), current: true },
      });
      expect(consentCalls).toEqual([]);
    });

    it('adds no device', async () => {
      agreed.add(ALICE);
      expect(await confirm(customer(), browserOf('new'))).toEqual(notFound);
      expect(devices.rows).toEqual([]);
    });

    it("deletes the device of the browser's earlier customer", async () => {
      await onDevice(customer(), browserOf('shared'));
      expect(await confirm(customer(BOB), browserOf('shared'))).toEqual(notFound);
      expect(devices.rows).toEqual([]);
    });

    it('does not bring back a device after the consent was withdrawn or 90 days', async () => {
      await onDevice(customer(), browserOf('one'));
      agreed.clear();
      expect(await confirm(customer(), browserOf('one'))).toEqual(notFound);
      expect(devices.rows).toEqual([]);
      await onDevice(customer(), browserOf('two'));
      clock.advance(Temporal.Duration.from({ hours: 24 * 90, seconds: 1 }));
      expect(await confirm(customer(), browserOf('two'))).toEqual(notFound);
    });
  });

  describe('turning a device off', () => {
    it('withdraws the consent with the last device only', async () => {
      const one = await onDevice(customer(), browserOf('one'));
      const two = await onDevice(customer(), browserOf('two'));
      expect(await turnOff(customer(), one)).toEqual({ ok: true, value: { code: 'turned-off' } });
      expect(agreed.has(ALICE)).toBe(true);
      await turnOff(customer(), two);
      expect(agreed.has(ALICE)).toBe(false);
    });

    it('withdraws it too when no device is left to turn off', async () => {
      agreed.add(ALICE);
      const unknown = { ok: false, error: { code: 'notifications.push-device-not-found' } };
      expect(await turnOff(customer(), id(0x9999))).toEqual(unknown);
      expect(agreed.has(ALICE)).toBe(false);
      expect(await turnOff(customer(), 'no-id')).toEqual(unknown);
    });

    it("leaves another customer's device and consent alone", async () => {
      const one = await onDevice(customer(), browserOf('one'));
      expect(await turnOff(customer(BOB), one)).toMatchObject({ ok: false });
      expect(devices.rows).toHaveLength(1);
      expect(agreed.has(ALICE)).toBe(true);
    });
  });

  it('stops everywhere, also when only the consent is left', async () => {
    await onDevice(customer(), browserOf('one'));
    await onDevice(customer(), browserOf('two'));
    await onDevice(customer(BOB), browserOf('bob'));
    enabled = false;
    expect(await stop(customer())).toEqual({ ok: true, value: { code: 'stopped' } });
    expect(devices.rows.map((row) => row.device.accountId)).toEqual([BOB]);
    expect([...agreed]).toEqual([BOB]);
    agreed.add(ALICE);
    expect(await stop(customer())).toMatchObject({ ok: true });
    expect(agreed.has(ALICE)).toBe(false);
  });

  it('is closed while the Market or the server has it off, except for turning off', async () => {
    const one = await onDevice(customer(), browserOf('one'));
    const closed = { ok: false, error: { code: 'notifications.push-unavailable' } };
    for (const close of [() => (enabled = false), () => ((enabled = true), (publicKey = null))]) {
      close();
      expect(await turnOn(customer(), browserOf('two'))).toEqual(closed);
      expect(await confirm(customer(), browserOf('one'))).toEqual(closed);
      expect(await list(customer())).toMatchObject({ value: { publicKey: null } });
      expect(devices.rows).toHaveLength(1);
    }
    expect(await turnOff(customer(), one)).toMatchObject({ ok: true });
  });

  it('refuses an address of no push service', async () => {
    const elsewhere = new FakeBrowser('https://push.example.com/x');
    const wrong = { path: 'endpoint', code: 'push-service-unknown' };
    for (const result of [
      await turnOn(customer(), elsewhere),
      await confirm(customer(), elsewhere),
    ]) {
      expect(result).toEqual({ ok: false, error: { code: 'validation.failed', fields: [wrong] } });
    }
  });

  it('serves the signed-in customer only, never an acting-as session', async () => {
    const seller = testAuthenticatedActor(market, {
      population: 'seller',
      accountId: ALICE,
      sessionId: id<'Session'>(0x61),
      sellerId: id<'Seller'>(0x5a),
    });
    const own = customer();
    const others = [
      testCallContext(market, 'anonymous'),
      testCallContext(market, 'system'),
      testCallContext(market, seller),
      {
        ...own,
        actor: { ...own.actor, actingAs: { adminAccountId: id(0xad) } },
      } as unknown as CallContext,
    ];
    for (const context of others) {
      expect((await list(context)).ok).toBe(false);
      expect((await turnOn(context, browserOf('x'))).ok).toBe(false);
      expect((await confirm(context, browserOf('x'))).ok).toBe(false);
      expect((await turnOff(context, id(1))).ok).toBe(false);
      expect((await stop(context)).ok).toBe(false);
    }
    expect(devices.rows).toEqual([]);
    expect(consentCalls).toEqual([]);
  });
});
