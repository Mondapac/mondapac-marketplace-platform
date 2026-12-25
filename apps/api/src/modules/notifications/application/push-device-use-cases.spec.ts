import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeBrowser,
  FakePushService,
  vapidForTest,
} from '../../../../test/support/fake-push-service';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OrderAlertSession } from '../../identity';
import type { OrderNotice } from '../../ordering';
import { addPushCounts, type PushCounts, type PushCountSlot } from '../domain/push-delivery-health';
import { PUSH_DEVICES_PER_ACCOUNT, type PushDevice, type PushService } from '../domain/push-device';
import { WebPushTransport } from '../infrastructure/web-push-transport';
import type { StoredNotice } from './ports/in-app-notice.repository';
import type { OpenPushAlert, PushDeliveryRepository } from './ports/push-delivery.repository';
import type { PushDeviceRepository, PushSubscriptionSealer } from './ports/push-devices';
import type { PushDeviceDependencies } from './push-device-flow';
import { DropPushDevicesWithoutAccess } from './use-cases/drop-push-devices-without-access.use-case';
import { ListOwnPushDevices } from './use-cases/list-own-push-devices.use-case';
import { RaisePushDeliveryAlert } from './use-cases/raise-push-delivery-alert.use-case';
import { ViewPushDelivery } from './use-cases/view-push-delivery.use-case';
import { PurgeExpiredPushDevices } from './use-cases/purge-expired-push-devices.use-case';
import { SendOrderPush, type OrderPushAlert } from './use-cases/send-order-push.use-case';
import { TurnOffPushDevice } from './use-cases/turn-off-push-device.use-case';
import { TurnOnPushDevice } from './use-cases/turn-on-push-device.use-case';

// Phone notifications in memory on both Market fixtures, sent for real to a push service on this
// machine: who may turn a phone on, the limit, whose phones an order reaches, what the message
// holds, and when a device leaves.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER_A = id<'Seller'>(0x5a);
const SELLER_B = id<'Seller'>(0x5b);
const MEMBER_1 = id<'Account'>(0xa1);
const MEMBER_2 = id<'Account'>(0xa2);
const MEMBER_B = id<'Account'>(0xb1);
const ORDER = '01990000-0000-7000-8000-0000000000d1';

/** `notifications.push_devices` in memory, with the scope rules of the Prisma repository. */
class MemoryDevices implements PushDeviceRepository {
  rows: { market: string; hash: string; device: PushDevice }[] = [];
  private of(market: MarketContext) {
    return this.rows.filter((row) => row.market === market.marketId);
  }
  private drop(gone: (row: (typeof this.rows)[0]) => boolean) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !gone(row));
    return Promise.resolve(before - this.rows.length);
  }
  private readonly since = (at: Temporal.Instant) => (device: PushDevice) =>
    Temporal.Instant.compare(device.renewedAt, at) >= 0;
  ofAccount(market: MarketContext, accountId: Id<'Account'>, at: Temporal.Instant) {
    const devices = this.of(market).map((row) => row.device);
    return Promise.resolve(
      devices
        .filter((device) => device.accountId === accountId)
        .filter(this.since(at))
        .reverse(),
    );
  }
  ofSellers(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
    limit: number,
  ) {
    const devices = this.of(market).map((row) => row.device);
    return Promise.resolve(
      devices
        .filter((device) => sellerIds.includes(device.sellerId))
        .filter(this.since(at))
        .slice(0, limit),
    );
  }
  findByEndpoint(market: MarketContext, hash: Uint8Array) {
    const row = this.of(market).find((one) => one.hash === Buffer.from(hash).toString('hex'));
    return Promise.resolve(row?.device ?? null);
  }
  add(market: MarketContext, device: PushDevice, hash: Uint8Array) {
    this.rows.push({ market: market.marketId, hash: Buffer.from(hash).toString('hex'), device });
    return Promise.resolve();
  }
  private change(market: MarketContext, deviceId: string, change: Partial<PushDevice>) {
    this.rows = this.rows.map((row) =>
      row.market === market.marketId && row.device.id === deviceId
        ? { ...row, device: { ...row.device, ...change } }
        : row,
    );
  }
  renew(market: MarketContext, device: PushDevice) {
    this.change(market, device.id, device);
    return Promise.resolve();
  }
  remove(market: MarketContext, seen: readonly Pick<PushDevice, 'id' | 'renewedAt'>[]) {
    return this.drop(
      (row) =>
        row.market === market.marketId &&
        seen.some((one) => one.id === row.device.id && one.renewedAt.equals(row.device.renewedAt)),
    );
  }
  async removeOwn(market: MarketContext, accountId: Id<'Account'>, deviceId: Id<'PushDevice'>) {
    const gone = await this.drop(
      (row) =>
        row.market === market.marketId &&
        row.device.id === deviceId &&
        row.device.accountId === accountId,
    );
    return gone > 0;
  }
  markSent(
    market: MarketContext,
    ids: readonly Id<'PushDevice'>[],
    eventId: string,
    at: Temporal.Instant,
  ) {
    for (const one of ids) this.change(market, one, { lastEventId: eventId, lastSentAt: at });
    return Promise.resolve();
  }
  purge(market: MarketContext, before: Temporal.Instant) {
    return this.drop((row) => row.market === market.marketId && !this.since(before)(row.device));
  }
}

