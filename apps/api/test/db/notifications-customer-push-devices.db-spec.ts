import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CustomerPushDependencies } from '../../src/modules/notifications/application/customer-push-flow';
import { ConfirmCustomerPushDevice } from '../../src/modules/notifications/application/use-cases/confirm-customer-push-device.use-case';
import { TurnOffCustomerPushDevice } from '../../src/modules/notifications/application/use-cases/turn-off-customer-push-device.use-case';
import { TurnOnCustomerPushDevice } from '../../src/modules/notifications/application/use-cases/turn-on-customer-push-device.use-case';
import {
  CUSTOMER_PUSH_DEVICE_DAYS,
  CUSTOMER_PUSH_DEVICES_PER_ACCOUNT,
} from '../../src/modules/notifications/domain/customer-push';
import { PrismaCustomerPushDeviceRepository } from '../../src/modules/notifications/infrastructure/prisma-customer-push-device.repository';
import { SubjectKeyPushSubscriptionSealer } from '../../src/modules/notifications/infrastructure/subject-key-push-subscription-sealer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { FakeBrowser } from '../support/fake-push-service';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The customers' devices (notifications.customer_push_devices) as the application role, with the
// real data keys, in both Markets: nothing readable is stored, the limit holds under a race, one row
// per browser and Market, two devices turned off at once withdraw the consent, the purge, and what
// the database itself refuses.

