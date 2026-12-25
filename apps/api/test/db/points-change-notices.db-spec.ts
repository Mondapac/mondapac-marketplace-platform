import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaPointsChangeNoticeRepository } from '../../src/modules/notifications/infrastructure/prisma-points-change-notice.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Marketing PR 6.2 on PostgreSQL, as the application role, for both Market fixtures: an attempt is
// taken by one of several runs, a sent mail stays sent, the checks and grants, and the retention.

const NOW = Temporal.Instant.from('2032-03-01T02:00:00Z');
const NEXT = NOW.add({ hours: 1 });
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('the points change notices in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));
  let db: Persistence;
  let notices: PrismaPointsChangeNoticeRepository;
  let sql: Client;
  let accountId: Id<'Account'>;

  beforeAll(async () => {
    db = createPersistence();
    notices = new PrismaPointsChangeNoticeRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.query('DELETE FROM notifications.points_change_notices WHERE market_id = $1', [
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
  const take = (attempts: number, version = 2) =>
    run(() =>
      notices.take(market, { version, accountId }, attempts, { now: NOW, nextTryAt: NEXT }),
    );
  const record = async (version = 2, target = market) =>
    (await run(() => notices.recordsOf(target, version, [accountId]), target)).get(accountId);

  it('gives an attempt to one of several runs, by buyer and version', async () => {
    const wins = async (attempts: number) =>
      (await Promise.all([1, 2, 3].map(() => take(attempts)))).filter(Boolean).length;
    expect(await wins(0)).toBe(1);
    expect(await record()).toEqual({ attempts: 1, nextTryAt: NEXT, sentAt: null });
    expect(await wins(1)).toBe(1);
    expect(await record()).toMatchObject({ attempts: 2 });
    expect(await take(0, 3)).toBe(true);
    expect(await record(2, other)).toBeUndefined();
  });

  it('closes the row once the mail is sent', async () => {
    await take(0);
    const key = { version: 2, accountId };
    await run(() => notices.markSent(market, key, NOW));
    await run(() => notices.markSent(market, key, NEXT));
    expect(await record()).toEqual({ attempts: 1, nextTryAt: NEXT, sentAt: NOW });
    expect(await take(1)).toBe(false);
  });

  it('refuses wrong values, and a change of whom the row is about', async () => {
    await take(0);
    const change = (set: string) =>
      sql.query(`UPDATE notifications.points_change_notices SET ${set} WHERE account_id = $1`, [
        accountId,
      ]);
    await expect(change('attempts = 0')).rejects.toMatchObject({ code: CHECK });
    await expect(change('program_version = 9')).rejects.toMatchObject({ code: DENIED });
    await expect(run(() => take(0, 0))).rejects.toThrow();
  });

  it('deletes only what is older than the cutoff, a batch at a time', async () => {
    await take(0);
    await take(0, 3);
    const purge = (cutoff: Temporal.Instant, limit: number, target = market) =>
      run(() => notices.purgeCreatedBefore(target, cutoff, limit), target);
    expect(await purge(NOW, 10)).toBe(0);
    expect(await purge(NEXT, 10, other)).toBe(0);
    expect(await purge(NEXT, 1)).toBe(1);
    expect(await purge(NEXT, 1000)).toBeGreaterThan(0);
    expect(await record()).toBeUndefined();
    expect(await record(3)).toBeUndefined();
  });
});
