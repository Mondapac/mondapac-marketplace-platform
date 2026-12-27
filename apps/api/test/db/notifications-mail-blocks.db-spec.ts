import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { MailBlockEvent } from '../../src/modules/notifications/application/ports/mail-block.repository';
import { HmacMailAddressMarks } from '../../src/modules/notifications/infrastructure/hmac-mail-address-marks';
import { PrismaMailBlockRepository } from '../../src/modules/notifications/infrastructure/prisma-mail-block.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Connections PR 9 on PostgreSQL, as the application role, for both Market fixtures: the blocked
// addresses under repeated, late and simultaneous events, the release, the retention and the checks of
// the table. Every test has an address of its own; the clock sits in 2032, in this file only.

const NOW = Temporal.Instant.from('2032-03-01T02:00:00Z');
const hours = (n: number) => NOW.add({ hours: n });

describe.each(TEST_MARKETS)('blocked mail addresses in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));
  const marks = new HmacMailAddressMarks({
    keys: { 1: 'a'.repeat(43), 2: 'b'.repeat(43) },
    currentVersion: 2,
  });
  const older = new HmacMailAddressMarks({ keys: { 1: 'a'.repeat(43) }, currentVersion: 1 });
  const ADMIN = ids.next<'Account'>();
  let db: Persistence;
  let blocks: PrismaMailBlockRepository;
  let sql: Client;
  let address: string;

  beforeAll(async () => {
    db = createPersistence();
    blocks = new PrismaMailBlockRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    address = `${ids.next()}@example.test`;
  });

  const unit = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const done = await db.unitOfWork.run<T, never>(target, async () => ok(await work()));
    if (!done.ok) throw new Error('refused');
    return done.value;
  };
  const record = (at: number, change: Partial<MailBlockEvent> = {}, target = market) =>
    unit(
      () =>
        blocks.record(target, {
          id: ids.next<'MailBlock'>(),
          mark: marks.current(target, address)!,
          reason: 'bounce',
          eventAt: hours(at),
          sentAt: hours(at - 1),
          now: hours(at),
          ...change,
        }),
      target,
    );
  const open = (target = market) =>
    unit(() => blocks.open(target, marks.all(target, address)), target);
  const release = (at: number) =>
    unit(() => blocks.release(market, marks.all(market, address), ADMIN, hours(at)));

  it('keeps the newest event, whatever order they come in, and each reason and Market apart', async () => {
    expect(await record(5)).toBe(true);
    expect(await record(5)).toBe(false);
    expect(await record(3)).toBe(false);
    expect(await record(8)).toBe(true);
    expect(await open()).toEqual([{ reason: 'bounce', lastEventAt: hours(8) }]);
    expect(await record(6, { reason: 'complaint' })).toBe(true);
    expect((await open()).map(({ reason }) => reason).sort()).toEqual(['bounce', 'complaint']);
    expect(await open(other)).toEqual([]);
  });

  it('has one row after several first events at once', async () => {
    const done = await Promise.allSettled([1, 2, 3, 4, 5, 6].map((n) => record(n)));
    expect(done.filter(({ status }) => status === 'rejected')).toEqual([]);
    expect(await open()).toEqual([{ reason: 'bounce', lastEventAt: hours(6) }]);
  });

  it('stays released after an event of an older mail, and is blocked again by a new one', async () => {
    await record(5);
    await record(5, { reason: 'complaint' });
    expect(await release(10)).toBe(2);
    expect(await release(10)).toBe(0);
    expect(await open()).toEqual([]);
    // The same message again, and a later event of a mail that left before the release.
    expect(await record(5)).toBe(false);
    expect(await record(12, { sentAt: hours(9) })).toBe(false);
    expect(await open()).toEqual([]);
    expect(await record(12, { sentAt: hours(11) })).toBe(true);
    expect(await open()).toEqual([{ reason: 'bounce', lastEventAt: hours(12) }]);
  });

  it('finds and releases a block made with an older key', async () => {
    await record(1, { mark: older.current(market, address)! });
    expect(await open()).toHaveLength(1);
    expect(await release(2)).toBe(1);
  });

  it('releases also when the clock of this server is behind the event', async () => {
    await record(5);
    expect(await release(4)).toBe(1);
  });

  it('purges what ended, in batches, and keeps an open complaint until its own time', async () => {
    // Long before every other row, also those the first Market's run left in the second.
    const old = code === TEST_MARKETS[0] ? -10_000 : -20_000;
    const purge = (complaints: number, limit = 100) =>
      unit(() =>
        blocks.purge(
          market,
          { endedBefore: hours(old + 10), complaintsBefore: hours(old + complaints) },
          limit,
        ),
      );
    await record(old + 9);
    await record(old + 9, { reason: 'complaint' });
    await record(old + 9, {}, other);
    expect(await purge(4)).toBe(1);
    expect(await open()).toEqual([{ reason: 'complaint', lastEventAt: hours(old + 9) }]);
    expect(await open(other)).toHaveLength(1);
    await release(old + 9);
    expect(await purge(4)).toBe(1);
    await record(old + 3, { reason: 'complaint' });
    await record(old + 9);
    expect(await purge(4, 1)).toBe(1);
    expect(await purge(4, 1)).toBe(1);
    await record(old + 10);
    expect(await purge(4)).toBe(0);
    expect(await open()).toEqual([{ reason: 'bounce', lastEventAt: hours(old + 10) }]);
  });

  it('remembers a release of an old complaint, so a late event of an older mail changes nothing', async () => {
    const old = code === TEST_MARKETS[0] ? -30_000 : -40_000;
    await record(old, { reason: 'complaint' });
    await release(old + 100);
    const before = { endedBefore: hours(old + 50), complaintsBefore: hours(old + 50) };
    expect(await unit(() => blocks.purge(market, before, 100))).toBe(0);
    expect(await record(old + 60, { reason: 'complaint', sentAt: hours(old + 1) })).toBe(false);
    expect(await open()).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['mail_blocks_market_id_check', { market_id: 'a' }],
    ['mail_blocks_tenant_id_check', { tenant_id: '' }],
    ['mail_blocks_key_version_check', { key_version: 4 }],
    ['mail_blocks_address_mark_check', { address_mark: Buffer.alloc(31) }],
    ['mail_blocks_reason_check', { reason: 'spam' }],
    ['mail_blocks_released_by_account_id_check', { released_at: '2032-04-01T00:00:00Z' }],
    [
      'mail_blocks_released_at_check',
      { released_at: '2031-01-01T00:00:00Z', released_by_account_id: ids.next() },
    ],
  ])('is refused by %s', async (constraint, change) => {
    const row: Record<string, unknown> = {
      market_id: code,
      id: ids.next(),
      tenant_id: 'default',
      key_version: 1,
      address_mark: Buffer.alloc(32, 7),
      reason: 'bounce',
      last_event_at: NOW.toString(),
      created_at: NOW.toString(),
      ...change,
    };
    const names = Object.keys(row);
    const places = names.map((_, index) => `$${index + 1}`).join(', ');
    await expect(
      sql.query(
        `INSERT INTO notifications.mail_blocks (${names.join(', ')}) VALUES (${places})`,
        Object.values(row),
      ),
    ).rejects.toMatchObject({ constraint });
  });

  it('holds no address', async () => {
    await record(1);
    const { rows } = await sql.query<{ row: string }>(
      `SELECT to_jsonb(b)::text AS row FROM notifications.mail_blocks b WHERE market_id = $1`,
      [code],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('@');
    expect(JSON.stringify(rows)).not.toContain(address.slice(0, 36));
  });
});
