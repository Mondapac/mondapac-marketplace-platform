import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaPushDeliveryRepository } from '../../src/modules/notifications/infrastructure/prisma-push-delivery.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The phone notification counts and alerts on PostgreSQL, as the application role, for both Market
// fixtures: concurrent sends add up, one alert is open per service, and a Market keeps to its own.

// A year no other spec writes these tables in.
const T0 = Temporal.Instant.from('2032-03-01T00:00:00Z');
const NEXT = T0.add({ minutes: 15 });
const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-23T00:00:00Z')));
const counts = (over: object) => ({ sent: 0, gone: 0, refused: 0, failed: 0, ...over });

describe.each(TEST_MARKETS)('push delivery in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let delivery: PrismaPushDeliveryRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    delivery = new PrismaPushDeliveryRepository(db.service);
    sql = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(async () => {
    await sql.query(
      `DELETE FROM notifications.push_delivery_counts WHERE slot >= '2032-01-01' AND slot < '2033-01-01'`,
    );
    await sql.query(
      `DELETE FROM notifications.push_delivery_alerts WHERE raised_at >= '2032-01-01' AND raised_at < '2033-01-01'`,
    );
  });
  const unit = async <T>(on: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(on, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const raise = (on = market, service: 'google' | 'apple' = 'google') =>
    unit(on, () => delivery.raise(on, ids.next<'PushDeliveryAlert'>(), service, 'refused', T0));

  it('adds up the counts of sends that end together', async () => {
    await Promise.all(
      Array.from({ length: 8 }, (_, index) => {
        const both = [
          ['google', counts({ sent: 2, gone: 1 })],
          ['apple', counts({ refused: 1, failed: 3 })],
        ] as const;
        return unit(market, () =>
          delivery.add(market, T0, new Map(index % 2 === 0 ? both : [...both].reverse())),
        );
      }),
    );
    await unit(market, () =>
      delivery.add(market, NEXT, new Map([['google', counts({ sent: 1 })] as const])),
    );
    await expect(unit(market, () => delivery.slots(market, T0))).resolves.toEqual([
      { service: 'apple', slot: T0, ...counts({ refused: 8, failed: 24 }) },
      { service: 'google', slot: T0, ...counts({ sent: 16, gone: 8 }) },
      { service: 'google', slot: NEXT, ...counts({ sent: 1 }) },
    ]);
    await expect(unit(market, () => delivery.slots(market, NEXT))).resolves.toHaveLength(1);
    await expect(unit(other, () => delivery.slots(other, T0))).resolves.toEqual([]);
  });

  it('purges the older slots of this Market only', async () => {
    const one = new Map([['google', counts({ sent: 1 })] as const]);
    for (const on of [market, other]) {
      await unit(on, () => delivery.add(on, T0, one));
      await unit(on, () => delivery.add(on, NEXT, one));
    }
    await expect(unit(market, () => delivery.purge(market, NEXT))).resolves.toBeGreaterThanOrEqual(
      1,
    );
    await expect(unit(market, () => delivery.slots(market, T0))).resolves.toHaveLength(1);
    await expect(unit(other, () => delivery.slots(other, T0))).resolves.toHaveLength(2);
  });

  it('opens one alert per service, also from overlapping runs, until it is cleared', async () => {
    const together = await Promise.all([raise(), raise(), raise()]);
    expect(together.filter(Boolean)).toHaveLength(1);
    await expect(raise(market, 'apple')).resolves.toBe(true);
    await expect(raise(other)).resolves.toBe(true);
    const clear = () => unit(market, () => delivery.clear(market, 'google', NEXT));
    await expect(clear()).resolves.toBe(true);
    await expect(clear()).resolves.toBe(false);
    await expect(unit(market, () => delivery.openAlerts(market))).resolves.toEqual([
      { service: 'apple', reason: 'refused', raisedAt: T0, noticedAt: null },
    ]);
    await expect(unit(other, () => delivery.openAlerts(other))).resolves.toHaveLength(1);
    await expect(raise()).resolves.toBe(true);
  });

  it('marks an alert as told once, and remembers it after the alert is closed', async () => {
    const mark = (on = market) => unit(on, () => delivery.markNoticed(on, 'google', NEXT));
    const last = (on = market, reason: 'refused' | 'no-answer' = 'refused') =>
      unit(on, () => delivery.lastNotice(on, 'google', reason));
    await expect(mark()).resolves.toBe(false);
    await raise();
    await raise(other);
    await expect(last()).resolves.toBeNull();
    const together = await Promise.all([mark(), mark(), mark()]);
    expect(together.filter(Boolean)).toHaveLength(1);
    await unit(market, () => delivery.clear(market, 'google', NEXT));
    await raise();
    await expect(last()).resolves.toEqual(NEXT);
    await expect(last(market, 'no-answer')).resolves.toBeNull();
    await expect(last(other)).resolves.toBeNull();
    await expect(unit(market, () => delivery.openAlerts(market))).resolves.toEqual([
      { service: 'google', reason: 'refused', raisedAt: T0, noticedAt: null },
    ]);
  });
});
