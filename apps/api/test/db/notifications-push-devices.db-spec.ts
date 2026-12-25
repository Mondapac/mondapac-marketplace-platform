import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PushDeviceDependencies } from '../../src/modules/notifications/application/push-device-flow';
import { DropPushDevicesWithoutAccess } from '../../src/modules/notifications/application/use-cases/drop-push-devices-without-access.use-case';
import { PurgeExpiredPushDevices } from '../../src/modules/notifications/application/use-cases/purge-expired-push-devices.use-case';
import { TurnOffPushDevice } from '../../src/modules/notifications/application/use-cases/turn-off-push-device.use-case';
import { TurnOnPushDevice } from '../../src/modules/notifications/application/use-cases/turn-on-push-device.use-case';
import { PUSH_DEVICES_PER_ACCOUNT } from '../../src/modules/notifications/domain/push-device';
import { PrismaCustomerPushDeviceRepository } from '../../src/modules/notifications/infrastructure/prisma-customer-push-device.repository';
import { PrismaPushDeliveryRepository } from '../../src/modules/notifications/infrastructure/prisma-push-delivery.repository';
import { PrismaPushDeviceRepository } from '../../src/modules/notifications/infrastructure/prisma-push-device.repository';
import { SubjectKeyPushSubscriptionSealer } from '../../src/modules/notifications/infrastructure/subject-key-push-subscription-sealer';
import { WebPushTransport } from '../../src/modules/notifications/infrastructure/web-push-transport';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { FakeBrowser, vapidForTest } from '../support/fake-push-service';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The phones of the sellers (notifications.push_devices) as the application role, with the real
// data keys, in both Markets: nothing readable is stored, the limit holds under a race, one row per
// browser, deletes that spare a renewed row, the purge, the Market guard and what the database
// itself refuses. No push service is called.

