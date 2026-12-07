import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { BUYER_REPORTS_PER_DAY } from '../../src/modules/reviews/application/buyer-report-flow';
import { ReportReviewAsBuyer } from '../../src/modules/reviews/application/use-cases/report-review-as-buyer.use-case';
import type { ReviewsDependencies } from '../../src/modules/reviews/application/reviews-dependencies';
import { ConfigReviewsPolicy } from '../../src/modules/reviews/infrastructure/config-reviews-policy';
import { NO_TEAM_ACCOUNTS } from '../../src/modules/reviews/application/ports/reviews-settings-source';
import { PrismaReviewRepository } from '../../src/modules/reviews/infrastructure/prisma-review.repository';
import { PrismaReplyTemplateRepository } from '../../src/modules/reviews/infrastructure/prisma-reply-template.repository';
import { PrismaReviewPhotoRepository } from '../../src/modules/reviews/infrastructure/prisma-review-photo.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  FakeAffinity,
  FakeDeliveries,
  FakeNames,
  FakeOffers,
  FakeOverlap,
  FakeStepUp,
  MemoryReviewsSetting,
} from '../support/reviews-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { reviewsOutbox } from './reviews-outbox-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Reviews v2 phase 3 on the real tables, in both Market fixtures: a buyer's report waits until the
// Market's number of buyers has reported the review, then every waiting report opens together with
// one notice event, also when the deciding reports race; the daily limit rolls a report back; a
// moderator's dismissal closes waiting reports too. All rows are synthetic mock data made here.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('reviews buyer reports in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2020-03-02T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const customer = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'reviews-p3-customer-1',
    );

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: ReviewsDependencies;
  let affinity: FakeAffinity;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    affinity = new FakeAffinity();
    clock.set(Temporal.Instant.from(new Date().toISOString()));
    deps = {
      unitOfWork: db.unitOfWork,
      reviews: new PrismaReviewRepository(db.service),
      photos: new PrismaReviewPhotoRepository(db.service),
      templates: new PrismaReplyTemplateRepository(db.service),
      // The live settings are the settings module's (reviews v2 phase 0): reviews is on.
      settings: new MemoryReviewsSetting().status('on'),
      team: NO_TEAM_ACCOUNTS,
      outbox: reviewsOutbox(db, ids),
      policy: new ConfigReviewsPolicy(markets),
      ordering: new FakeDeliveries().facade(),
      catalog: new FakeOffers().facade(),
      names: new FakeNames(),
      affinity,
      overlap: new FakeOverlap(),
      stepUp: new FakeStepUp(),
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];

  /** A published review made straight in the table (mock data), returning its two ids. */
  async function publish(
    over: { productId?: Id<'Product'>; accountId?: Id<'Account'> | null; rating?: number } = {},
    publishedAt = new Date(),
  ): Promise<{ id: string; publicId: string; productId: Id<'Product'>; sellerId: Id<'Seller'> }> {
    const productId = over.productId ?? ids.next<'Product'>();
    const sellerId = ids.next<'Seller'>();
    const accountId = over.accountId === undefined ? ids.next<'Account'>() : over.accountId;
    const inserted = await rows(
      `INSERT INTO reviews.product_reviews
         (id, market_id, tenant_id, account_id, product_id, offer_id, seller_id, last_seller_order_id,
          rating, title, body, locale, anonymous, status, created_at, published_at, last_purchase_at)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, $8, 'Mock', 'Mock review text', 'en', false,
               'published', $9, $9, $9)
       RETURNING id, public_id`,
      [
        ids.next<'ProductReview'>(),
        market.marketId,
        accountId,
        productId,
        ids.next<'Offer'>(),
        sellerId,
        ids.next<'SellerOrder'>(),
        over.rating ?? 5,
        publishedAt,
      ],
    );
    return {
      id: inserted[0]!.id as string,
      publicId: inserted[0]!.public_id as string,
      productId,
      sellerId,
    };
  }
  const report = (accountId: Id<'Account'>, publicId: string, reasonCode = 'abusive') =>
    new ReportReviewAsBuyer(gate, deps).execute(customer(accountId), {
      reviewId: publicId,
      reasonCode,
    });
  const statusesOf = async (reviewId: string) =>
    (
      await rows('SELECT status FROM reviews.review_reports WHERE review_id = $1 ORDER BY status', [
        reviewId,
      ])
    ).map((r) => r.status);
  const noticesOf = async (reviewId: string) =>
    Number(
      (
        await rows(
          `SELECT count(*)::int AS n FROM reviews.outbox
            WHERE type = 'reviews.review-reported.v1' AND payload->>'reviewId' = $1`,
          [reviewId],
        )
      )[0]!.n,
    );

  it('keeps a first report waiting and opens both with the second buyer, with one notice', async () => {
    const review = await publish();
    expect(await report(ids.next<'Account'>(), review.publicId)).toEqual({
      ok: true,
      value: { reported: true },
    });
    expect(await statusesOf(review.id)).toEqual(['waiting']);
    expect(await noticesOf(review.id)).toBe(0);
    expect((await report(ids.next<'Account'>(), review.publicId, 'fake')).ok).toBe(true);
    expect(await statusesOf(review.id)).toEqual(['open', 'open']);
    expect(await noticesOf(review.id)).toBe(1);
    expect((await report(ids.next<'Account'>(), review.publicId)).ok).toBe(true);
    expect(await statusesOf(review.id)).toEqual(['open', 'open', 'open']);
    expect(await noticesOf(review.id)).toBe(1);
    const left = await rows('SELECT status FROM reviews.product_reviews WHERE id = $1', [
      review.id,
    ]);
    expect(left[0]!.status).toBe('published');
  });

  it('crosses the number once when the deciding reports race', async () => {
    const review = await publish();
    await Promise.all(
      Array.from({ length: 4 }, () => report(ids.next<'Account'>(), review.publicId)),
    );
    expect(await statusesOf(review.id)).toEqual(['open', 'open', 'open', 'open']);
    expect(await noticesOf(review.id)).toBe(1);
  });

  it('rolls a report back when it is over the daily limit', async () => {
    const reporter = ids.next<'Account'>();
    const reviews = [];
    for (let i = 0; i < BUYER_REPORTS_PER_DAY + 1; i += 1) reviews.push(await publish());
    for (let i = 0; i < BUYER_REPORTS_PER_DAY; i += 1) {
      expect((await report(reporter, reviews[i]!.publicId)).ok).toBe(true);
    }
    expect(await report(reporter, reviews[BUYER_REPORTS_PER_DAY]!.publicId)).toMatchObject({
      ok: false,
      error: { code: 'reviews.rate-limited' },
    });
    expect(await statusesOf(reviews[BUYER_REPORTS_PER_DAY]!.id)).toEqual([]);
  });

  it('closes waiting reports with the open ones when a moderator dismisses them', async () => {
    const review = await publish();
    await report(ids.next<'Account'>(), review.publicId);
    const changed = await deps.unitOfWork.run(market, async () => ({
      ok: true as const,
      value: await deps.reviews.closeOpenReports(
        market,
        review.id as Id<'ProductReview'>,
        'dismissed',
      ),
    }));
    expect(changed).toEqual({ ok: true, value: 1 });
    expect(await statusesOf(review.id)).toEqual(['dismissed']);
  });

  it('refuses a status outside the list (CHECK)', async () => {
    const review = await publish();
    await expect(
      owner.query(
        `INSERT INTO reviews.review_reports (id, market_id, tenant_id, review_id, reporter_account_id, reason_code, status, created_at)
         VALUES ($1, $2, 'default', $3, $4, 'abusive', 'pending', now())`,
        [ids.next<'ReviewReport'>(), market.marketId, review.id, ids.next<'Account'>()],
      ),
    ).rejects.toThrow(/review_reports_status_check/);
  });
});
