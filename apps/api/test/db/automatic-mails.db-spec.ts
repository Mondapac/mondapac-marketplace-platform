import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { nextTake } from '../../src/modules/notifications/domain/automatic-mail';
import { PrismaAutomaticMailRepository } from '../../src/modules/notifications/infrastructure/prisma-automatic-mail.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Marketing plan PR 5.4 on PostgreSQL, as the application role, for both Market fixtures: an
// automatic email is taken once, also by several runs at once and for two occasions; what may
// change of its row; the switches; the retention. The clock sits in 2032, in this file only.

const NOW = Temporal.Instant.from('2032-03-01T02:00:00Z');
const CHECK = '23514';

describe.each(TEST_MARKETS)('automatic emails in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));
  let db: Persistence;
  let mails: PrismaAutomaticMailRepository;
  let sql: Client;
  let accountId: Id<'Account'>;

  const clean = () =>
    sql.query(`DELETE FROM notifications.automatic_mails WHERE taken_at > '2031-06-01'`);
  beforeAll(async () => {
    db = createPersistence();
    mails = new PrismaAutomaticMailRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await clean();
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
  const key = (occasion: string) => ({ message: 'coupon-ending' as const, accountId, occasion });
  const kept = async (target = market) =>
    (await run(() => mails.keptOf(target, 'coupon-ending', [accountId]), target)).get(accountId) ??
    [];
  /** As the send takes it: read, decide and write in one serializable unit. */
  const take = async (occasion: string) => {
    const done = await db.unitOfWork.run(
      market,
      async () => {
        const rows = (await mails.keptOf(market, 'coupon-ending', [accountId])).get(accountId);
        if (nextTake(rows ?? [], occasion, NOW) !== 'insert') return ok(false);
        return ok(await mails.insert(market, key(occasion), 'taken', NOW));
      },
      { isolation: 'serializable' },
    );
    return done.ok && done.value;
  };

  it('is taken by one of several runs at once, whichever occasion each has', async () => {
    const tries = await Promise.allSettled(['a', 'a', 'b', 'c'].map((occasion) => take(occasion)));
    const won = tries.filter((one) => one.status === 'fulfilled' && one.value);
    expect(won).toHaveLength(1);
    expect(await kept()).toHaveLength(1);
    expect(await kept(other)).toEqual([]);
  });

  it('settles and releases only a taken row, and tries only a full week again', async () => {
    await run(() => mails.insert(market, key('a'), 'taken', NOW));
    expect(await run(() => mails.insert(market, key('a'), 'taken', NOW))).toBe(false);
    expect(await run(() => mails.retry(market, key('a'), NOW))).toBe(false);
    await run(() => mails.settle(market, key('a'), 'weekly-limit'));
    await run(() => mails.release(market, key('a')));
    await run(() => mails.settle(market, key('a'), 'sent'));
    expect(await kept()).toEqual([{ occasion: 'a', state: 'weekly-limit', takenAt: NOW }]);
    const later = NOW.add({ hours: 24 });
    expect(await run(() => mails.retry(market, key('a'), later))).toBe(true);
    expect(await kept()).toEqual([{ occasion: 'a', state: 'taken', takenAt: later }]);
    await run(() => mails.release(market, key('a')));
    expect(await kept()).toEqual([]);
  });

  it('reads the messages switched on, and none without a row', async () => {
    const write = (message: string, isOn: boolean) =>
      sql.query(
        `INSERT INTO notifications.automatic_mail_switches
           (market_id, message, tenant_id, is_on, version, changed_at, changed_by_account_id)
         VALUES ($1, $2, $3, $4, 1, $5, $6)
         ON CONFLICT (market_id, message) DO UPDATE SET is_on = EXCLUDED.is_on`,
        [market.marketId, message, market.tenantId, isOn, NOW.toString(), accountId],
      );
    await write('welcome', true);
    await write('win-back', false);
    expect(await run(() => mails.switchedOn(market))).toEqual(new Set(['welcome']));
    await write('welcome', false);
    expect(await run(() => mails.switchedOn(market))).toEqual(new Set());
    await expect(write('birthday', true)).rejects.toMatchObject({ code: CHECK });
  });

  it('writes a switch over the version before it only, and counts by message and state', async () => {
    await sql.query(`DELETE FROM notifications.automatic_mail_switches WHERE market_id = $1`, [
      market.marketId,
    ]);
    const write = (isOn: boolean, version: number) =>
      run(() =>
        mails.writeSwitch(
          market,
          'win-back',
          { isOn, version },
          { changedAt: NOW, changedBy: accountId },
        ),
      );
    expect([await write(true, 2), await write(true, 1), await write(true, 1)]).toEqual([
      false,
      true,
      false,
    ]);
    expect([await write(false, 2), await write(true, 2)]).toEqual([true, false]);
    expect(await run(() => mails.switches(market))).toEqual(
      new Map([['win-back', { isOn: false, version: 2 }]]),
    );

    await clean();
    await run(() => mails.insert(market, key('a'), 'sent', NOW));
    await run(() => mails.insert(market, key('b'), 'sent', NOW));
    await run(() => mails.insert(market, key('c'), 'failed', NOW));
    await run(() => mails.insert(market, key('d'), 'sent', NOW.subtract({ hours: 1 })));
    expect(await run(() => mails.countsSince(market, NOW))).toEqual(
      new Map([['coupon-ending', { sent: 2, failed: 1 }]]),
    );
    expect(await run(() => mails.countsSince(other, NOW), other)).toEqual(new Map());
  });

  it('purges the oldest rows past the cutoff, of this Market', async () => {
    await clean();
    const old = NOW.subtract({ hours: 24 * 31 });
    await run(() => mails.insert(market, key('old-1'), 'sent', old));
    await run(() => mails.insert(market, key('old-2'), 'failed', old.add({ hours: 1 })));
    await run(() => mails.insert(market, key('new'), 'sent', NOW));
    const cutoff = NOW.subtract({ hours: 24 * 30 });
    const purge = (limit: number) => run(() => mails.purgeTakenBefore(market, cutoff, limit));
    expect(await purge(1)).toBe(1);
    expect((await kept()).map((row) => row.occasion).sort()).toEqual(['new', 'old-2']);
    expect(await purge(10)).toBe(1);
    expect(await purge(10)).toBe(0);
  });

  it('refuses a state and an occasion the application never writes', async () => {
    const write = (state: string, occasion: string) =>
      sql.query(
        `INSERT INTO notifications.automatic_mails
           (market_id, message, account_id, occasion, tenant_id, state, taken_at)
         VALUES ($1, 'welcome', $2, $3, $4, $5, $6)`,
        [market.marketId, accountId, occasion, market.tenantId, state, NOW.toString()],
      );
    await expect(write('opened', 'first')).rejects.toMatchObject({ code: CHECK });
    await expect(write('sent', 'a@b.example')).rejects.toMatchObject({ code: CHECK });
  });
});
