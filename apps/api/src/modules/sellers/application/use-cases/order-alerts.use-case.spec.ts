import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { expectSystemOnly } from '../../../../../test/support/system-only-denial';
import { InMemoryCounters } from '../../../../../test/support/sellers-submit-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { PlatformOrderAlerts } from '../../domain/order-alerts';
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import type { OrderAlertsRepository, StoredOrderAlerts } from '../ports/order-alerts.repository';
import { OrderAlertsHistory } from './order-alerts-history.use-case';
import { OrderAlertsRead } from './order-alerts-read.use-case';
import { OrderAlertsSave } from './order-alerts-save.use-case';
import { PhoneNotificationsOn } from './phone-notifications-on.use-case';
import { PhoneNotificationsOnSystem } from './phone-notifications-on-system.use-case';

// A shop's own Order alerts in memory (panel sound, phase 1): the platform's limits, then the shop.
// PostgreSQL is covered by test/db/seller-order-alerts.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const LAUNCH: PlatformOrderAlerts = {
  tone: 'rising',
  volume: 'maximum',
  repeat: true,
  firstSeconds: 10,
  laterSeconds: 30,
  silenceMinutes: 5,
  sellerMayTurnOff: true,
  counterScreen: true,
  phoneNotifications: true,
};
const NOTHING = { tone: null, volume: null, repeat: null, phoneNotifications: true };