const T0 = Temporal.Instant.from('2026-12-23T10:00:00Z');
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('push devices in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let deps: PushDeviceDependencies;
  let keys: NodeSubjectKeyService;
  let allowed: Set<string>;

  beforeAll(async () => {
    db = createPersistence();
    keys = new NodeSubjectKeyService(
      new PrismaSubjectKeyStore(db.service, db.unitOfWork),
      new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
      clock,
    );
    deps = {
      unitOfWork: db.unitOfWork,
      devices: new PrismaPushDeviceRepository(db.service),
      customerDevices: new PrismaCustomerPushDeviceRepository(db.service),
      delivery: new PrismaPushDeliveryRepository(db.service),
      notices: undefined as never,
      sealer: new SubjectKeyPushSubscriptionSealer(keys),
      transport: new WebPushTransport(vapidForTest(), () =>
        Promise.reject(new Error('no request in this spec')),
      ),
      identity: {
        orderAlertSessions: (_context, sessions) =>
          Promise.resolve({
            ok: true,
            value: new Set(sessions.map((one) => one.sessionId).filter((one) => allowed.has(one))),
          }),
      },
      ordering: undefined as never,
      sellers: { phoneNotificationsOn: (_context, ids) => Promise.resolve(ok(new Set(ids))) },
      ids,
      clock,
    };
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    allowed = new Set();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const browserOf = (name = randomUUID()) =>
    new FakeBrowser(`https://updates.push.services.mozilla.com/wpush/v2/${name}`);
  async function member(on: MarketContext = market, sellerId = ids.next<'Seller'>()) {
    const accountId = ids.next<'Account'>();
    const sessionId = ids.next<'Session'>();
    await db.unitOfWork.run(on, async () => {
      await keys.createKey(on, accountId);
      return { ok: true, value: undefined };
    });
    const actor = testAuthenticatedActor(on, {
      population: 'seller',
      accountId,
      sessionId,
      sellerId,
    });
    return {
      accountId,
      sessionId,
      sellerId,
      context: testCallContext(on, actor, `push-${randomUUID()}`),
    };
  }
  const turnOn = async (who: Awaited<ReturnType<typeof member>>, browser: FakeBrowser) => {
    const { endpoint, ...pair } = browser.subscription;
    return new TurnOnPushDevice(openGate(), deps).execute(who.context, {
      endpoint,
      keys: pair,
      device: 'firefox.android',
    });
  };
  const rowsOf = async (accountId: Id<'Account'>) =>
    (
      await sql.query<Record<string, unknown>>(
        'SELECT * FROM notifications.push_devices WHERE account_id = $1 ORDER BY id',
        [accountId],
      )
    ).rows;

  it('stores nothing readable of the address or the keys, and opens it again', async () => {
    const who = await member();
    const browser = browserOf();
    expect((await turnOn(who, browser)).ok).toBe(true);
    const [row] = await rowsOf(who.accountId);
    expect(row).toMatchObject({
      market_id: code,
      seller_id: who.sellerId,
      session_id: who.sessionId,
      device: 'firefox.android',
      last_sent_at: null,
      last_event_id: null,
    });
    const { endpoint, p256dh, auth } = browser.subscription;
    const stored = JSON.stringify(row);
    for (const secret of [endpoint, 'mozilla', p256dh, auth]) expect(stored).not.toContain(secret);
    const cipher = String(row!.subscription_cipher);
    await expect(deps.sealer.open(market, who.accountId, cipher)).resolves.toEqual(
      browser.subscription,
    );
    // Copied to another member's row it does not open, and after the erasure of its own nobody can.
    const thief = await member();
    await expect(deps.sealer.open(market, thief.accountId, cipher)).rejects.toThrow();
    await db.unitOfWork.run(market, async () => {
      await keys.destroyKey(market, who.accountId);
      return { ok: true, value: undefined };
    });
    await expect(deps.sealer.open(market, who.accountId, cipher)).resolves.toBeNull();
  });

  it('holds the limit when several devices are turned on at once', async () => {
    const who = await member();
    for (let n = 0; n < PUSH_DEVICES_PER_ACCOUNT - 1; n += 1) await turnOn(who, browserOf());
    // Two for one free place: a lost race is retried by the unit, or refused as a conflict.
    const racing = await Promise.allSettled([turnOn(who, browserOf()), turnOn(who, browserOf())]);
    const added = racing.filter((one) => one.status === 'fulfilled' && one.value.ok);
    expect(added).toHaveLength(1);
    expect(await rowsOf(who.accountId)).toHaveLength(PUSH_DEVICES_PER_ACCOUNT);
  });

  it('keeps one row per browser: renewed for its member, replaced for the next', async () => {
    const browser = browserOf();
    const one = await member();
    const two = await member();
    await turnOn(one, browser);
    const [first] = await rowsOf(one.accountId);
    await turnOn(one, browser);
    expect((await rowsOf(one.accountId)).map((row) => row.id)).toEqual([first!.id]);
    await turnOn(two, browser);
    expect(await rowsOf(one.accountId)).toEqual([]);
    expect(await rowsOf(two.accountId)).toHaveLength(1);
    // The same browser in the other Market is a row of its own.
    const elsewhere = await member(other);
    await turnOn(elsewhere, browser);
    expect(await rowsOf(two.accountId)).toHaveLength(1);
    expect(await rowsOf(elsewhere.accountId)).toHaveLength(1);
  });

  it('deletes the devices of a seller whose access ended, and only those', async () => {
    const shop = ids.next<'Seller'>();
    const stays = await member(market, shop);
    const left = await member(market, shop);
    const neighbour = await member();
    for (const who of [stays, left, neighbour]) await turnOn(who, browserOf());
    allowed.add(stays.sessionId);
    const drop = new DropPushDevicesWithoutAccess(openGate(), deps);
    const system = testCallContext(market, 'system', `push-${randomUUID()}`);
    await expect(
      drop.execute(system, { scope: { by: 'seller', sellerId: shop } }),
    ).resolves.toEqual({ ok: true, value: { removed: 1 } });
    expect(await rowsOf(stays.accountId)).toHaveLength(1);
    expect(await rowsOf(left.accountId)).toEqual([]);
    expect(await rowsOf(neighbour.accountId)).toHaveLength(1);
  });

  it("turns off only the member's own device", async () => {
    const one = await member();
    const two = await member();
    await turnOn(one, browserOf());
    const deviceId = String((await rowsOf(one.accountId))[0]!.id);
    const off = new TurnOffPushDevice(openGate(), deps);
    expect((await off.execute(two.context, { deviceId })).ok).toBe(false);
    expect(await rowsOf(one.accountId)).toHaveLength(1);
    expect((await off.execute(one.context, { deviceId })).ok).toBe(true);
    expect(await rowsOf(one.accountId)).toEqual([]);
  });

  it('reads the devices of the sellers asked for, notes a send, and spares a renewed row', async () => {
    const { devices } = deps;
    const read = <T>(work: () => Promise<T>) =>
      db.unitOfWork
        .run(market, async () => ({ ok: true as const, value: await work() }))
        .then((result) => (result.ok ? result.value : Promise.reject(new Error('unit failed'))));
    const one = await member();
    const two = await member();
    await turnOn(one, browserOf());
    await turnOn(two, browserOf());
    const since = T0.subtract({ hours: 1 });
    const [found, ...more] = await read(() => devices.ofSellers(market, [one.sellerId], since, 10));
    expect(more).toEqual([]);
    expect(found).toMatchObject({ accountId: one.accountId, lastEventId: null });

    const eventId = randomUUID();
    await read(() => devices.markSent(market, [found!.id], eventId, clock.now()));
    const [sent] = await read(() => devices.ofAccount(market, one.accountId, since));
    expect(sent).toMatchObject({ lastEventId: eventId, lastSentAt: clock.now() });

    const renewedAt = found!.renewedAt.add({ seconds: 1 });
    await read(() => devices.renew(market, { ...found!, renewedAt }));
    await expect(read(() => devices.remove(market, [found!]))).resolves.toBe(0);
    await expect(read(() => devices.remove(market, [{ ...found!, renewedAt }]))).resolves.toBe(1);
  });

  it('purges the devices not confirmed for 30 days in this Market', async () => {
    const old = await member();
    const elsewhere = await member(other);
    await turnOn(old, browserOf());
    await turnOn(elsewhere, browserOf());
    clock.advance(Temporal.Duration.from({ hours: 24 * 30, seconds: 1 }));
    const fresh = await member();
    await turnOn(fresh, browserOf());
    const system = testCallContext(market, 'system', `push-${randomUUID()}`);
    const purged = await new PurgeExpiredPushDevices(openGate(), deps).execute(system, {});
    expect(purged.ok).toBe(true);
    expect(await rowsOf(old.accountId)).toEqual([]);
    expect(await rowsOf(fresh.accountId)).toHaveLength(1);
    expect(await rowsOf(elsewhere.accountId)).toHaveLength(1);
  });

  it('refuses a plain address, a wrong hash, and a change of the member', async () => {
    const insert = (cipher: string, hash: Buffer) =>
      sql.query(
        `INSERT INTO notifications.push_devices
           (market_id, id, tenant_id, account_id, seller_id, session_id, endpoint_hash,
            subscription_cipher, created_at, renewed_at)
         VALUES ($1, $2, 'mondapac', $3, $3, $3, $4, $5, now(), now())`,
        [code, randomUUID(), randomUUID(), hash, cipher],
      );
    const hash = Buffer.alloc(32, 7);
    for (const plain of ['https://fcm.googleapis.com/x', '{"endpoint":"x"}', '']) {
      await expect(insert(plain, hash)).rejects.toMatchObject({ code: CHECK });
    }
    await expect(insert('v1.sealed', Buffer.alloc(20))).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql.query('UPDATE notifications.push_devices SET account_id = seller_id'),
    ).rejects.toMatchObject({ code: DENIED });
  });
});