/** The delivery counts and alerts in memory, with the scope rules of the Prisma repository. */
class MemoryDelivery implements PushDeliveryRepository {
  counts: (PushCountSlot & { market: string })[] = [];
  alerts: (OpenPushAlert & { market: string })[] = [];
  closed: (OpenPushAlert & { market: string })[] = [];
  down = false;
  add(market: MarketContext, slot: Temporal.Instant, counts: ReadonlyMap<PushService, PushCounts>) {
    if (this.down) return Promise.reject(new Error('counts down'));
    for (const [service, added] of counts) {
      const at = this.counts.findIndex(
        (row) => row.market === market.marketId && row.service === service && row.slot.equals(slot),
      );
      if (at < 0) this.counts.push({ market: market.marketId, service, slot, ...added });
      else this.counts[at] = { ...this.counts[at]!, ...addPushCounts(this.counts[at]!, added) };
    }
    return Promise.resolve();
  }
  slots(market: MarketContext, since: Temporal.Instant) {
    return Promise.resolve(
      this.counts.filter(
        (row) => row.market === market.marketId && Temporal.Instant.compare(row.slot, since) >= 0,
      ),
    );
  }
  purge(market: MarketContext, before: Temporal.Instant) {
    const length = this.counts.length;
    this.counts = this.counts.filter(
      (row) => row.market !== market.marketId || Temporal.Instant.compare(row.slot, before) >= 0,
    );
    return Promise.resolve(length - this.counts.length);
  }
  openAlerts(market: MarketContext) {
    return Promise.resolve(this.alerts.filter((row) => row.market === market.marketId));
  }
  raise(...[market, , service, reason, raisedAt]: Parameters<PushDeliveryRepository['raise']>) {
    const { marketId } = market;
    if (this.alerts.some((row) => row.market === marketId && row.service === service)) {
      return Promise.resolve(false);
    }
    this.alerts.push({ market: marketId, service, reason, raisedAt, noticedAt: null });
    return Promise.resolve(true);
  }
  lastNotice(...[market, service, reason]: Parameters<PushDeliveryRepository['lastNotice']>) {
    const told = [...this.alerts, ...this.closed]
      .filter((row) => row.market === market.marketId)
      .filter((row) => row.service === service && row.reason === reason)
      .flatMap((row) => (row.noticedAt === null ? [] : [row.noticedAt]));
    return Promise.resolve(told.sort((a, b) => Temporal.Instant.compare(a, b)).at(-1) ?? null);
  }
  markNoticed(market: MarketContext, service: PushService, noticedAt: Temporal.Instant) {
    const at = this.alerts.findIndex(
      (row) => row.market === market.marketId && row.service === service && row.noticedAt === null,
    );
    if (at >= 0) this.alerts[at] = { ...this.alerts[at]!, noticedAt };
    return Promise.resolve(at >= 0);
  }
  clear(market: MarketContext, service: PushService) {
    const ends = (row: { market: string; service: PushService }) =>
      row.market === market.marketId && row.service === service;
    const ended = this.alerts.filter(ends);
    this.alerts = this.alerts.filter((row) => !ends(row));
    this.closed.push(...ended);
    return Promise.resolve(ended.length > 0);
  }
}

