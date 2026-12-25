import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaSellerFirstDaysRepository } from '../../src/modules/notifications/infrastructure/prisma-seller-first-days.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The record of a seller's first days (seller sign-up PR 3.4) on PostgreSQL, as the application
// role, for both Market fixtures. Approvals sit in 2032 so no other file's rows fall in the window.

const NOW = Temporal.Instant.from('2032-03-01T12:00:00Z');

describe.each(TEST_MARKETS)('seller first days in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T18:00:00Z')));
  let db: Persistence;
  let firstDays: PrismaSellerFirstDaysRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    firstDays = new PrismaSellerFirstDaysRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(async () => {
    await sql.query(
      `DELETE FROM notifications.seller_first_days WHERE approved_at > '2031-01-01' AND approved_at < '2033-01-01'`,
    );
  });

  const unit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const approvedDaysAgo = async (days: number, target = market) => {
    const seller = {
      sellerId: ids.next<'Seller'>(),
      approvedAt: NOW.subtract({ hours: days * 24 }),
    };
    expect(await unit(target, () => firstDays.record(target, seller))).toBe(true);
    return seller;
  };
  const due = (
    extra: Partial<Parameters<typeof firstDays.dueReminders>[1]> = {},
    target: MarketContext = market,
  ) =>
    unit(target, () =>
      firstDays.dueReminders(target, {
        approvedFrom: NOW.subtract({ hours: 14 * 24 }),
        approvedTo: NOW.subtract({ hours: 7 * 24 }),
        after: null,
        limit: 50,
        ...extra,
      }),
    );
  const take = (sellerId: Id<'Seller'>, eventId: string, target: MarketContext = market) =>
    unit(target, () => firstDays.takeFirstLive(target, sellerId, eventId, NOW));

  it('keeps a seller once and pages the due reminders of this Market in order', async () => {
    const newer = await approvedDaysAgo(8);
    const older = await approvedDaysAgo(10);
    await approvedDaysAgo(3);
    await approvedDaysAgo(20);
    await approvedDaysAgo(9, other);
    expect(await unit(market, () => firstDays.record(market, older))).toBe(false);
    expect(await due()).toEqual([older, newer]);
    expect(await due({ limit: 1 })).toEqual([older]);
    expect(await due({ after: older })).toEqual([newer]);
  });

  it('takes a reminder once', async () => {
    const { sellerId } = await approvedDaysAgo(8);
    expect(await unit(other, () => firstDays.takeReminder(other, sellerId, NOW))).toBe(false);
    const reminder = () => unit(market, () => firstDays.takeReminder(market, sellerId, NOW));
    const taken = await Promise.all([reminder(), reminder()]);
    expect(taken.sort()).toEqual([false, true]);
    expect(await reminder()).toBe(false);
    expect(await due()).toEqual([]);
  });

  it('gives the live mail to one event, also when several arrive together', async () => {
    const { sellerId } = await approvedDaysAgo(8);
    const events = [ids.next(), ids.next(), ids.next(), ids.next()];
    const taken = await Promise.all(events.map((eventId) => take(sellerId, eventId)));
    expect(taken.filter(Boolean)).toHaveLength(1);
    const winner = events[taken.indexOf(true)]!;
    const loser = events[taken.indexOf(false)]!;
    expect(await take(sellerId, winner)).toBe(true);
    expect(await take(sellerId, loser)).toBe(false);
    const open = (eventId: string) =>
      unit(market, () => firstDays.firstLiveOpenFor(market, sellerId, eventId));
    expect(await open(winner)).toBe(true);
    expect(await open(loser)).toBe(false);
    // A seller whose first product is live is never reminded.
    expect(await due()).toEqual([]);
    expect(await unit(market, () => firstDays.takeReminder(market, sellerId, NOW))).toBe(false);
  });

  it('knows nothing of a seller without a row, or of another Market', async () => {
    const { sellerId } = await approvedDaysAgo(8);
    expect(await take(ids.next<'Seller'>(), ids.next())).toBe(false);
    expect(await take(sellerId, ids.next(), other)).toBe(false);
  });

  it('purges by approval, a batch at a time, only in this Market', async () => {
    await approvedDaysAgo(400);
    await approvedDaysAgo(390);
    const kept = await approvedDaysAgo(8);
    await approvedDaysAgo(400, other);
    const cutoff = NOW.subtract({ hours: 365 * 24 });
    const purge = (limit: number) =>
      unit(market, () => firstDays.purgeApprovedBefore(market, cutoff, limit));
    expect(await purge(1)).toBe(1);
    expect(await purge(10)).toBe(1);
    expect(await purge(10)).toBe(0);
    expect(await due()).toEqual([kept]);
  });

  it('refuses a live mail taken without its event', async () => {
    const { sellerId } = await approvedDaysAgo(8);
    await expect(
      sql.query(
        `UPDATE notifications.seller_first_days SET first_live_taken_at = now() WHERE seller_id = $1`,
        [sellerId],
      ),
    ).rejects.toThrow('seller_first_days_first_live_check');
  });
});
