import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaPaymentWindowRepository } from '../../src/modules/ordering/infrastructure/prisma-payment-window.repository';
import { StoredPaymentWindow } from '../../src/modules/ordering/infrastructure/stored-payment-window.reader';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The payment time limit on PostgreSQL as the application role, for both Market fixtures: 30
// minutes without a row, the latest change in force, one winner of two admins at once, the bounds,
// and no way to change or remove a kept change.

const NOW = Temporal.Instant.from('2032-03-01T02:00:00Z');

describe.each(TEST_MARKETS)('the payment time limit in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const admin = new UuidV7IdGenerator(new FixedClock(NOW)).next<'Account'>();
  let db: Persistence;
  let windows: PrismaPaymentWindowRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    windows = new PrismaPaymentWindowRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    // The application role may not delete a change; the owner of the test database may.
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    await owner.query('DELETE FROM ordering.payment_window_versions WHERE market_id = $1', [
      market.marketId,
    ]);
    await owner.end();
    await db.close();
    await sql.end();
  });

  const append = async (minutes: number, version: number, reason = 'a reason of the admin') => {
    const done = await db.unitOfWork.run(market, async () =>
      ok(await windows.append(market, { minutes, version, reason, changedAt: NOW }, admin)),
    );
    return done.ok && done.value;
  };
  const inForce = (context: CallContext) =>
    new StoredPaymentWindow(db.unitOfWork, windows).read(context);

  it('keeps every change, the latest in force, and only what an admin may set', async () => {
    const here = testCallContext(market, 'system');
    expect(await inForce(here)).toBe(30);
    expect(await append(45, 1)).toBe(true);
    expect((await Promise.all([append(10, 2), append(60, 2)])).sort()).toEqual([false, true]);
    expect(await append(20, 3)).toBe(true);
    expect(await inForce(here)).toBe(20);
    expect(await inForce(testCallContext(other, 'system'))).toBe(30);

    for (const [minutes, reason] of [
      [9, undefined],
      [61, undefined],
      [30, 'short'],
    ] as const) {
      await expect(append(minutes, 4, reason)).rejects.toThrow(/check constraint|23514/i);
    }
    for (const change of [
      'UPDATE ordering.payment_window_versions SET minutes = 30',
      'DELETE FROM ordering.payment_window_versions',
    ]) {
      await expect(sql.query(change)).rejects.toMatchObject({ code: '42501' });
    }
  });
});
