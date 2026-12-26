import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { ReminderDays } from '../../src/modules/notifications/domain/points-end-reminder';
import { PrismaPointsEndReminderRepository } from '../../src/modules/notifications/infrastructure/prisma-points-end-reminder.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Marketing PR 6.7 on PostgreSQL, as the application role, for both Market fixtures: an attempt is
// taken by one of several runs, a sent mail stays sent, the checks and grants, and the retention.

const NOW = Temporal.Instant.from('2032-03-01T02:00:00Z');
const NEXT = NOW.add({ hours: 1 });
const END = NOW.add({ hours: 24 * 30 });
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('the reminders that points end in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));
  let db: Persistence;
  let reminders: PrismaPointsEndReminderRepository;
  let sql: Client;
  let accountId: Id<'Account'>;

  beforeAll(async () => {
    db = createPersistence();
    reminders = new PrismaPointsEndReminderRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.query('DELETE FROM notifications.points_end_reminders WHERE market_id = $1', [
      market.marketId,
    ]);
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    accountId = ids.next<'Account'>();
  });

  const run = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };
  const key = (days: ReminderDays = 30, endsAt = END) => ({ accountId, endsAt, days });
  const take = (attempts: number, of = key()) =>
    run(() => reminders.take(market, of, attempts, { now: NOW, nextTryAt: NEXT }));
  const records = (target = market) => run(() => reminders.recordsOf(target, [accountId]), target);

  it('gives an attempt to one of several runs, by buyer, end and reminder', async () => {
    const wins = async (attempts: number) =>
      (await Promise.all([1, 2, 3].map(() => take(attempts)))).filter(Boolean).length;
    expect(await wins(0)).toBe(1);
    expect(await records()).toEqual([{ ...key(), attempts: 1, nextTryAt: NEXT, sentAt: null }]);
    expect(await wins(1)).toBe(1);
    expect(await records()).toMatchObject([{ attempts: 2 }]);
    expect(await take(0, key(7))).toBe(true);
    expect(await take(0, key(30, END.add({ hours: 24 })))).toBe(true);
    expect(await records()).toHaveLength(3);
    expect(await records(other)).toEqual([]);
  });

  it('closes the row once the mail is sent', async () => {
    await take(0);
    await run(() => reminders.markSent(market, key(), NOW));
    await run(() => reminders.markSent(market, key(), NEXT));
    expect(await records()).toMatchObject([{ attempts: 1, sentAt: NOW }]);
    expect(await take(1)).toBe(false);
  });

  it('refuses wrong values, and a change of whom the row is about', async () => {
    await take(0);
    const change = (set: string) =>
      sql.query(`UPDATE notifications.points_end_reminders SET ${set} WHERE account_id = $1`, [
        accountId,
      ]);
    await expect(change('attempts = 0')).rejects.toMatchObject({ code: CHECK });
    await expect(change('days = 7')).rejects.toMatchObject({ code: DENIED });
    await expect(run(() => take(0, key(8 as ReminderDays)))).rejects.toThrow();
  });

  it('deletes only what ended before the cutoff, a batch at a time', async () => {
    await take(0);
    await take(0, key(7));
    const purge = (cutoff: Temporal.Instant, limit: number, target = market) =>
      run(() => reminders.purgeEndedBefore(target, cutoff, limit), target);
    const after = END.add({ hours: 1 });
    expect(await purge(END, 10)).toBe(0);
    expect(await purge(after, 10, other)).toBe(0);
    expect(await purge(after, 1)).toBe(1);
    expect(await purge(after, 1000)).toBeGreaterThan(0);
    expect(await records()).toEqual([]);
  });
});
