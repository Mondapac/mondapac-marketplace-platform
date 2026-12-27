import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaPayoutAccountReminderStore } from '../../src/modules/payments/infrastructure/prisma-payout-account-reminder-store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  randomUUID,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The payout account reminders (accounting PR 2.2) on PostgreSQL, for both Market fixtures: one
// per seller and day however many admins ask at once, and a row nobody changes or removes.

const T0 = Temporal.Instant.from('2026-11-03T22:00:00Z');
const DAY = Temporal.PlainDate.from('2026-11-04');

describe.each(TEST_MARKETS)('payout account reminders in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let store: PrismaPayoutAccountReminderStore;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaPayoutAccountReminderStore(db.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([app.connect(), owner.connect()]);
  });
  afterAll(async () => {
    await db.close();
    await app.end();
    await owner.end();
  });

  const run = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const remind = (sellerId: string, sentOn = DAY, target = market) =>
    run(target, () =>
      store.insert(target, {
        id: randomUUID() as Id<'PayoutAccountReminder'>,
        sellerId: sellerId as Id<'Seller'>,
        sentOn,
        sentAt: T0,
        sentBy: randomUUID() as Id<'Account'>,
      }),
    );
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  it('takes one reminder per seller and day, also when two admins ask at once', async () => {
    const seller = randomUUID();
    const answers = await Promise.all([remind(seller), remind(seller)]);
    expect(answers.sort()).toEqual([false, true]);
    expect(await remind(seller, DAY.subtract({ days: 1 }))).toBe(true);
    expect(await remind(seller, DAY, other)).toBe(true);

    const never = randomUUID();
    const on = (day: Temporal.PlainDate) =>
      run(market, () => store.remindedOn(market, [seller, never], day));
    expect(await on(DAY)).toEqual(new Set([seller]));
    expect(await on(DAY.add({ days: 1 }))).toEqual(new Set());
    expect(await run(market, () => store.remindedOn(market, [], DAY))).toEqual(new Set());
  });

  it('refuses a day that is not the day of the reminder anywhere', async () => {
    await expect(remind(randomUUID(), DAY.add({ days: 1 }))).rejects.toThrow();
    await expect(remind(randomUUID(), DAY.subtract({ days: 2 }))).rejects.toThrow();
  });

  it('keeps every reminder as it was, for every role', async () => {
    const seller = randomUUID();
    await remind(seller);
    const table = 'payments.payout_account_reminders';
    for (const change of [
      `UPDATE ${table} SET sent_by = seller_id WHERE seller_id = '${seller}'`,
      `DELETE FROM ${table} WHERE seller_id = '${seller}'`,
    ]) {
      expect(await codeOf(app.query(change))).toBe('42501');
      expect(await codeOf(owner.query(change))).toBe('23001');
    }
    expect(await codeOf(owner.query(`TRUNCATE ${table}`))).toBe('23001');
  });
});
