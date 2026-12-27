import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  giveMarketingMailSlotBack,
  takeMarketingMailSlot,
  type MarketingLimitDependencies,
} from '../../src/modules/notifications/application/marketing-mail-limits-flow';
import { PrismaMarketingMailSlotRepository } from '../../src/modules/notifications/infrastructure/prisma-marketing-mail-slot.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { NEVER_QUIET } from '../support/marketing-mail-fakes';
import { testDatabaseUrl } from './test-database';

// Marketing plan PR 5.3 on PostgreSQL, as the application role, for both Market fixtures: two
// marketing mails a week for one customer, also when several jobs mail them at once; a slot given
// back; the retention; and the checks of the table. The clock sits in 2031, in this file only.

const NOW = Temporal.Instant.from('2031-03-01T02:00:00Z');

const WEEK = { perWindow: 2, windowDays: 7, quiet: NEVER_QUIET };

describe.each(TEST_MARKETS)('marketing mail slots in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));
  let db: Persistence;
  let slots: PrismaMarketingMailSlotRepository;
  let sql: Client;
  let account: Id<'Account'>;

  beforeAll(async () => {
    db = createPersistence();
    slots = new PrismaMarketingMailSlotRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.query(
      `DELETE FROM notifications.marketing_mail_slots WHERE latest_at > '2030-01-01'`,
    );
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    account = ids.next<'Account'>();
  });

  const depsAt = (at: Temporal.Instant) =>
    ({
      unitOfWork: db.unitOfWork,
      slots,
      clock: new FixedClock(at),
    }) as unknown as MarketingLimitDependencies;
  const take = (at: Temporal.Instant, target: MarketContext = market) =>
    takeMarketingMailSlot(depsAt(at), testCallContext(target, 'system'), account, WEEK);
  const purge = async (cutoff: Temporal.Instant, limit: number) => {
    const done = await db.unitOfWork.run(market, async () =>
      ok(await slots.purgeLatestBefore(market, cutoff, limit)),
    );
    return done.ok ? done.value : null;
  };

  it('takes two in seven days, counts each Market apart and a third a week after the first', async () => {
    expect(await take(NOW)).toEqual(NOW);
    expect(await take(NOW.add({ hours: 24 }))).not.toBeNull();
    expect(await take(NOW.add({ hours: 25 }))).toBeNull();
    expect(await take(NOW.add({ hours: 25 }), other)).not.toBeNull();
    expect(await take(NOW.add({ hours: 7 * 24 }))).not.toBeNull();
  });

  it('gives two of the mails of several jobs at once, first row and later ones', async () => {
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, (_, n) => take(NOW.add({ seconds: n }))),
    );
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toEqual([]);
    const won = attempts.filter((a) => a.status === 'fulfilled' && a.value !== null);
    expect(won).toHaveLength(2);
    const row = await sql.query<{ version: number }>(
      `SELECT version FROM notifications.marketing_mail_slots WHERE market_id = $1 AND account_id = $2`,
      [code, account],
    );
    expect(row.rows[0]!.version).toBe(won.length);
  });

  it('gives back one mail and keeps the other; the last one takes the row with it', async () => {
    const first = (await take(NOW))!;
    const second = (await take(NOW.add({ hours: 1 })))!;
    const giveBack = (at: Temporal.Instant) =>
      giveMarketingMailSlotBack(depsAt(NOW), testCallContext(market, 'system'), account, at);
    await giveBack(first);
    const kept = await db.unitOfWork.run(market, async () => ok(await slots.find(market, account)));
    expect(kept).toEqual(ok({ previous: null, latest: second, version: 3 }));
    await giveBack(second);
    const gone = await db.unitOfWork.run(market, async () => ok(await slots.find(market, account)));
    expect(gone).toEqual(ok(null));
  });

  it('purges this Market’s old rows only, up to the limit', async () => {
    const old = Temporal.Instant.from('2030-02-01T00:00:00Z');
    await take(old);
    await take(old, other);
    account = ids.next<'Account'>();
    await take(old.add({ hours: 1 }));
    account = ids.next<'Account'>();
    await take(old.add({ hours: 48 }));
    const cutoff = old.add({ hours: 24 });
    // Rows other files keep are older than none of these: their clocks sit elsewhere.
    expect(await purge(cutoff, 1)).toBe(1);
    expect(await purge(cutoff, 10)).toBe(1);
    expect(await purge(cutoff, 10)).toBe(0);
    const left = await sql.query<{ market_id: string }>(
      `SELECT market_id FROM notifications.marketing_mail_slots WHERE latest_at = $1`,
      [old.toString()],
    );
    expect(left.rows.map((row) => row.market_id)).toEqual([other.marketId]);
    await sql.query(`DELETE FROM notifications.marketing_mail_slots WHERE latest_at = $1`, [
      old.toString(),
    ]);
  });

  it('refuses a row whose instants are the wrong way round', async () => {
    await expect(
      sql.query(
        `INSERT INTO notifications.marketing_mail_slots
           (market_id, account_id, tenant_id, previous_at, latest_at, version)
         VALUES ($1, $2, 'default', '2031-01-02', '2031-01-01', 1)`,
        [code, account],
      ),
    ).rejects.toMatchObject({ constraint: 'marketing_mail_slots_order_check' });
  });
});