const T0 = Temporal.Instant.from('2026-12-25T10:00:00Z');
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('customer push devices in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let deps: CustomerPushDependencies;
  let keys: NodeSubjectKeyService;
  let agreed: Set<string>;

  beforeAll(async () => {
    db = createPersistence();
    keys = new NodeSubjectKeyService(
      new PrismaSubjectKeyStore(db.service, db.unitOfWork),
      new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
      clock,
    );
    const accountOf = (context: { actor: unknown }) =>
      (context.actor as { readonly accountId: string }).accountId;
    deps = {
      unitOfWork: db.unitOfWork,
      customerDevices: new PrismaCustomerPushDeviceRepository(db.service),
      sealer: new SubjectKeyPushSubscriptionSealer(keys),
      transport: { publicKey: 'B-public-key' },
      legal: {
        ownPushConsent: (context) =>
          Promise.resolve(ok({ granted: agreed.has(accountOf(context)) })),
        setOwnPushConsent: (context, { granted }) => {
          if (granted) agreed.add(accountOf(context));
          else agreed.delete(accountOf(context));
          return Promise.resolve(ok({ granted }));
        },
      },
      policy: { customerPushEnabled: () => Promise.resolve(true), marketTimezone: () => 'Etc/UTC' },
      rules: { inForce: () => Promise.resolve(null) },
      ids,
      clock,
    };
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    agreed = new Set();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const browserOf = (name = randomUUID()) =>
    new FakeBrowser(`https://updates.push.services.mozilla.com/wpush/v2/${name}`);
  async function customer(on: MarketContext = market) {
    const accountId = ids.next<'Account'>();
    const sessionId = ids.next<'Session'>();
    await db.unitOfWork.run(on, async () => {
      await keys.createKey(on, accountId);
      return ok(undefined);
    });
    const actor = testAuthenticatedActor(on, {
      population: 'customer',
      accountId,
      sessionId,
      sellerId: null,
    });
    return { accountId, sessionId, context: testCallContext(on, actor, `push-${randomUUID()}`) };
  }
  type Customer = Awaited<ReturnType<typeof customer>>;
  const bodyOf = (browser: FakeBrowser) => {
    const { endpoint, ...pair } = browser.subscription;
    return { endpoint, keys: pair, device: 'firefox.android' };
  };
  const turnOn = (who: Customer, browser: FakeBrowser) =>
    new TurnOnCustomerPushDevice(openGate(), deps).execute(who.context, {
      ...bodyOf(browser),
      wording: 'phone-1',
    });
  const turnOff = (who: Customer, deviceId: string) =>
    new TurnOffCustomerPushDevice(openGate(), deps).execute(who.context, { deviceId });
  const rowsOf = async (accountId: Id<'Account'>) =>
    (
      await sql.query<Record<string, unknown>>(
        'SELECT * FROM notifications.customer_push_devices WHERE account_id = $1 ORDER BY id',
        [accountId],
      )
    ).rows;

  it('stores nothing readable of the address or the keys', async () => {
    const who = await customer();
    const browser = browserOf();
    expect((await turnOn(who, browser)).ok).toBe(true);
    const [row] = await rowsOf(who.accountId);
    expect(row).toMatchObject({
      market_id: code,
      session_id: who.sessionId,
      device: 'firefox.android',
    });
    const { endpoint, p256dh, auth } = browser.subscription;
    const stored = JSON.stringify(row);
    for (const secret of [endpoint, 'mozilla', p256dh, auth]) expect(stored).not.toContain(secret);
    await expect(
      deps.sealer.open(market, who.accountId, String(row!.subscription_cipher)),
    ).resolves.toEqual(browser.subscription);
  });

  it('holds the limit when several devices are turned on at once', async () => {
    const who = await customer();
    for (let n = 0; n < CUSTOMER_PUSH_DEVICES_PER_ACCOUNT - 1; n += 1) {
      await turnOn(who, browserOf());
    }
    const racing = await Promise.allSettled([turnOn(who, browserOf()), turnOn(who, browserOf())]);
    const added = racing.filter((one) => one.status === 'fulfilled' && one.value.ok);
    expect(added).toHaveLength(1);
    expect(await rowsOf(who.accountId)).toHaveLength(CUSTOMER_PUSH_DEVICES_PER_ACCOUNT);
  });

  it('keeps one row per browser and Market, and renews it when the site opens', async () => {
    const browser = browserOf();
    const one = await customer();
    const two = await customer();
    await turnOn(one, browser);
    const [first] = await rowsOf(one.accountId);
    const confirm = new ConfirmCustomerPushDevice(openGate(), deps);
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    expect((await confirm.execute(one.context, bodyOf(browser))).ok).toBe(true);
    const [renewed] = await rowsOf(one.accountId);
    expect(renewed!.id).toBe(first!.id);
    expect(renewed!.renewed_at).not.toEqual(first!.renewed_at);
    await turnOn(two, browser);
    expect(await rowsOf(one.accountId)).toEqual([]);
    const elsewhere = await customer(other);
    await turnOn(elsewhere, browser);
    expect(await rowsOf(two.accountId)).toHaveLength(1);
    expect(await rowsOf(elsewhere.accountId)).toHaveLength(1);
  });

  it('withdraws the consent when the last two devices are turned off at once', async () => {
    const who = await customer();
    await turnOn(who, browserOf());
    await turnOn(who, browserOf());
    const [one, two] = await rowsOf(who.accountId);
    const stranger = await customer();
    expect((await turnOff(stranger, String(one!.id))).ok).toBe(false);
    expect(await rowsOf(who.accountId)).toHaveLength(2);
    await Promise.all([turnOff(who, String(one!.id)), turnOff(who, String(two!.id))]);
    expect(await rowsOf(who.accountId)).toEqual([]);
    expect(agreed.has(who.accountId)).toBe(false);
  });

  it('deletes every device of the account in this Market', async () => {
    const who = await customer();
    const neighbour = await customer();
    for (const one of [who, who, neighbour]) await turnOn(one, browserOf());
    const removed = await db.unitOfWork.run(market, async () =>
      ok(await deps.customerDevices.removeAll(market, who.accountId)),
    );
    expect(removed).toEqual(ok(2));
    expect(await rowsOf(neighbour.accountId)).toHaveLength(1);
  });

  it('knows who has a device, and spares one that was renewed since it was read', async () => {
    const [who, without] = [await customer(), await customer()];
    const elsewhere = await customer(other);
    await turnOn(elsewhere, browserOf());
    for (const browser of [browserOf(), browserOf()]) await turnOn(who, browser);
    const run = async <T>(work: () => Promise<T>) => {
      const result = await db.unitOfWork.run(market, async () => ok(await work()));
      if (!result.ok) throw new Error('unit failed');
      return result.value;
    };
    const { customerDevices } = deps;
    const since = clock.now();
    const asked = [who.accountId, without.accountId, elsewhere.accountId];
    expect(await run(() => customerDevices.accountsWithDevices(market, asked, since))).toEqual(
      new Set([who.accountId]),
    );
    const later = since.add({ seconds: 1 });
    expect(await run(() => customerDevices.accountsWithDevices(market, asked, later))).toEqual(
      new Set(),
    );
    const seen = await run(() => customerDevices.ofAccount(market, who.accountId, since));
    await run(() => customerDevices.renew(market, { ...seen[0]!, renewedAt: later }));
    expect(await run(() => customerDevices.removeSeen(market, seen))).toBe(1);
    expect(await rowsOf(who.accountId)).toHaveLength(1);
    expect(await run(() => customerDevices.renew(market, seen[1]!))).toBe(false);
    // Another Market's row is not ours to delete, even by its id.
    const theirs = await db.unitOfWork.run(other, async () =>
      ok(await customerDevices.ofAccount(other, elsewhere.accountId, since)),
    );
    if (!theirs.ok) throw new Error('unit failed');
    expect(theirs.value).toHaveLength(1);
    expect(await run(() => customerDevices.removeSeen(market, theirs.value))).toBe(0);
  });

  it('purges the devices not confirmed for 90 days in this Market', async () => {
    const old = await customer();
    const elsewhere = await customer(other);
    await turnOn(old, browserOf());
    await turnOn(elsewhere, browserOf());
    clock.advance(Temporal.Duration.from({ hours: 24 * CUSTOMER_PUSH_DEVICE_DAYS, seconds: 1 }));
    const fresh = await customer();
    await turnOn(fresh, browserOf());
    const edge = clock.now().subtract({ hours: 24 * CUSTOMER_PUSH_DEVICE_DAYS });
    await db.unitOfWork.run(market, async () => ok(await deps.customerDevices.purge(market, edge)));
    expect(await rowsOf(old.accountId)).toEqual([]);
    expect(await rowsOf(fresh.accountId)).toHaveLength(1);
    expect(await rowsOf(elsewhere.accountId)).toHaveLength(1);
  });

  it('refuses a plain address, a wrong hash, and a change of the customer', async () => {
    const insert = (cipher: string, hash: Buffer) =>
      sql.query(
        `INSERT INTO notifications.customer_push_devices
           (market_id, id, tenant_id, account_id, session_id, endpoint_hash, subscription_cipher,
            created_at, renewed_at)
         VALUES ($1, $2, 'mondapac', $3, $3, $4, $5, now(), now())`,
        [code, randomUUID(), randomUUID(), hash, cipher],
      );
    const hash = Buffer.alloc(32, 7);
    for (const plain of ['https://fcm.googleapis.com/x', '{"endpoint":"x"}', '']) {
      await expect(insert(plain, hash)).rejects.toMatchObject({ code: CHECK });
    }
    await expect(insert('v1.sealed', Buffer.alloc(20))).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql.query('UPDATE notifications.customer_push_devices SET account_id = session_id'),
    ).rejects.toMatchObject({ code: DENIED });
  });
});