describe.each(TEST_MARKETS)("a shop's Order alerts in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(Temporal.Instant.from('2026-12-23T09:00:00Z'));
  const ids = new SequenceIdGenerator(clock);
  let platform: PlatformOrderAlerts;
  let rows: Map<string, StoredOrderAlerts>;
  let audits: AuditEntry[];
  let read: OrderAlertsRead;
  let save: OrderAlertsSave;
  let phonesOn: PhoneNotificationsOn;
  let phonesOnSystem: PhoneNotificationsOnSystem;
  let mine: CallContext;
  let broken: boolean;

  const contextOf = (sellerId: Id<'Seller'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
    );

  beforeAll(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterAll(() => jest.restoreAllMocks());
  beforeEach(() => {
    platform = LAUNCH;
    rows = new Map();
    audits = [];
    broken = false;
    mine = contextOf(ids.next<'Seller'>());
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const unitOfWork: UnitOfWork = { run: (_market, work) => work(), runOnce: noRunOnce };
    const orderAlerts: OrderAlertsRepository = {
      find: (_market, sellerId) =>
        broken ? Promise.reject(new Error('down')) : Promise.resolve(rows.get(sellerId) ?? null),
      phoneNotificationsOff: (_market, sellerIds) =>
        broken
          ? Promise.reject(new Error('down'))
          : Promise.resolve(
              new Set(sellerIds.filter((one) => rows.get(one)?.phoneNotifications === false)),
            ),
      save: (_market, sellerId, { tone, volume, repeat, phoneNotifications, expectedVersion }) => {
        const version = expectedVersion + 1;
        rows.set(sellerId, { tone, volume, repeat, phoneNotifications, version });
        return Promise.resolve(version);
      },
    };
    const deps = {
      unitOfWork,
      orderAlerts,
      platformOrderAlerts: { read: () => Promise.resolve(platform) },
    };
    read = new OrderAlertsRead(gate, deps);
    phonesOn = new PhoneNotificationsOn(gate, deps);
    phonesOnSystem = new PhoneNotificationsOnSystem(gate, deps);
    save = new OrderAlertsSave(gate, {
      ...deps,
      audit: {
        record: (_context, entry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      counters: new InMemoryCounters(),
      counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
      clock,
    });
  });

  it('follows the platform until the shop chooses', async () => {
    expect(await read.execute(mine, {})).toEqual({
      ok: true,
      value: { version: 0, shop: NOTHING, platform: LAUNCH, inForce: LAUNCH },
    });
  });

  it('puts the choices of the shop over the platform, and audits them', async () => {
    const chosen = { ...NOTHING, tone: 'bell', repeat: false, phoneNotifications: false } as const;
    const saved = await save.execute(mine, { expectedVersion: 0, ...chosen });
    const view = {
      version: 1,
      shop: chosen,
      platform: LAUNCH,
      inForce: { ...LAUNCH, tone: 'bell', repeat: false, phoneNotifications: false },
    };
    expect(saved).toEqual({ ok: true, value: view });
    expect(await read.execute(mine, {})).toEqual({ ok: true, value: view });
    expect(audits).toMatchObject([
      { action: 'sellers.order-alerts.changed', before: NOTHING, after: chosen },
    ]);
  });

  it("never touches another shop's choices", async () => {
    await save.execute(mine, { expectedVersion: 0, ...NOTHING, tone: 'phone' });
    const other = await read.execute(contextOf(ids.next<'Seller'>()), {});
    expect(other).toMatchObject({ value: { version: 0, shop: NOTHING } });
  });

  it('writes and audits nothing when nothing changed', async () => {
    expect(await save.execute(mine, { expectedVersion: 0, ...NOTHING })).toMatchObject({
      value: { version: 0 },
    });
    expect(rows.size).toBe(0);
    expect(audits).toEqual([]);
  });

  it('may turn the repeating off where the platform itself has it off', async () => {
    platform = { ...LAUNCH, repeat: false, sellerMayTurnOff: false };
    expect(
      await save.execute(mine, { expectedVersion: 0, ...NOTHING, repeat: false }),
    ).toMatchObject({ value: { version: 1, inForce: { repeat: false } } });
  });

  it('may not turn the repeating off where the platform keeps it on', async () => {
    platform = { ...LAUNCH, sellerMayTurnOff: false };
    expect(
      await save.execute(mine, { expectedVersion: 0, ...NOTHING, repeat: false }),
    ).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'repeat', code: 'not-allowed' }] },
    });
  });

  it('overrules an earlier "off", and still lets the shop change its sound', async () => {
    await save.execute(mine, { expectedVersion: 0, ...NOTHING, repeat: false });
    platform = { ...LAUNCH, sellerMayTurnOff: false };
    expect(await read.execute(mine, {})).toMatchObject({ value: { inForce: { repeat: true } } });
    const saved = await save.execute(mine, {
      ...NOTHING,
      expectedVersion: 1,
      tone: 'bell',
      repeat: false,
    });
    expect(saved).toMatchObject({ ok: true, value: { inForce: { tone: 'bell', repeat: true } } });
  });

  it('refuses a stale version', async () => {
    await save.execute(mine, { expectedVersion: 0, ...NOTHING, tone: 'bell' });
    expect(
      await save.execute(mine, { expectedVersion: 0, ...NOTHING, tone: 'phone' }),
    ).toMatchObject({ error: { code: 'conflict.stale' } });
  });

  it.each([
    ['tone', 'siren'],
    ['volume', 11],
    ['repeat', 'on'],
    ['phoneNotifications', null],
    ['expectedVersion', -1],
  ])('refuses %s %p', async (path, value) => {
    const input = { expectedVersion: 0, ...NOTHING, [path]: value };
    expect(await save.execute(mine, input)).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path }] },
    });
    expect(rows.size).toBe(0);
  });

  it('is unavailable, never a guess about the shop, when the store cannot be read', async () => {
    broken = true;
    expect(await read.execute(mine, {})).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
  });

  describe('phone notifications', () => {
    const sellerOf = (context: CallContext) =>
      (context.actor as { readonly sellerId: Id<'Seller'> }).sellerId;
    const system = testCallContext(market, 'system');

    it('are on unless the shop turned them off, and none is while the platform has them off', async () => {
      const [own, other] = [sellerOf(mine), ids.next<'Seller'>()];
      await save.execute(mine, { ...NOTHING, expectedVersion: 0, phoneNotifications: false });
      const ask = () => phonesOnSystem.execute(system, { sellerIds: [own, other] });
      expect(await ask()).toEqual({ ok: true, value: new Set([other]) });
      expect(await phonesOn.execute(mine, { sellerIds: [own] })).toEqual({
        ok: true,
        value: new Set(),
      });
      platform = { ...LAUNCH, phoneNotifications: false };
      expect(await ask()).toEqual({ ok: true, value: new Set() });
      expect(await read.execute(contextOf(other), {})).toMatchObject({
        value: { shop: { phoneNotifications: true }, inForce: { phoneNotifications: false } },
      });
    });

    it('stay as saved when a page opened before the release leaves them out', async () => {
      await save.execute(mine, { ...NOTHING, expectedVersion: 0, phoneNotifications: false });
      const older = { tone: 'bell', volume: null, repeat: null };
      expect(await save.execute(mine, { ...older, expectedVersion: 1 })).toMatchObject({
        value: { version: 2, shop: { tone: 'bell', phoneNotifications: false } },
      });
    });

    it("answer a member about their own shop only, and the system's twin the system only", async () => {
      const denied = { ok: false, error: { code: 'access.denied' } };
      const sellerIds = [sellerOf(mine), ids.next<'Seller'>()];
      expect(await phonesOn.execute(mine, { sellerIds })).toEqual(denied);
      await expectSystemOnly(code, (context) => phonesOnSystem.execute(context, { sellerIds }));
    });

    it('are never read as on when the shops cannot be read', async () => {
      broken = true;
      expect(await phonesOnSystem.execute(system, { sellerIds: [sellerOf(mine)] })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });
  });

  it('is read by every member, and changed with the store settings key', () => {
    const key = { kind: 'permissions', allOf: ['sellers.store-settings.edit'] };
    expect(OrderAlertsRead.access.rule).toEqual({ kind: 'own-resources' });
    expect(OrderAlertsSave.access.rule).toEqual(key);
    expect(OrderAlertsHistory.access.rule).toEqual(key);
  });
});
