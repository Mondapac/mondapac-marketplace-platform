import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaReviewRequestRepository } from '../../src/modules/notifications/infrastructure/prisma-review-request.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Reviews v2 phase 5 on PostgreSQL, as the application role, for both Market fixtures: the record
// of delivered seller orders for the "How was your order?" mail. A seller order is kept once; the
// due read pages by `(delivered_at, seller_order_id)`, skips a taken stage and another Market's
// rows; a stage is taken once; the purge deletes by delivery age. Deliveries sit in 2031 so no
// other file's rows fall in the window.

const NOW = Temporal.Instant.from('2031-03-01T12:00:00Z');

describe.each(TEST_MARKETS)('review requests in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-06T18:00:00Z')));
  let db: Persistence;
  let requests: PrismaReviewRequestRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    requests = new PrismaReviewRequestRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(async () => {
    await sql.query(
      `DELETE FROM notifications.review_requests WHERE delivered_at > '2031-01-01' AND delivered_at < '2032-01-01'`,
    );
  });

  const unit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const deliveredHoursAgo = (hours: number, accountId = ids.next<'Account'>()) => ({
    sellerOrderId: ids.next<'SellerOrder'>(),
    accountId,
    deliveredAt: NOW.subtract({ hours }),
  });
  const due = (
    target: MarketContext,
    stage: 1 | 2,
    extra: Partial<Parameters<typeof requests.due>[1]> = {},
  ) =>
    unit(target, () =>
      requests.due(target, {
        stage,
        deliveredFrom: NOW.subtract({ hours: 120 }),
        deliveredTo: NOW.subtract({ hours: 48 }),
        after: null,
        limit: 50,
        ...extra,
      }),
    );

  it('keeps a seller order once, and reads the due ones of this Market in order', async () => {
    const older = deliveredHoursAgo(100);
    const newer = deliveredHoursAgo(50);
    const fresh = deliveredHoursAgo(10);
    const stale = deliveredHoursAgo(130);
    for (const request of [newer, older, fresh, stale]) {
      expect(await unit(market, () => requests.record(market, request, NOW))).toBe(true);
    }
    expect(await unit(market, () => requests.record(market, older, NOW))).toBe(false);
    await unit(other, () => requests.record(other, deliveredHoursAgo(60), NOW));

    expect(await due(market, 1)).toEqual([older, newer]);
    expect(await due(market, 1, { limit: 1 })).toEqual([older]);
    expect(await due(market, 1, { after: older })).toEqual([newer]);
    expect(await due(market, 1, { accountIds: [newer.accountId] })).toEqual([newer]);
    expect(await due(market, 1, { accountIds: [] as Id<'Account'>[] })).toEqual([]);
  });

  it('takes each stage once, and a taken stage is no longer due', async () => {
    const request = deliveredHoursAgo(60);
    await unit(market, () => requests.record(market, request, NOW));
    expect(await unit(market, () => requests.take(market, request.sellerOrderId, 1, NOW))).toBe(
      true,
    );
    expect(await unit(market, () => requests.take(market, request.sellerOrderId, 1, NOW))).toBe(
      false,
    );
    expect(await due(market, 1)).toEqual([]);
    expect(await due(market, 2)).toEqual([request]);
    expect(await unit(market, () => requests.take(market, request.sellerOrderId, 2, NOW))).toBe(
      true,
    );
    expect(await due(market, 2)).toEqual([]);
    // Another Market cannot take it.
    expect(await unit(other, () => requests.take(other, request.sellerOrderId, 2, NOW))).toBe(
      false,
    );
  });

  it('purges by delivery age, a batch at a time, only in this Market', async () => {
    const old1 = deliveredHoursAgo(24 * 40);
    const old2 = deliveredHoursAgo(24 * 35);
    const kept = deliveredHoursAgo(24 * 5);
    for (const request of [old1, old2, kept]) {
      await unit(market, () => requests.record(market, request, NOW));
    }
    const theirs = deliveredHoursAgo(24 * 40);
    await unit(other, () => requests.record(other, theirs, NOW));
    const cutoff = NOW.subtract({ hours: 24 * 30 });
    expect(await unit(market, () => requests.purgeDeliveredBefore(market, cutoff, 1))).toBe(1);
    expect(await unit(market, () => requests.purgeDeliveredBefore(market, cutoff, 10))).toBe(1);
    expect(await unit(market, () => requests.purgeDeliveredBefore(market, cutoff, 10))).toBe(0);
    const left = await sql.query(
      `SELECT market_id FROM notifications.review_requests WHERE delivered_at > '2031-01-01' AND delivered_at < '2032-01-01' ORDER BY market_id`,
    );
    expect(left.rows.map((row: { market_id: string }) => row.market_id).sort()).toEqual(
      [market.marketId, other.marketId].sort(),
    );
  });
});