describe.each(TEST_MARKETS)('phone notifications in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const system = testCallContext(market, 'system', 'push-system-0001');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const service = new FakePushService();
  const vapid = vapidForTest();
  let devices: MemoryDevices;
  let delivery: MemoryDelivery;
  let notices: Pick<StoredNotice, 'kind' | 'params'>[];
  let unitOfWork: FakeUnitOfWork;
  let clock: FixedClock;
  let deps: PushDeviceDependencies;
  let nextId: number;
  /** Sessions identity no longer vouches for. */
  let ended: Set<string>;
  let identityDown: boolean;
  let asked: (readonly OrderAlertSession[])[];
  let waiting: Map<string, number>;
  let orderNotice: () => Promise<
    Awaited<ReturnType<PushDeviceDependencies['ordering']['orderNotice']>>
  >;
  let destroyed: Set<string>;
  /** The platform's switch, and the shops that turned theirs off. */
  let platformOn: boolean;
  let shopsOff: Set<string>;
  let switchesDown: boolean;
  let logged: unknown[];

  const member = (
    accountId: Id<'Account'>,
    sellerId = SELLER_A,
    session = 0x61,
    on = market,
  ): CallContext => {
    const actor = testAuthenticatedActor(on, {
      population: 'seller',
      accountId,
      sessionId: id<'Session'>(session),
      sellerId,
    });
    return testCallContext(on, actor, 'push-member-0001');
  };
  const browserOf = (name: string) =>
    new FakeBrowser(`https://fcm.googleapis.com/fcm/send/${name}`);
  const turnOn = (context: CallContext, browser: FakeBrowser, device = 'chrome.android') => {
    const { endpoint, ...keys } = browser.subscription;
    return new TurnOnPushDevice(gate, deps).execute(context, { endpoint, keys, device });
  };
  const list = async (context: CallContext) => {
    const result = await new ListOwnPushDevices(gate, deps).execute(context, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const send = (
    alert: OrderPushAlert = { kind: 'new-order', orderId: ORDER },
    event = 1,
    attempt = 1,
    occurredAt = T0,
  ) =>
    new SendOrderPush(gate, deps).execute(system, {
      delivery: { eventId: id<'event'>(0xe00 + event), subscriber: 'notifications.x', attempt },
      occurredAt,
      alert,
    });
  const order = (...sellers: { sellerId: Id<'Seller'>; acceptedAtPayment?: boolean }[]) =>
    ({
      orderId: ORDER,
      sellerOrders: sellers.map(({ sellerId, acceptedAtPayment = false }) => ({
        sellerId,
        acceptedAtPayment,
      })),
    }) as unknown as OrderNotice;
  const reached = () => service.received.map((push) => push.endpoint.split('/').at(-1)).sort();

  beforeAll(() => service.start());
  afterAll(() => service.stop());
  beforeEach(() => {
    service.received.length = 0;
    service.answer = () => 201;
    devices = new MemoryDevices();
    delivery = new MemoryDelivery();
    notices = [];
    unitOfWork = new FakeUnitOfWork();
    clock = new FixedClock(T0);
    nextId = 0x1000;
    ended = new Set();
    identityDown = false;
    asked = [];
    waiting = new Map([[SELLER_A, 2]]);
    orderNotice = () => Promise.resolve(ok(order({ sellerId: SELLER_A })));
    destroyed = new Set();
    platformOn = true;
    shopsOff = new Set();
    switchesDown = false;
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...[line]: unknown[]) => {
        logged.push(line);
      });
    }
    const sealer: PushSubscriptionSealer = {
      hashOf: (endpoint) => new Uint8Array(Buffer.from(endpoint)),
      seal: (on, accountId, subscription) =>
        Promise.resolve(
          destroyed.has(accountId)
            ? err({ code: 'subject-key.destroyed' })
            : ok(`${on.marketId}|${accountId}|${JSON.stringify(subscription)}`),
        ),
      open: (on, accountId, sealed) => {
        if (destroyed.has(accountId)) return Promise.resolve(null);
        const [sealedMarket, sealedFor, ...plain] = sealed.split('|');
        if (sealedMarket !== on.marketId || sealedFor !== accountId) throw new Error('not ours');
        return Promise.resolve(JSON.parse(plain.join('|')) as never);
      },
    };
    deps = {
      unitOfWork,
      devices,
      customerDevices: { purge: () => Promise.resolve(0) },
      delivery,
      notices: {
        add: (_market, added) => {
          notices.push(...added.map(({ kind, params }) => ({ kind, params })));
          return Promise.resolve();
        },
        trim: () => Promise.resolve(0),
      },
      sealer,
      transport: new WebPushTransport(vapid, service.fetch),
      identity: {
        orderAlertSessions: (_context, sessions) => {
          asked.push(sessions);
          return Promise.resolve(
            identityDown
              ? err({ code: 'access.unavailable' as const })
              : ok(new Set(sessions.map((s) => s.sessionId).filter((s) => !ended.has(s)))),
          );
        },
      },
      ordering: {
        orderNotice: () => orderNotice(),
        waitingOrderCounts: (_context, sellerIds) =>
          Promise.resolve(ok(new Map(sellerIds.map((one) => [one, waiting.get(one) ?? 0])))),
      },
      sellers: {
        phoneNotificationsOn: (_context, sellerIds) =>
          Promise.resolve(
            switchesDown
              ? err({ code: 'sellers.unavailable' as const })
              : ok(new Set(sellerIds.filter((one) => platformOn && !shopsOff.has(one)))),
          ),
      },
      ids: { next: <T extends string>() => id<T>(nextId++) },
      clock,
    };
  });
  afterEach(() => jest.restoreAllMocks());

  describe('turning a phone on', () => {
    it('declares the order permission, denied while the seller is not approved', () => {
      for (const type of [TurnOnPushDevice, ListOwnPushDevices]) {
        expect(type.access).toMatchObject({
          rule: { kind: 'permissions', allOf: ['ordering.seller-order.view'] },
          whenSellerNotApproved: 'deny',
        });
      }
    });

    it('keeps the device sealed and answers without its address or keys', async () => {
      const browser = browserOf('one');
      const result = await turnOn(member(MEMBER_1), browser);
      expect(result).toEqual({
        ok: true,
        value: {
          id: id(0x1000),
          device: 'chrome.android',
          createdAt: T0.toString(),
          renewedAt: T0.toString(),
          lastSentAt: null,
          current: true,
        },
      });
      await expect(list(member(MEMBER_1))).resolves.toEqual({
        publicKey: vapid.publicKey,
        limit: 10,
        devices: [(result as { value: unknown }).value],
      });
      const { endpoint, p256dh, auth } = browser.subscription;
      const seen = JSON.stringify([result, await list(member(MEMBER_1)), logged]);
      for (const secret of [endpoint, p256dh, auth, vapid.privateKey]) {
        expect(seen).not.toContain(secret);
      }
      // The count and the write are one serializable unit.
      expect(unitOfWork.units[0]!.options).toEqual({ isolation: 'serializable' });
    });

    it('renews the same browser and ties it to the new session', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      clock.advance(Temporal.Duration.from({ hours: 30 }));
      const again = await turnOn(member(MEMBER_1, SELLER_A, 0x62), browserOf('one'));
      expect(again).toMatchObject({ ok: true, value: { id: id(0x1000), current: true } });
      expect(devices.rows).toHaveLength(1);
      expect(devices.rows[0]!.device).toMatchObject({
        sessionId: id(0x62),
        createdAt: T0,
        renewedAt: clock.now(),
      });
      expect((await list(member(MEMBER_1))).devices[0]!.current).toBe(false);
    });

    it('gives a shared browser to the member who uses it now', async () => {
      await turnOn(member(MEMBER_1), browserOf('counter'));
      await turnOn(member(MEMBER_2, SELLER_A, 0x62), browserOf('counter'));
      expect(devices.rows.map((row) => row.device.accountId)).toEqual([MEMBER_2]);
      expect((await list(member(MEMBER_1))).devices).toEqual([]);
    });

    it('refuses one device too many, and lets a known one renew at the limit', async () => {
      for (let n = 0; n < PUSH_DEVICES_PER_ACCOUNT; n += 1) {
        expect((await turnOn(member(MEMBER_1), browserOf(`d${n}`))).ok).toBe(true);
      }
      await expect(turnOn(member(MEMBER_1), browserOf('one-more'))).resolves.toEqual({
        ok: false,
        error: { code: 'notifications.push-device-limit' },
      });
      expect((await turnOn(member(MEMBER_1), browserOf('d3'))).ok).toBe(true);
      // Another member has their own limit.
      expect((await turnOn(member(MEMBER_2), browserOf('theirs'))).ok).toBe(true);
    });

    it('refuses an address of no push service, naming the field only', async () => {
      const result = await turnOn(member(MEMBER_1), new FakeBrowser('https://10.0.0.5/admin'));
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'endpoint', code: 'push-service-unknown' }],
        },
      });
      expect(JSON.stringify([result, logged])).not.toContain('10.0.0.5');
      expect(devices.rows).toEqual([]);
    });

    it('refuses an acting-as session everywhere', async () => {
      const own = member(MEMBER_1);
      const support = {
        ...own,
        actor: { ...own.actor, actingAs: { adminAccountId: id(0xad) } },
      } as unknown as CallContext;
      const denied = { ok: false, error: { code: 'access.denied' } };
      await expect(turnOn(support, browserOf('one'))).resolves.toEqual(denied);
      await expect(new ListOwnPushDevices(gate, deps).execute(support, {})).resolves.toEqual(
        denied,
      );
      await expect(
        new TurnOffPushDevice(gate, deps).execute(support, { deviceId: id(0x1000) }),
      ).resolves.toEqual(denied);
      expect(devices.rows).toEqual([]);
    });

    it('says when phone notifications are off on the platform', async () => {
      deps = { ...deps, transport: new WebPushTransport(null, service.fetch) };
      expect((await list(member(MEMBER_1))).publicKey).toBeNull();
      await expect(turnOn(member(MEMBER_1), browserOf('one'))).resolves.toEqual({
        ok: false,
        error: { code: 'notifications.push-unavailable' },
      });
    });
  });

  describe('the switches of the platform and the shop', () => {
    const off = [
      ['the platform has it off', () => (platformOn = false)],
      ['the shop has it off', () => shopsOff.add(SELLER_A)],
      ['the switches cannot be read', () => (switchesDown = true)],
    ] as const;

    it.each(off)(
      'takes no phone while %s, and still lists the ones it has',
      async (_name, turn) => {
        await turnOn(member(MEMBER_1), browserOf('one'));
        turn();
        const own = await list(member(MEMBER_1));
        expect(own.publicKey).toBeNull();
        expect(own.devices).toHaveLength(1);
        await expect(turnOn(member(MEMBER_1), browserOf('two'))).resolves.toEqual(
          err({ code: 'notifications.push-unavailable' }),
        );
        expect(devices.rows).toHaveLength(1);
      },
    );

    it.each(off.slice(0, 2))('sends nothing while %s, and keeps the phone', async (_name, turn) => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      turn();
      await expect(send()).resolves.toEqual(ok({ result: 'off', sent: 0, removed: 0 }));
      expect(service.received).toEqual([]);
      platformOn = true;
      shopsOff.clear();
      await expect(send(undefined, 2)).resolves.toMatchObject({ value: { sent: 1 } });
    });

    it('leaves out only the shop of an order that turned it off', async () => {
      await turnOn(member(MEMBER_1), browserOf('off'));
      await turnOn(member(MEMBER_B, SELLER_B, 0x63), browserOf('on'));
      waiting.set(SELLER_B, 1);
      orderNotice = () =>
        Promise.resolve(ok(order({ sellerId: SELLER_A }, { sellerId: SELLER_B })));
      shopsOff.add(SELLER_A);
      await expect(send()).resolves.toMatchObject({ value: { result: 'done', sent: 1 } });
      expect(reached()).toEqual(['on']);
    });

    it('comes back to the event when the switches cannot be read', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      switchesDown = true;
      await expect(send()).rejects.toThrow(/switches could not be read/);
      expect(service.received).toEqual([]);
      expect(unitOfWork.handled.size).toBe(0);
    });
  });

  describe('turning a phone off', () => {
    const turnOff = (context: CallContext, deviceId: string) =>
      new TurnOffPushDevice(gate, deps).execute(context, { deviceId });

    it("deletes the member's own device from any of their sessions, once", async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      const elsewhere = member(MEMBER_1, SELLER_A, 0x77);
      await expect(turnOff(elsewhere, id(0x1000))).resolves.toEqual(ok({ code: 'turned-off' }));
      expect(devices.rows).toEqual([]);
      await expect(turnOff(elsewhere, id(0x1000))).resolves.toEqual(
        err({ code: 'notifications.push-device-not-found' }),
      );
    });

    it("answers the same for a colleague's device, another Market's and no id", async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      const missing = err({ code: 'notifications.push-device-not-found' });
      await expect(turnOff(member(MEMBER_2), id(0x1000))).resolves.toEqual(missing);
      await expect(turnOff(member(MEMBER_1, SELLER_A, 0x61, other), id(0x1000))).resolves.toEqual(
        missing,
      );
      await expect(turnOff(member(MEMBER_1), 'not-an-id')).resolves.toEqual(missing);
      expect(devices.rows).toHaveLength(1);
    });
  });

  describe('sending', () => {
    it('is for the system only', async () => {
      await expectSystemOnly(code, (context) =>
        new SendOrderPush(gate, deps).execute(context, {
          delivery: { eventId: id<'event'>(1), subscriber: 'notifications.x', attempt: 1 },
          occurredAt: T0,
          alert: { kind: 'new-order', orderId: ORDER },
        }),
      );
      await expectSystemOnly(code, (context) =>
        new DropPushDevicesWithoutAccess(gate, deps).execute(context, {
          scope: { by: 'account', accountId: MEMBER_1 },
        }),
      );
      await expectSystemOnly(code, (context) =>
        new PurgeExpiredPushDevices(gate, deps).execute(context, {}),
      );
    });

    it("reaches every phone of the order's sellers with a kind and a count only", async () => {
      const one = browserOf('one');
      const three = browserOf('three');
      await turnOn(member(MEMBER_1), one);
      await turnOn(member(MEMBER_2, SELLER_A, 0x62), browserOf('two'));
      await turnOn(member(MEMBER_B, SELLER_B, 0x63), three);
      await turnOn(member(id(0xc1), id(0x5c), 0x64), browserOf('another-seller'));
      waiting.set(SELLER_B, 1);
      orderNotice = () =>
        Promise.resolve(ok(order({ sellerId: SELLER_A }, { sellerId: SELLER_B })));

      await expect(send()).resolves.toEqual(ok({ result: 'done', sent: 3, removed: 0 }));
      expect(reached()).toEqual(['one', 'three', 'two']);
      const bodyFor = (browser: FakeBrowser) =>
        browser.decrypt(service.received.find((push) => push.endpoint === browser.endpoint)!.body);
      expect(bodyFor(one)).toEqual({ v: 1, kind: 'new-order', waiting: 2 });
      expect(bodyFor(three)).toEqual({ v: 1, kind: 'new-order', waiting: 1 });
      expect(devices.rows[0]!.device.lastSentAt).toEqual(T0);

      const text = JSON.stringify(logged);
      const { endpoint, p256dh, auth } = one.subscription;
      for (const secret of [endpoint, p256dh, auth, ORDER]) expect(text).not.toContain(secret);
    });

    it('asks identity at every send, and deletes the phone of a member who lost access', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      await turnOn(member(MEMBER_2, SELLER_A, 0x62), browserOf('left-the-team'));
      await send();
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContainEqual({
        accountId: MEMBER_2,
        sessionId: id(0x62),
        sellerId: SELLER_A,
      });
      service.received.length = 0;
      ended.add(id(0x62));
      await expect(send(undefined, 2)).resolves.toEqual(
        ok({ result: 'done', sent: 1, removed: 1 }),
      );
      expect(reached()).toEqual(['one']);
      expect(devices.rows.map((row) => row.device.accountId)).toEqual([MEMBER_1]);
    });

    it('sends and deletes nothing when identity cannot say', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      identityDown = true;
      await expect(send()).resolves.toEqual(err({ code: 'access.unavailable' }));
      expect(service.received).toEqual([]);
      expect(devices.rows).toHaveLength(1);
      expect(unitOfWork.handled.size).toBe(0);
    });

    it.each([404, 410])('deletes a phone the push service answers %i for', async (status) => {
      await turnOn(member(MEMBER_1), browserOf('gone'));
      await turnOn(member(MEMBER_1), browserOf('kept'));
      service.answer = (endpoint) => (endpoint.endsWith('gone') ? status : 201);
      await expect(send()).resolves.toEqual(ok({ result: 'done', sent: 1, removed: 1 }));
      expect(devices.rows).toHaveLength(1);
    });

    it('tries again only the phones that were not reached', async () => {
      await turnOn(member(MEMBER_1), browserOf('fine'));
      await turnOn(member(MEMBER_1), browserOf('busy'));
      await turnOn(member(MEMBER_1), browserOf('silent'));
      service.answer = (endpoint) =>
        endpoint.endsWith('busy') ? 503 : endpoint.endsWith('silent') ? 'drop' : 201;
      await expect(send()).resolves.toEqual(err({ code: 'notifications.push-incomplete' }));
      expect(unitOfWork.handled.size).toBe(0);

      service.received.length = 0;
      service.answer = () => 201;
      clock.advance(Temporal.Duration.from({ seconds: 30 }));
      await expect(send(undefined, 1, 2)).resolves.toEqual(
        ok({ result: 'done', sent: 2, removed: 0 }),
      );
      expect(reached()).toEqual(['busy', 'silent']);
    });

    it('keeps the phone and raises an error line when our own key is refused', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      service.answer = () => 403;
      await expect(send()).resolves.toEqual(ok({ result: 'done', sent: 0, removed: 0 }));
      expect(devices.rows).toHaveLength(1);
      expect(logged).toContainEqual(
        expect.objectContaining({ msg: 'notifications.push-refused', refused: 1 }),
      );
    });

    it('deletes a phone whose member was erased', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      destroyed.add(MEMBER_1);
      await expect(send()).resolves.toEqual(ok({ result: 'done', sent: 0, removed: 1 }));
      expect(service.received).toEqual([]);
    });

    it('stays silent once no order waits, but tells of one accepted at payment', async () => {
      const browser = browserOf('one');
      await turnOn(member(MEMBER_1), browser);
      waiting.clear();
      await expect(send()).resolves.toMatchObject({ value: { result: 'nothing-waiting' } });
      await expect(send({ kind: 'answer-soon', sellerId: SELLER_A }, 2)).resolves.toMatchObject({
        value: { result: 'nothing-waiting' },
      });
      expect(service.received).toEqual([]);

      orderNotice = () =>
        Promise.resolve(ok(order({ sellerId: SELLER_A, acceptedAtPayment: true })));
      await send(undefined, 3);
      expect(browser.decrypt(service.received[0]!.body)).toEqual({
        v: 1,
        kind: 'new-order',
        waiting: 0,
      });
    });

    it('reminds the seller whose deadline is near', async () => {
      const browser = browserOf('one');
      await turnOn(member(MEMBER_1), browser);
      await send({ kind: 'answer-soon', sellerId: SELLER_A });
      expect(browser.decrypt(service.received[0]!.body)).toEqual({
        v: 1,
        kind: 'answer-soon',
        waiting: 2,
      });
    });

    it('closes an event that is late, of a gone order or while push is off, without a request', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      const late = T0.subtract({ minutes: 16 });
      await expect(send(undefined, 1, 5, late)).resolves.toMatchObject({
        value: { result: 'late' },
      });
      orderNotice = () => Promise.resolve(err({ code: 'ordering.order-not-found' }));
      await expect(send(undefined, 2)).resolves.toMatchObject({
        value: { result: 'nothing-waiting' },
      });
      deps = { ...deps, transport: new WebPushTransport(null, service.fetch) };
      await expect(send(undefined, 3)).resolves.toMatchObject({ value: { result: 'off' } });
      expect(service.received).toEqual([]);
      expect(unitOfWork.handled.size).toBe(3);
    });

    it('throws an ordering fault back to the delivery', async () => {
      orderNotice = () => Promise.resolve(err({ code: 'validation.failed' }) as never);
      await expect(send()).rejects.toThrow(/could not be read/);
      expect(unitOfWork.handled.size).toBe(0);
    });

    it('sends to no device that was not confirmed for 30 days, and purges it', async () => {
      await turnOn(member(MEMBER_1), browserOf('old'));
      clock.advance(Temporal.Duration.from({ hours: 24 * 30, seconds: 1 }));
      await turnOn(member(MEMBER_2), browserOf('fresh'));
      await send(undefined, 1, 1, clock.now());
      expect(reached()).toEqual(['fresh']);
      await expect(new PurgeExpiredPushDevices(gate, deps).execute(system, {})).resolves.toEqual(
        ok({ devices: 1, customerDevices: 0, counts: 0 }),
      );
      expect(devices.rows.map((row) => row.device.accountId)).toEqual([MEMBER_2]);
    });

    it("never reaches a phone of another Market's member", async () => {
      await turnOn(member(MEMBER_1, SELLER_A, 0x61, other), browserOf('elsewhere'));
      await expect(send()).resolves.toMatchObject({ value: { result: 'no-device' } });
      expect(service.received).toEqual([]);
    });
  });

  describe('a change of access', () => {
    const drop = (
      scope: { by: 'account'; accountId: Id<'Account'> } | { by: 'seller'; sellerId: Id<'Seller'> },
    ) => new DropPushDevicesWithoutAccess(gate, deps).execute(system, { scope });

    it('deletes only the devices identity no longer vouches for', async () => {
      await turnOn(member(MEMBER_1, SELLER_A, 0x61), browserOf('signed-out'));
      await turnOn(member(MEMBER_1, SELLER_A, 0x62), browserOf('still-on'));
      ended.add(id(0x61));
      await expect(drop({ by: 'account', accountId: MEMBER_1 })).resolves.toEqual(
        ok({ removed: 1 }),
      );
      expect(devices.rows.map((row) => row.device.sessionId)).toEqual([id(0x62)]);
      // The same event again finds nothing more.
      await expect(drop({ by: 'account', accountId: MEMBER_1 })).resolves.toEqual(
        ok({ removed: 0 }),
      );
    });

    it('looks at every member of a seller', async () => {
      await turnOn(member(MEMBER_1, SELLER_A, 0x61), browserOf('one'));
      await turnOn(member(MEMBER_2, SELLER_A, 0x62), browserOf('two'));
      await turnOn(member(MEMBER_B, SELLER_B, 0x63), browserOf('other-shop'));
      for (const session of [0x61, 0x62, 0x63]) ended.add(id(session));
      await expect(drop({ by: 'seller', sellerId: SELLER_A })).resolves.toEqual(ok({ removed: 2 }));
      expect(devices.rows.map((row) => row.device.sellerId)).toEqual([SELLER_B]);
    });

    it('spares a device that was renewed since it was read', async () => {
      await turnOn(member(MEMBER_1, SELLER_A, 0x61), browserOf('one'));
      ended.add(id(0x61));
      const ask = deps.identity.orderAlertSessions;
      deps = {
        ...deps,
        identity: {
          orderAlertSessions: async (context, sessions) => {
            const answer = await ask(context, sessions);
            // The member signs in again and the panel confirms the phone meanwhile.
            clock.advance(Temporal.Duration.from({ seconds: 1 }));
            await turnOn(member(MEMBER_1, SELLER_A, 0x62), browserOf('one'));
            return answer;
          },
        },
      };
      await expect(drop({ by: 'account', accountId: MEMBER_1 })).resolves.toEqual(
        ok({ removed: 0 }),
      );
      expect(devices.rows).toHaveLength(1);
    });

    it('deletes nothing when identity cannot say', async () => {
      await turnOn(member(MEMBER_1), browserOf('one'));
      identityDown = true;
      await expect(drop({ by: 'account', accountId: MEMBER_1 })).resolves.toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(devices.rows).toHaveLength(1);
    });
  });

  describe('the alert when phones are not reached', () => {
    const FAILING = 'admin.push-delivery-failing';
    const minutes = (n: number) => clock.advance(Temporal.Duration.from({ minutes: n }));
    const check = async (context = system) => {
      const result = await new RaisePushDeliveryAlert(gate, deps).execute(context, {});
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const quiet = { raised: [], cleared: [] };
    const raised = { raised: ['google'], cleared: [] };
    let event: number;
    const order1 = () => send(undefined, event++, 1, clock.now());

    beforeEach(async () => {
      event = 1;
      await turnOn(member(MEMBER_1), browserOf('one'));
    });

    it('is for the system only', async () => {
      await expectSystemOnly(code, (context) =>
        new RaisePushDeliveryAlert(gate, deps).execute(context, {}),
      );
    });

    it('counts what became of the requests, by push service and quarter of an hour', async () => {
      await turnOn(
        member(MEMBER_2),
        new FakeBrowser('https://updates.push.services.mozilla.com/wpush/v2/two'),
      );
      service.answer = (endpoint) => (endpoint.includes('mozilla') ? 503 : 201);
      await order1();
      minutes(14);
      await order1();
      minutes(1);
      await order1();
      const at = (slot: string, name: string, counts: Partial<PushCounts>) => ({
        market: code,
        slot: Temporal.Instant.from(slot),
        service: name,
        ...{ sent: 0, gone: 0, refused: 0, failed: 0, ...counts },
      });
      expect(delivery.counts).toHaveLength(4);
      expect(delivery.counts).toEqual(
        expect.arrayContaining([
          at('2026-12-23T10:00:00Z', 'google', { sent: 2 }),
          at('2026-12-23T10:00:00Z', 'mozilla', { failed: 2 }),
          at('2026-12-23T10:15:00Z', 'google', { sent: 1 }),
          at('2026-12-23T10:15:00Z', 'mozilla', { failed: 1 }),
        ]),
      );
    });

    it('never sends twice because a count could not be written', async () => {
      delivery.down = true;
      await expect(order1()).resolves.toEqual(ok({ result: 'done', sent: 1, removed: 0 }));
      expect(devices.rows[0]!.device.lastEventId).not.toBeNull();
      expect(logged).toContainEqual(
        expect.objectContaining({ msg: 'notifications.push-not-counted' }),
      );
    });

    it('alerts once when our key is refused, until the service takes one again', async () => {
      service.answer = () => 403;
      await order1();
      await expect(check()).resolves.toEqual(raised);
      expect(notices).toEqual([
        { kind: FAILING, params: { service: 'google', reason: 'refused' } },
      ]);
      await order1();
      await expect(check()).resolves.toEqual(quiet);
      // No order for hours says nothing about the key: the alert stays.
      minutes(180);
      await expect(check()).resolves.toEqual(quiet);
      expect(delivery.alerts).toHaveLength(1);
      service.answer = () => 201;
      await order1();
      await expect(check()).resolves.toEqual({ raised: [], cleared: ['google'] });
      minutes(240);
      service.answer = () => 401;
      await order1();
      await expect(check()).resolves.toEqual(raised);
      expect(notices).toHaveLength(2);
    });

    describe('a service that comes and goes', () => {
      const fail = async (status = 403, orders = 1) => {
        service.answer = () => status;
        for (let n = 0; n < orders; n += 1) await order1();
      };
      const recover = async () => {
        await fail(201);
        await expect(check()).resolves.toEqual({ raised: [], cleared: ['google'] });
      };

      // Told at 0:00, well again at 1:00.
      beforeEach(async () => {
        await fail();
        await expect(check()).resolves.toEqual(raised);
        minutes(60);
        await recover();
      });

      it('is told once in six hours, and shows on the page meanwhile', async () => {
        for (let hour = 2; hour < 5; hour += 1) {
          minutes(30);
          await fail();
          await expect(check()).resolves.toEqual(quiet);
          expect(delivery.alerts).toHaveLength(1);
          minutes(30);
          await recover();
        }
        expect(notices).toHaveLength(1);
      });

      it('is told again after six hours when it stays broken, and only once', async () => {
        // Broken from 5:00 on, for days.
        minutes(240);
        await fail();
        await expect(check()).resolves.toEqual(quiet);
        minutes(59);
        await fail();
        await expect(check()).resolves.toEqual(quiet);
        minutes(1);
        await expect(check()).resolves.toEqual(raised);
        for (let hour = 0; hour < 48; hour += 1) {
          minutes(60);
          await fail();
          await expect(check()).resolves.toEqual(quiet);
        }
        expect(notices).toHaveLength(2);
      });

      it('is told also when no order comes after the one that failed', async () => {
        minutes(240);
        await fail();
        await expect(check()).resolves.toEqual(quiet);
        minutes(120);
        await expect(check()).resolves.toEqual(raised);
      });

      it('is told at once for another reason', async () => {
        minutes(60);
        await fail(503, 4);
        await expect(check()).resolves.toEqual(raised);
        expect(notices).toHaveLength(2);
      });
    });

    it('waits for several unanswered requests, and one phone with one order is enough', async () => {
      service.answer = () => 503;
      for (const attempt of [1, 2, 3]) await send(undefined, 1, attempt);
      await expect(check()).resolves.toEqual(quiet);
      minutes(4);
      await send(undefined, 1, 4);
      await expect(check()).resolves.toEqual(raised);
      expect(notices).toEqual([
        { kind: FAILING, params: { service: 'google', reason: 'no-answer' } },
      ]);
    });

    it('stays quiet about a few failures among many that arrive, and about phones that are gone', async () => {
      for (const name of ['two', 'three', 'four']) await turnOn(member(MEMBER_2), browserOf(name));
      service.answer = (endpoint) => (endpoint.endsWith('/one') ? 403 : 201);
      await order1();
      await expect(check()).resolves.toEqual(quiet);
      service.answer = () => 410;
      minutes(60);
      await order1();
      await expect(check()).resolves.toEqual(quiet);
      expect(notices).toEqual([]);
    });

    it('closes an alert after a day without any request', async () => {
      service.answer = () => 403;
      await order1();
      await check();
      minutes(24 * 60 + 15);
      await expect(check()).resolves.toEqual({ raised: [], cleared: ['google'] });
    });

    it("keeps to its own Market's counts", async () => {
      service.answer = () => 403;
      await order1();
      await expect(check(testCallContext(other, 'system', 'push-system-0002'))).resolves.toEqual(
        quiet,
      );
    });

    it('shows the last day and the open alerts to an admin, without a seller or a device', async () => {
      const admin = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0xad),
          sellerId: null,
        }),
        'push-admin-0001',
      );
      await order1();
      minutes(60);
      service.answer = () => 403;
      await order1();
      await check();
      const idle = { sent: 0, refused: 0, failed: 0, alert: null };
      await expect(new ViewPushDelivery(gate, deps).execute(admin, {})).resolves.toEqual(
        ok({
          ready: true,
          hours: 24,
          services: [
            {
              service: 'google',
              sent: 1,
              refused: 1,
              failed: 0,
              alert: { reason: 'refused', since: '2026-12-23T11:00:00Z' },
            },
            { service: 'apple', ...idle },
            { service: 'mozilla', ...idle },
            { service: 'microsoft', ...idle },
          ],
        }),
      );
      expect(ViewPushDelivery.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.order-alerts.view'],
      });
    });

    it('purges the counts after 30 days', async () => {
      await order1();
      const purge = () => new PurgeExpiredPushDevices(gate, deps).execute(system, {});
      minutes(29 * 24 * 60);
      await expect(purge()).resolves.toEqual(ok({ devices: 0, customerDevices: 0, counts: 0 }));
      minutes(24 * 60 + 15);
      await expect(purge()).resolves.toEqual(ok({ devices: 1, customerDevices: 0, counts: 1 }));
    });
  });
});
