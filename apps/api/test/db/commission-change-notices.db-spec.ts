import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaCommissionChangeNoticeRepository } from '../../src/modules/notifications/infrastructure/prisma-commission-change-notice.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Commission settings PR 2 (ADR-0077) on PostgreSQL, as the application role, for both Market fixtures: an attempt is
// taken by one of several runs, a sent mail stays sent, the checks and grants, and the retention.

const NOW = Temporal.Instant.from('2032-03-01T02:00:00Z');
const NEXT = NOW.add({ hours: 1 });
const CHECK = '23514';
const DENIED = '42501';
type Moment = 'scheduled' | 'cancelled' | 'started';

describe.each(TEST_MARKETS)('the commission change notices in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));
  let db: Persistence;
  let notices: PrismaCommissionChangeNoticeRepository;
  let sql: Client;
  let sellerId: Id<'Seller'>;
  const versionId = ids.next<'MarketCommissionVersion'>();

  beforeAll(async () => {
    db = createPersistence();
    notices = new PrismaCommissionChangeNoticeRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.query('DELETE FROM notifications.commission_change_notices WHERE market_id = $1', [
      market.marketId,
    ]);
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    sellerId = ids.next<'Seller'>();
  });

  const run = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };
  const take = (attempts: number, moment: Moment = 'scheduled') =>
    run(() =>
      notices.take(market, { versionId, moment, sellerId }, attempts, {
        now: NOW,
        nextTryAt: NEXT,
      }),
    );
  const record = async (moment: Moment = 'scheduled', target = market) =>
    (await run(() => notices.recordsOf(target, { versionId, moment }, [sellerId]), target)).get(
      sellerId,
    );

  it('gives an attempt to one of several runs, by seller, change and moment', async () => {
    const wins = async (attempts: number) =>
      (await Promise.all([1, 2, 3].map(() => take(attempts)))).filter(Boolean).length;
    expect(await wins(0)).toBe(1);
    expect(await record()).toEqual({ attempts: 1, nextTryAt: NEXT, sentAt: null });
    expect(await wins(1)).toBe(1);
    expect(await record()).toMatchObject({ attempts: 2 });
    expect(await take(0, 'cancelled')).toBe(true);
    expect(await record('scheduled', other)).toBeUndefined();
  });

  it('closes the row once the mail is sent', async () => {
    await take(0);
    const key = { versionId, moment: 'scheduled' as const, sellerId };
    await run(() => notices.markSent(market, key, NOW));
    await run(() => notices.markSent(market, key, NEXT));
    expect(await record()).toEqual({ attempts: 1, nextTryAt: NEXT, sentAt: NOW });
    expect(await take(1)).toBe(false);
  });

  it('refuses wrong values, and a change of whom the row is about', async () => {
    await take(0);
    const change = (set: string) =>
      sql.query(`UPDATE notifications.commission_change_notices SET ${set} WHERE seller_id = $1`, [
        sellerId,
      ]);
    await expect(change('attempts = 0')).rejects.toMatchObject({ code: CHECK });
    await expect(change("moment = 'started'")).rejects.toMatchObject({ code: DENIED });
    await expect(take(0, 'other' as Moment)).rejects.toThrow();
  });

  it('deletes only what is older than the cutoff, a batch at a time', async () => {
    await take(0);
    await take(0, 'cancelled');
    const purge = (cutoff: Temporal.Instant, limit: number, target = market) =>
      run(() => notices.purgeCreatedBefore(target, cutoff, limit), target);
    expect(await purge(NOW, 10)).toBe(0);
    expect(await purge(NEXT, 10, other)).toBe(0);
    expect(await purge(NEXT, 1)).toBe(1);
    expect(await purge(NEXT, 1000)).toBeGreaterThan(0);
    expect(await record()).toBeUndefined();
    expect(await record('cancelled')).toBeUndefined();
  });
});
