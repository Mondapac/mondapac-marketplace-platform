import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaReviewHelpfulNoticeRepository } from '../../src/modules/notifications/infrastructure/prisma-review-helpful-notice.repository';
import { PrismaReviewRepository } from '../../src/modules/reviews/infrastructure/prisma-review.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Reviews v2 phase 5b on PostgreSQL, for both Market fixtures: reviews' read of the published
// reviews voted helpful lately (by vote time, in id order, an author only), and notifications'
// record of the helpful count each buyer was told (once per count and week, as the application
// role, with only the granted columns). Votes sit in 2031 so no other file's votes are read.

const VOTED = Temporal.Instant.from('2031-04-01T12:00:00Z');
const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);

describe.each(TEST_MARKETS)('"your review helped" in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(Temporal.Instant.from('2026-12-06T22:00:00Z')));
  let db: Persistence;
  let owner: Client;
  let sql: Client;
  let reviews: PrismaReviewRepository;
  let helpful: PrismaReviewHelpfulNoticeRepository;

  beforeAll(async () => {
    db = createPersistence();
    reviews = new PrismaReviewRepository(db.service);
    helpful = new PrismaReviewHelpfulNoticeRepository(db.service);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    sql = new Client({ connectionString: testDatabaseUrl() });
    await owner.connect();
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
    await sql.end();
  });

  const unit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  /** A published review made straight in the table (mock data). */
  async function publish(
    target: MarketContext,
    over: { accountId?: Id<'Account'> | null; status?: string } = {},
  ) {
    const id = ids.next<'ProductReview'>();
    const productId = ids.next<'Product'>();
    const accountId = over.accountId === undefined ? ids.next<'Account'>() : over.accountId;
    const status = over.status ?? 'published';
    await owner.query(
      `INSERT INTO reviews.product_reviews
         (id, market_id, tenant_id, account_id, product_id, offer_id, seller_id, last_seller_order_id,
          rating, title, body, locale, anonymous, status, created_at, published_at, last_purchase_at)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, 5, 'Mock', 'Mock review text', 'en', false,
               $8, now(), CASE WHEN $8 = 'published' THEN now() END, now())`,
      [
        id,
        target.marketId,
        accountId,
        productId,
        ids.next<'Offer'>(),
        ids.next<'Seller'>(),
        accountId === null ? null : ids.next<'SellerOrder'>(),
        status,
      ],
    );
    return { id, productId, accountId };
  }
  const vote = (target: MarketContext, reviewId: string, at: Temporal.Instant) =>
    owner.query(
      `INSERT INTO reviews.helpful_votes (market_id, tenant_id, review_id, account_id, created_at)
       VALUES ($1, 'default', $2, $3, $4)`,
      [target.marketId, reviewId, ids.next<'Account'>(), date(at)],
    );
  const recent = (
    since: Temporal.Instant,
    after: Id<'ProductReview'> | null = null,
    limit = 50,
    target = market,
  ) => unit(target, () => reviews.recentlyHelpfulReviews(target, { since, after, limit }));

  it('reads the published reviews with an author voted on since the instant, by id', async () => {
    const twice = await publish(market);
    const once = await publish(market);
    const old = await publish(market);
    const held = await publish(market, { status: 'held' });
    const detached = await publish(market, { accountId: null });
    const elsewhere = await publish(other);
    await vote(market, twice.id, VOTED);
    await vote(market, twice.id, VOTED.add({ hours: 1 }));
    await vote(market, once.id, VOTED.add({ hours: 2 }));
    await vote(market, old.id, VOTED.subtract({ hours: 24 * 30 }));
    await vote(market, held.id, VOTED);
    await vote(market, detached.id, VOTED);
    await vote(other, elsewhere.id, VOTED);

    // The other Market's run of this file votes in this Market too: only this test's reviews.
    const mine = new Set<string>([twice, once, old, held, detached].map((r) => r.id));
    const read = (await recent(VOTED.subtract({ hours: 1 }))).filter((r) => mine.has(r.reviewId));
    const expected = [twice, once]
      .map((r) => ({
        reviewId: r.id,
        productId: r.productId,
        accountId: r.accountId,
        helpfulCount: r === twice ? 2 : 1,
      }))
      .sort((a, b) => (a.reviewId < b.reviewId ? -1 : 1));
    expect(read).toEqual(expected);
    // An older vote still counts in the total of a review voted on lately.
    await vote(market, once.id, VOTED.subtract({ hours: 24 * 30 }));
    expect(
      (await recent(VOTED.subtract({ hours: 1 }))).find((r) => r.reviewId === once.id),
    ).toMatchObject({ helpfulCount: 2 });
    // Pages in id order after the cursor.
    const all = await recent(VOTED.subtract({ hours: 1 }));
    const first = await recent(VOTED.subtract({ hours: 1 }), null, 1);
    expect(first).toEqual([all[0]]);
    expect(await recent(VOTED.subtract({ hours: 1 }), first[0]!.reviewId, 1)).toEqual([all[1]]);
  });

  it('records what the buyer was told once per count and week, per Market', async () => {
    const reviewId = ids.next<'ProductReview'>();
    const at = VOTED;
    const weekAgo = at.subtract({ hours: 24 * 7 });
    expect(await unit(market, () => helpful.notified(market, [reviewId]))).toEqual(new Map());
    expect(await unit(market, () => helpful.record(market, reviewId, 2, at, weekAgo))).toBe(true);
    expect(await unit(market, () => helpful.notified(market, [reviewId]))).toEqual(
      new Map([[reviewId, { count: 2, at }]]),
    );
    // Within the week, or not a larger count: not again.
    const later = at.add({ hours: 24 });
    expect(
      await unit(market, () =>
        helpful.record(market, reviewId, 3, later, later.subtract({ hours: 24 * 7 })),
      ),
    ).toBe(false);
    const nextWeek = at.add({ hours: 24 * 7 });
    expect(
      await unit(market, () =>
        helpful.record(market, reviewId, 2, nextWeek, nextWeek.subtract({ hours: 24 * 7 })),
      ),
    ).toBe(false);
    expect(
      await unit(market, () =>
        helpful.record(market, reviewId, 4, nextWeek, nextWeek.subtract({ hours: 24 * 7 })),
      ),
    ).toBe(true);
    expect(await unit(market, () => helpful.notified(market, [reviewId]))).toEqual(
      new Map([[reviewId, { count: 4, at: nextWeek }]]),
    );
    // Another Market's record is its own.
    expect(await unit(other, () => helpful.notified(other, [reviewId]))).toEqual(new Map());
  });

  it('lets the application role change only the count and its instant', async () => {
    const reviewId = ids.next<'ProductReview'>();
    await unit(market, () =>
      helpful.record(market, reviewId, 1, VOTED, VOTED.subtract({ hours: 24 * 7 })),
    );
    await expect(
      sql.query(
        `UPDATE notifications.review_helpful_notices SET tenant_id = 'other' WHERE review_id = $1`,
        [reviewId],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      sql.query(`DELETE FROM notifications.review_helpful_notices WHERE review_id = $1`, [
        reviewId,
      ]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      owner.query(
        `UPDATE notifications.review_helpful_notices SET notified_count = 0 WHERE review_id = $1`,
        [reviewId],
      ),
    ).rejects.toThrow(/review_helpful_notices_count_check/);
  });
});
