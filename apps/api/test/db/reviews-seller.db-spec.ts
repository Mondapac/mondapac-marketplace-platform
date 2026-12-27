import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { ReviewsDependencies } from '../../src/modules/reviews/application/reviews-dependencies';
import { moderateReview } from '../../src/modules/reviews/application/moderation-flow';
import { ViewSellerReviewStats } from '../../src/modules/reviews/application/use-cases/view-seller-review-stats.use-case';
import { ListReplyTemplates } from '../../src/modules/reviews/application/use-cases/list-reply-templates.use-case';
import { CreateReplyTemplate } from '../../src/modules/reviews/application/use-cases/create-reply-template.use-case';
import { EditReplyTemplate } from '../../src/modules/reviews/application/use-cases/edit-reply-template.use-case';
import { DeleteReplyTemplate } from '../../src/modules/reviews/application/use-cases/delete-reply-template.use-case';
import { EditReviewReply } from '../../src/modules/reviews/application/use-cases/edit-review-reply.use-case';
import { ListSellerReviews } from '../../src/modules/reviews/application/use-cases/list-seller-reviews.use-case';
import { ReplyToReview } from '../../src/modules/reviews/application/use-cases/reply-to-review.use-case';
import { ReportReview } from '../../src/modules/reviews/application/use-cases/report-review.use-case';
import { MODERATOR_ACTIONS } from '../../src/modules/reviews/domain/moderation';
import { ConfigReviewsPolicy } from '../../src/modules/reviews/infrastructure/config-reviews-policy';
import { NO_TEAM_ACCOUNTS } from '../../src/modules/reviews/application/ports/reviews-settings-source';
import { PrismaReviewRepository } from '../../src/modules/reviews/infrastructure/prisma-review.repository';
import { PrismaReplyTemplateRepository } from '../../src/modules/reviews/infrastructure/prisma-reply-template.repository';
import { PrismaReviewPhotoRepository } from '../../src/modules/reviews/infrastructure/prisma-review-photo.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  FakeAffinity,
  FakeDeliveries,
  FakeNames,
  FakeOverlap,
  FakeOffers,
  FakeStepUp,
  MemoryReviewsSetting,
} from '../support/reviews-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { reviewsOutbox } from './reviews-outbox-support';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The seller's side of reviews on the real stores (package 4), in both Market fixtures: the shop
// lists only its own published reviews, one reply per review even when two requests race, an edit
// keeps the row, a repeated report is one row, and the buyer never appears in what the shop reads.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('seller reviews in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2026-11-01T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const seller = ids.next<'Seller'>();
  const otherSeller = ids.next<'Seller'>();
  const member = ids.next<'Account'>();
  const buyer = ids.next<'Account'>();
  const sellerCtx = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: member,
      sessionId: ids.next<'Session'>(),
      sellerId: seller,
    }),
    'reviews-seller-db-1',
  );
  const adminCtx = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'reviews-seller-db-2',
  );

  let db: Persistence;
  let owner: Client;
  let deps: ReviewsDependencies;

  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];

  const insertReview = async (sellerId: Id<'Seller'>, status = 'published') => {
    const id = ids.next<'ProductReview'>();
    await owner.query(
      `INSERT INTO reviews.product_reviews
         (id, market_id, tenant_id, account_id, product_id, offer_id, seller_id, last_seller_order_id,
          rating, title, body, locale, anonymous, status, created_at, published_at, last_purchase_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 2, 'Meh', 'Slow delivery', 'en', false, $9, now(), now(), now())`,
      [
        id,
        market.marketId,
        market.tenantId,
        buyer,
        ids.next<'Product'>(),
        ids.next<'Offer'>(),
        sellerId,
        ids.next<'SellerOrder'>(),
        status,
      ],
    );
    return id;
  };

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      reviews: new PrismaReviewRepository(db.service),
      photos: new PrismaReviewPhotoRepository(db.service),
      templates: new PrismaReplyTemplateRepository(db.service),
      // The live settings are the settings module's (reviews v2 phase 0): reviews is on.
      settings: new MemoryReviewsSetting().status('on'),
      team: NO_TEAM_ACCOUNTS,
      policy: new ConfigReviewsPolicy(markets),
      ordering: new FakeDeliveries().facade(),
      catalog: new FakeOffers().facade(),
      names: new FakeNames(),
      affinity: new FakeAffinity(),
      audit: { record: () => Promise.resolve() },
      outbox: reviewsOutbox(db, ids),
      overlap: new FakeOverlap(),
      stepUp: new FakeStepUp(),
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
  });

  it("lists only the shop's published reviews and never carries the buyer", async () => {
    const mine = await insertReview(seller);
    await insertReview(otherSeller);
    await insertReview(seller, 'held');
    const result = await new ListSellerReviews(gate, deps).execute(sellerCtx, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items.map((r) => r.id)).toContain(mine);
    expect(result.value.items.every((r) => r.orderRef !== null)).toBe(true);
    expect(JSON.stringify(result.value)).not.toContain(buyer);
  });

  it('keeps one reply per review when two requests race, and edits it in place', async () => {
    const review = await insertReview(seller);
    const write = () =>
      new ReplyToReview(gate, deps).execute(sellerCtx, {
        reviewId: review,
        body: 'Sorry about that',
      });
    const [a, b] = await Promise.all([write(), write()]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const lost = a.ok ? b : a;
    expect(lost.ok ? null : lost.error.code).toBe('reviews.already-replied');
    const edited = await new EditReviewReply(gate, deps).execute(sellerCtx, {
      reviewId: review,
      body: 'We will make it right',
    });
    expect(edited.ok && edited.value.reply?.body).toBe('We will make it right');
    const stored = await rows(
      'SELECT body, edited_at FROM reviews.review_replies WHERE review_id = $1',
      [review],
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]!.body).toBe('We will make it right');
    expect(stored[0]!.edited_at).not.toBeNull();
  });

  it('records one open report per member and leaves the review published', async () => {
    const review = await insertReview(seller);
    const report = () =>
      new ReportReview(gate, deps).execute(sellerCtx, { reviewId: review, reasonCode: 'abusive' });
    expect((await report()).ok).toBe(true);
    expect((await report()).ok).toBe(true);
    const reports = await rows(
      'SELECT status, reporter_account_id FROM reviews.review_reports WHERE review_id = $1',
      [review],
    );
    expect(reports).toEqual([{ status: 'open', reporter_account_id: member }]);
    const status = (
      await rows('SELECT status FROM reviews.product_reviews WHERE id = $1', [review])
    )[0]!.status;
    expect(status).toBe('published');
    // One report, one event in the outbox, in the unit of the report; the repeat adds none.
    const events = await rows(
      "SELECT type, payload FROM reviews.outbox WHERE payload ->> 'reviewId' = $1",
      [review],
    );
    expect(events.map((event) => event.type)).toEqual(['reviews.review-reported.v1']);
    expect(Object.keys(events[0]!.payload as object).sort()).toEqual(['reportId', 'reviewId']);
  });

  it('hides a review about illness that the shop disputes until a person has checked it', async () => {
    const report = (reviewId: string, reasonCode: string) =>
      new ReportReview(gate, deps).execute(sellerCtx, { reviewId, reasonCode });
    const review = await insertReview(seller);
    await owner.query('UPDATE reviews.product_reviews SET body = $2 WHERE id = $1', [
      review,
      code === 'AU' ? 'It made me sick' : 'It zzsick me',
    ]);
    const stored = async () =>
      (
        await rows(
          `SELECT r.status, r.check_due_at, p.reason_code, p.status AS report_status
             FROM reviews.product_reviews r JOIN reviews.review_reports p ON p.review_id = r.id
            WHERE r.id = $1`,
          [review],
        )
      )[0]!;
    // An earlier report of the same member does not stand in the way of the dispute.
    expect(await report(review, 'abusive')).toEqual(ok({ reported: true, hidden: false }));
    expect(await stored()).toMatchObject({ status: 'published', check_due_at: null });
    const answers = await Promise.all([
      report(review, 'illness-disputed'),
      report(review, 'illness-disputed'),
    ]);
    expect(answers).toEqual([
      ok({ reported: true, hidden: true }),
      ok({ reported: true, hidden: true }),
    ]);
    expect(await stored()).toMatchObject({
      status: 'held',
      check_due_at: new Date(clock.now().add({ hours: 48 }).epochMilliseconds),
      reason_code: 'illness-disputed',
      report_status: 'open',
    });
    const holds = `SELECT count(*)::int AS n FROM reviews.moderation_actions
                    WHERE review_id = $1 AND reason_code = 'illness-disputed'`;
    expect((await rows(holds, [review]))[0]).toEqual({ n: 1 });

    const moderate = (action: string, reasonCode: string) =>
      moderateReview(deps, adminCtx, { reviewId: review, action, reasonCode }, MODERATOR_ACTIONS);
    // The log is read by time, and the hold came first.
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    expect((await moderate('publish', 'checked-ok')).ok).toBe(true);
    expect(await stored()).toMatchObject({
      status: 'published',
      check_due_at: null,
      report_status: 'dismissed',
    });
    expect(await report(review, 'illness-disputed')).toEqual(ok({ reported: true, hidden: false }));
    expect(await stored()).toMatchObject({ status: 'published', check_due_at: null });
  });

  it("holds the daily limit of a shop's disputes when they are sent at once", async () => {
    const shop = ids.next<'Seller'>();
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: member,
        sessionId: ids.next<'Session'>(),
        sellerId: shop,
      }),
      'reviews-seller-db-3',
    );
    const limit = markets.get(market.marketId).reviews!.maxDisputedHoldsPerSellerPerDay;
    const reviews: Id<'ProductReview'>[] = [];
    for (let i = 0; i <= limit; i += 1) reviews.push(await insertReview(shop));
    await owner.query('UPDATE reviews.product_reviews SET body = $2 WHERE seller_id = $1', [
      shop,
      code === 'AU' ? 'It made me sick' : 'It zzsick me',
    ]);
    const answers = await Promise.all(
      reviews.map((reviewId) =>
        new ReportReview(gate, deps).execute(context, { reviewId, reasonCode: 'illness-disputed' }),
      ),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    const held = `SELECT count(*)::int AS n FROM reviews.product_reviews
                   WHERE seller_id = $1 AND status = 'held'`;
    expect((await rows(held, [shop]))[0]).toEqual({ n: limit });
  });

  it('keeps a time to check by on a held review only', async () => {
    const review = await insertReview(seller);
    await expect(
      owner.query('UPDATE reviews.product_reviews SET check_due_at = now() WHERE id = $1', [
        review,
      ]),
    ).rejects.toMatchObject({ constraint: 'product_reviews_check_due_at_check' });
  });

  it("answers not-found for another shop's review without writing", async () => {
    const foreign = await insertReview(otherSeller);
    const result = await new ReplyToReview(gate, deps).execute(sellerCtx, {
      reviewId: foreign,
      body: 'Hello',
    });
    expect(result.ok ? null : result.error.code).toBe('reviews.not-found');
    const count = (
      await rows('SELECT count(*)::int AS n FROM reviews.review_replies WHERE review_id = $1', [
        foreign,
      ])
    )[0]!.n;
    expect(count).toBe(0);
  });

  it("clears the first shop's reply when the review moves; the new shop writes its own", async () => {
    const review = await insertReview(seller);
    const reply = (ctx: typeof sellerCtx, body: string) =>
      new ReplyToReview(gate, deps).execute(ctx, { reviewId: review, body });
    expect((await reply(sellerCtx, 'Shop A answer')).ok).toBe(true);
    // The buyer bought again from another shop: the label moves, then the reply is superseded.
    await owner.query('UPDATE reviews.product_reviews SET seller_id = $2 WHERE id = $1', [
      review,
      otherSeller,
    ]);
    const changed = await db.unitOfWork.run(market, async () =>
      ok(await deps.reviews.supersedeReplies(market, review, otherSeller)),
    );
    expect(changed.ok && changed.value).toBe(1);

    const other = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: otherSeller,
      }),
      'reviews-seller-db-2',
    );
    const seen = await new ListSellerReviews(gate, deps).execute(other, {});
    const mine = seen.ok ? seen.value.items.find((r) => r.id === review) : undefined;
    expect(mine?.reply).toBeNull();
    const edit = await new EditReviewReply(gate, deps).execute(other, {
      reviewId: review,
      body: 'Rewritten by B',
    });
    expect(edit.ok ? null : edit.error.code).toBe('reviews.not-found');
    expect((await reply(other, 'Shop B answer')).ok).toBe(true);
    // Two live replies are impossible; the first stays as history.
    const stored = await rows(
      'SELECT seller_id, body, status FROM reviews.review_replies WHERE review_id = $1 ORDER BY created_at',
      [review],
    );
    expect(stored.map((r) => [r.seller_id, r.body, r.status])).toEqual([
      [seller, 'Shop A answer', 'superseded'],
      [otherSeller, 'Shop B answer', 'published'],
    ]);
    const second = await owner
      .query(
        `INSERT INTO reviews.review_replies (id, market_id, tenant_id, review_id, seller_id, body, status, created_at)
         VALUES ($1, $2, $3, $4, $5, 'x', 'published', now())`,
        [ids.next<'ReviewReply'>(), market.marketId, market.tenantId, review, seller],
      )
      .then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );
    expect(second).toBe('23505');
  });

  it('clears every published reply when the author writes the review again', async () => {
    const review = await insertReview(seller);
    expect(
      (await new ReplyToReview(gate, deps).execute(sellerCtx, { reviewId: review, body: 'Answer' }))
        .ok,
    ).toBe(true);
    const cleared = await db.unitOfWork.run(market, async () =>
      ok(await deps.reviews.supersedeReplies(market, review, null)),
    );
    expect(cleared.ok && cleared.value).toBe(1);
    const again = await new ReplyToReview(gate, deps).execute(sellerCtx, {
      reviewId: review,
      body: 'Answer to the new text',
    });
    expect(again.ok).toBe(true);
    // A concurrent move and a reply cannot both stand: once the review is not the shop's, the
    // reply is refused before it is written.
    await owner.query('UPDATE reviews.product_reviews SET seller_id = $2 WHERE id = $1', [
      review,
      otherSeller,
    ]);
    const late = await new ReplyToReview(gate, deps).execute(sellerCtx, {
      reviewId: review,
      body: 'Too late',
    });
    expect(late.ok ? null : late.error.code).toBe('reviews.not-found');
  });

  it("reads the shop's statistics from the real tables, for this shop only", async () => {
    const statsSeller = ids.next<'Seller'>();
    const ctx = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: member,
        sessionId: ids.next<'Session'>(),
        sellerId: statsSeller,
      }),
      'reviews-seller-db-2',
    );
    const first = await insertReview(statsSeller);
    await insertReview(statsSeller);
    await insertReview(statsSeller, 'held');
    await insertReview(otherSeller);
    await new ReplyToReview(gate, deps).execute(ctx, { reviewId: first, body: 'Thanks' });
    const minimum = markets.get(market.marketId).reviews!.sellerRatingMinCount;
    for (let i = 0; i < minimum; i += 1) {
      await owner.query(
        `INSERT INTO reviews.seller_ratings
           (id, market_id, tenant_id, account_id, seller_order_id, seller_id, satisfaction,
            as_described, arrived_ok, reason_code, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 4, true, $7, $8, 'published', now())`,
        [
          ids.next<'SellerRating'>(),
          market.marketId,
          market.tenantId,
          buyer,
          ids.next<'SellerOrder'>(),
          statsSeller,
          i !== 0,
          i === 0 ? 'damaged' : null,
        ],
      );
    }
    const result = await new ViewSellerReviewStats(gate, deps).execute(ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.windows[0]).toMatchObject({ days: 30, reviews: 2, averageHundredths: 200 });
    expect(result.value.answers).toMatchObject({
      reviews: 2,
      answered: 1,
      answeredBasisPoints: 5000,
    });
    expect(result.value.arrival).toMatchObject({
      shown: true,
      answers: Math.max(5, Math.round(minimum / 5) * 5), // rounded to steps of 5
      reasons: [{ code: 'damaged', count: 5 }],
    });
    expect(JSON.stringify(result.value)).not.toContain(buyer);
  });

  it("keeps a shop's saved reply texts apart from another shop's, within the table limits", async () => {
    const other = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: member,
        sessionId: ids.next<'Session'>(),
        sellerId: otherSeller,
      }),
      'reviews-seller-db-3',
    );
    const mine = await new CreateReplyTemplate(gate, deps).execute(sellerCtx, {
      name: 'Thanks',
      body: 'Thank you!',
    });
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    const foreign = await new EditReplyTemplate(gate, deps).execute(other, {
      templateId: mine.value.id,
      name: 'Mine now',
      body: 'x',
    });
    expect(foreign.ok ? null : foreign.error.code).toBe('reviews.not-found');
    const gone = await new DeleteReplyTemplate(gate, deps).execute(other, {
      templateId: mine.value.id,
    });
    expect(gone.ok ? null : gone.error.code).toBe('reviews.not-found');
    const edited = await new EditReplyTemplate(gate, deps).execute(sellerCtx, {
      templateId: mine.value.id,
      name: 'Thanks!',
      body: 'Thanks a lot',
    });
    expect(edited.ok && edited.value.name).toBe('Thanks!');
    const listed = await new ListReplyTemplates(gate, deps).execute(other);
    expect(listed.ok && listed.value).toEqual([]);
    expect(
      (await new DeleteReplyTemplate(gate, deps).execute(sellerCtx, { templateId: mine.value.id }))
        .ok,
    ).toBe(true);
    // The table refuses an empty name even past the application.
    await expect(
      owner.query(
        `INSERT INTO reviews.reply_templates (id, market_id, tenant_id, seller_id, name, body, created_at, updated_at)
         VALUES ($1, $2, $3, $4, '', 'x', now(), now())`,
        [ids.next<'ReplyTemplate'>(), market.marketId, market.tenantId, seller],
      ),
    ).rejects.toThrow(/reply_templates_name_check/);
  });
});
