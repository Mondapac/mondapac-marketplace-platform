import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingOutbox } from '../../../../test/support/catalog-tag-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  FakeAffinity,
  FakeOverlap,
  FakeStepUp,
  FakeDeliveries,
  FakeNames,
  FakeOffers,
  MemoryReviews,
  MemoryReviewPhotos,
  MemoryReplyTemplates,
  MemoryReviewsSetting,
} from '../../../../test/support/reviews-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { REVIEWS_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigReviewsPolicy } from '../infrastructure/config-reviews-policy';
import { ReviewsFacadeImplementation } from '../presentation/reviews.facade';
import type { ReviewsDependencies } from './reviews-dependencies';
import { CastHelpfulVote } from './use-cases/cast-helpful-vote.use-case';
import { ReportReviewAsBuyer } from './use-cases/report-review-as-buyer.use-case';
import { ListModerationQueue } from './use-cases/list-moderation-queue.use-case';
import { ModerateReview } from './use-cases/moderate-review.use-case';
import { RemoveReview } from './use-cases/remove-review.use-case';
import { ViewModerationReview } from './use-cases/view-moderation-review.use-case';
import { DeleteProductReview } from './use-cases/delete-product-review.use-case';
import { CountMarketReviews } from './use-cases/count-market-reviews.use-case';
import { CountSellerReviews } from './use-cases/count-seller-reviews.use-case';
import { DetachAuthor } from './use-cases/detach-author.use-case';
import { EditProductReview } from './use-cases/edit-product-review.use-case';
import { ViewCardRatings } from './use-cases/view-card-ratings.use-case';
import { ListMyReviews } from './use-cases/list-my-reviews.use-case';
import { ListProductRatingTotals } from './use-cases/list-product-rating-totals.use-case';
import { ListProductReviews } from './use-cases/list-product-reviews.use-case';
import { ListToReview } from './use-cases/list-to-review.use-case';
import { RateSellerOrder } from './use-cases/rate-seller-order.use-case';
import { ViewSellerOrderReviewState } from './use-cases/view-seller-order-review-state.use-case';
import { ListRecentlyHelpfulReviews } from './use-cases/list-recently-helpful.use-case';
import { RebuildRatingSummaries } from './use-cases/rebuild-rating-summaries.use-case';
import { RemoveHelpfulVote } from './use-cases/remove-helpful-vote.use-case';
import { SubmitProductReview } from './use-cases/submit-product-review.use-case';
import { ViewProductSummary } from './use-cases/view-product-summary.use-case';
import { ViewSellerSummary } from './use-cases/view-seller-summary.use-case';
import { reportReview } from './seller-flow';
import { submitProductReview } from './write-flow';

// The reviews core in memory on both Market fixtures (AU: 60-day review window, 30-day edit
// window, 20 submissions a day, pages of 10; ZZ: 30 days, 7 days, 2 a day, pages of 2, its own
// blocked words): the switch (off by default), eligibility asked of ordering, the automatic
// checks, the daily limit, edit and delete rules, seller ratings, summaries, the public list and
// the author link of a deleted account. The tables' own guards have their database spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const DAY = { hours: 24 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xb1);
const OTHER = id<'Account'>(0xb2);
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x5e1);
const SELLER_2 = id<'Seller'>(0x5e2);
const product = (n: number) => id<'Product'>(0x1000 + n);
const offer = (n: number) => id<'Offer'>(0x2000 + n);
const sellerOrder = (n: number) => id<'SellerOrder'>(0x3000 + n);
const TEAM_GROUP = id<'CustomerGroup'>(0x7ea);

const ACTIONS = new Set<string>(REVIEWS_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each([['AU'], ['ZZ']] as const)('reviews core in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const rules = config.reviews!;
  const blocked = rules.autoChecks.blockedTerms[0]!;

  let clock: FixedClock;
  let gate: ReturnType<typeof createUseCaseGate>;
  let reviews: MemoryReviews;
  let setting: MemoryReviewsSetting;
  let team: {
    members: Set<string>;
    asked: string[];
    isTeam: (c: CallContext, groupId: string) => Promise<boolean>;
  };
  let deliveries: FakeDeliveries;
  let offers: FakeOffers;
  let names: FakeNames;
  let affinity: FakeAffinity;
  let overlap: FakeOverlap;
  let stepUp: FakeStepUp;
  let audit: RecordingAudit;
  let outbox: RecordingOutbox;
  let deps: ReviewsDependencies;

  const customerCtx = (accountId = BUYER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'reviews-customer-abcd',
    );
  const adminCtx = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'reviews-admin-abcd',
    );
  const anonymous = testCallContext(market, 'anonymous', 'reviews-anon-abcd');
  const system = testCallContext(market, 'system', 'reviews-system-abcd');
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;

  beforeEach(() => {
    clock = new FixedClock(T0);
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
    });
    reviews = new MemoryReviews();
    setting = new MemoryReviewsSetting();
    team = {
      members: new Set<string>(),
      asked: [],
      // The buyer asks about themselves (rule own-resources): the account is the context's.
      isTeam(c, groupId) {
        this.asked.push(groupId);
        const actor = c.actor;
        return Promise.resolve(
          groupId === TEAM_GROUP &&
            actor.kind === 'authenticated' &&
            this.members.has(actor.accountId),
        );
      },
    };
    deliveries = new FakeDeliveries();
    offers = new FakeOffers();
    names = new FakeNames();
    affinity = new FakeAffinity();
    overlap = new FakeOverlap();
    stepUp = new FakeStepUp();
    audit = new RecordingAudit();
    outbox = new RecordingOutbox();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      reviews,
      photos: new MemoryReviewPhotos(reviews),
      templates: new MemoryReplyTemplates(),
      settings: setting,
      team,
      policy: new ConfigReviewsPolicy(markets),
      ordering: deliveries.facade(),
      catalog: offers.facade(),
      names,
      affinity,
      overlap,
      audit,
      outbox,
      stepUp,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  /** Product n is sold by offer n of SELLER and was delivered to the buyer `daysAgo` days ago. */
  const bought = (n: number, daysAgo = 1, accountId = BUYER, sellerId = SELLER) => {
    offers.offers.set(offer(n), { productId: product(n), sellerId });
    deliveries.add(accountId, {
      sellerOrderId: sellerOrder(n),
      sellerId,
      deliveredAt: T0.subtract({ hours: 24 * daysAgo }),
      offerIds: [offer(n)],
    });
  };
  const switchOn = () => {
    setting.status('on');
  };
  const submit = (n: number, extra: object = {}, context = customerCtx()) =>
    new SubmitProductReview(gate, deps).execute(context, {
      productId: product(n),
      rating: 5,
      title: 'Lovely',
      body: 'Arrived fresh and tasted great',
      ...extra,
    });
  const submitted = async (n: number, extra: object = {}) => {
    const result = await submit(n, extra);
    if (!result.ok) throw new Error(`submit refused: ${result.error.code}`);
    return result.value;
  };
  const edit = (reviewId: Id<'ProductReview'>, input: object, context = customerCtx()) =>
    new EditProductReview(gate, deps).execute(context, { reviewId, ...input });
  const remove = (reviewId: Id<'ProductReview'>, context = customerCtx()) =>
    new DeleteProductReview(gate, deps).execute(context, { reviewId });
  const rate = (n: number, extra: object = {}, context = customerCtx()) =>
    new RateSellerOrder(gate, deps).execute(context, {
      sellerOrderId: sellerOrder(n),
      satisfaction: 5,
      asDescribed: true,
      arrivedOk: true,
      ...extra,
    });
  const productSummary = async (n: number) => {
    const result = await new ViewProductSummary(gate, deps).execute(anonymous, {
      productId: product(n),
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const list = (n: number, extra: object = {}) =>
    new ListProductReviews(gate, deps).execute(anonymous, { productId: product(n), ...extra });

  // ---- the switch -------------------------------------------------------------------------

  describe('the Market switch', () => {
    it('is off by default: every buyer and public use case answers reviews.disabled', async () => {
      bought(1);
      const disabled = err({ code: 'reviews.disabled' });
      expect(await submit(1)).toEqual(disabled);
      expect(await edit(id(1), { rating: 4 })).toEqual(disabled);
      expect(await remove(id(1))).toEqual(disabled);
      expect(await rate(1)).toEqual(disabled);
      expect(await new ListToReview(gate, deps).execute(customerCtx(), {})).toEqual(disabled);
      expect(await new ListMyReviews(gate, deps).execute(customerCtx(), {})).toEqual(disabled);
      expect(await list(1)).toEqual(disabled);
      expect(
        await new ViewProductSummary(gate, deps).execute(anonymous, { productId: product(1) }),
      ).toEqual(disabled);
      expect(
        await new ViewSellerSummary(gate, deps).execute(anonymous, { sellerId: SELLER }),
      ).toEqual(disabled);
      expect(deliveries.calls).toBe(0);
      expect(reviews.productReviews.size).toBe(0);
    });

    it('fails closed when the live settings cannot be read: unavailable, never a silent "off"', async () => {
      switchOn();
      bought(1);
      setting.failing = true;
      expect(await submit(1)).toEqual(err({ code: 'reviews.unavailable' }));
      expect(await list(1)).toEqual(err({ code: 'reviews.unavailable' }));
      expect(deliveries.calls).toBe(0);
    });

    it('turning it off keeps every row and answers disabled again', async () => {
      switchOn();
      bought(1);
      await submitted(1);
      setting.status('off');
      expect(reviews.productReviews.size).toBe(1);
      expect(await list(1)).toEqual(err({ code: 'reviews.disabled' }));
    });

    it('the emergency stop answers disabled to every read and write, and deletes nothing', async () => {
      switchOn();
      bought(1);
      const review = await submitted(1);
      setting.set('reviews-emergency-stop', 'on');
      expect(await list(1)).toEqual(err({ code: 'reviews.disabled' }));
      expect(await edit(review.review.id, { rating: 3 })).toEqual(
        err({ code: 'reviews.disabled' }),
      );
      expect(await remove(review.review.id)).toEqual(err({ code: 'reviews.disabled' }));
      expect(reviews.productReviews.size).toBe(1);
      setting.set('reviews-emergency-stop', 'off');
      expect((await list(1)).ok).toBe(true);
    });

    it('read-only shows what is published and refuses every write, but a buyer may still delete', async () => {
      switchOn();
      bought(1);
      bought(2);
      const review = await submitted(1);
      setting.status('read-only');
      const disabled = err({ code: 'reviews.disabled' });
      expect((await list(1)).ok).toBe(true);
      expect((await new ListMyReviews(gate, deps).execute(customerCtx(), {})).ok).toBe(true);
      expect(await submit(2)).toEqual(disabled);
      expect(await edit(review.review.id, { rating: 3 })).toEqual(disabled);
      expect(await rate(2)).toEqual(disabled);
      expect(await new ListToReview(gate, deps).execute(customerCtx(), {})).toEqual(disabled);
      expect((await remove(review.review.id)).ok).toBe(true);
    });

    it('internal is closed to buyers outside the team, to guests and stores, open to a team buyer and an admin', async () => {
      switchOn();
      bought(1);
      await submitted(1);
      setting.status('internal');
      const disabled = err({ code: 'reviews.disabled' });
      expect(await list(1)).toEqual(disabled);
      expect(await new ListMyReviews(gate, deps).execute(customerCtx(), {})).toEqual(disabled);
      team.members.add(BUYER);
      // No team group chosen: no buyer is a team account, and nobody is asked.
      expect(await new ListMyReviews(gate, deps).execute(customerCtx(), {})).toEqual(disabled);
      expect(team.asked).toEqual([]);
      setting.set('reviews-team-group', TEAM_GROUP);
      expect(await new ListMyReviews(gate, deps).execute(customerCtx(), {})).toMatchObject({
        ok: true,
      });
      expect(team.asked).toEqual([TEAM_GROUP]);
      // Another buyer outside the group still meets off.
      expect(await new ListMyReviews(gate, deps).execute(customerCtx(OTHER), {})).toEqual(disabled);
      // A guest is never a team account.
      expect(await list(1)).toEqual(disabled);
    });

    it('an unknown stored status is closed, like off', async () => {
      bought(1);
      setting.status('paused' as never);
      expect(await list(1)).toEqual(err({ code: 'reviews.disabled' }));
    });

    it('switching product reviews or seller ratings off refuses only that write', async () => {
      switchOn();
      bought(1);
      bought(2);
      setting.set('reviews-product-reviews', 'off');
      expect(await submit(1)).toEqual(err({ code: 'reviews.disabled' }));
      expect((await rate(1)).ok).toBe(true);
      setting.set('reviews-product-reviews', 'on').set('reviews-seller-ratings', 'off');
      expect(await rate(2)).toEqual(err({ code: 'reviews.disabled' }));
      expect((await submit(2)).ok).toBe(true);
    });
  });

  // ---- PR 1b: content rules, who may review, blocked words, seller rating questions ---------

  describe('the content rules (reviews v2 phase 0, PR 1b)', () => {
    beforeEach(() => {
      switchOn();
      // ZZ allows two a day; some of these tests write more.
      setting.set('reviews-daily-cap', '20');
    });

    it('title mode none refuses a title sent; required asks for one', async () => {
      bought(1);
      bought(2);
      setting.set('reviews-title-mode', 'none');
      expect(await submit(1)).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'title', code: 'not-allowed' }] }),
      );
      expect((await submit(1, { title: null })).ok).toBe(true);
      setting.set('reviews-title-mode', 'required');
      expect(await submit(2, { title: '  ' })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'title', code: 'required' }] }),
      );
    });

    it('text mode required-low-stars asks a 1 or 2 star review for a text, not a 3 star one', async () => {
      bought(1);
      bought(2);
      setting.set('reviews-text-mode', 'required-low-stars');
      expect(await submit(1, { rating: 2, body: null })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'body', code: 'required' }] }),
      );
      expect((await submit(1, { rating: 3, body: null })).ok).toBe(true);
      setting.set('reviews-text-mode', 'required');
      expect(await submit(2, { rating: 5, body: null })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'body', code: 'required' }] }),
      );
    });

    it('the shortest title and text refuse a shorter one, counted in characters', async () => {
      bought(1);
      setting.set('reviews-title-min-length', '10').set('reviews-body-min-length', '40');
      expect(await submit(1, { title: 'Lovely', body: 'Fine' })).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'title', code: 'length' },
            { path: 'body', code: 'length' },
          ],
        }),
      );
      expect(
        (
          await submit(1, {
            title: 'Lovely dates',
            body: 'خرمای تازه و خوشمزه، بسته‌بندی سالم و تمیز بود',
          })
        ).ok,
      ).toBe(true);
    });

    it('an edit keeps a title written before titles were switched off, and still asks for a required text', async () => {
      bought(1);
      const review = await submitted(1);
      setting.set('reviews-title-mode', 'none').set('reviews-text-mode', 'required');
      expect((await edit(review.review.id, { rating: 4 })).ok).toBe(true);
      expect(await edit(review.review.id, { title: 'New title' })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'title', code: 'not-allowed' }] }),
      );
      expect(await edit(review.review.id, { body: null })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'body', code: 'required' }] }),
      );
    });

    it('anonymous off refuses anonymous: true and never posts it under a name', async () => {
      bought(1);
      setting.set('reviews-anonymous', 'off');
      expect(await submit(1, { anonymous: true })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'anonymous', code: 'not-allowed' }] }),
      );
      expect(reviews.productReviews.size).toBe(0);
      expect((await submit(1, { anonymous: false })).ok).toBe(true);
    });
  });

  describe('which purchases count (reviews v2 phase 0, PR 1b)', () => {
    beforeEach(() => {
      switchOn();
      // ZZ allows two a day; some of these tests write more.
      setting.set('reviews-daily-cap', '20');
    });

    const pickedUp = (n: number) => {
      offers.offers.set(offer(n), { productId: product(n), sellerId: SELLER });
      deliveries.add(BUYER, {
        sellerOrderId: sellerOrder(n),
        sellerId: SELLER,
        deliveredAt: T0.subtract(DAY),
        offerIds: [offer(n)],
        pickup: true,
      });
    };
    const refunded = (n: number, refundedOfferIds = [offer(n)]) => {
      offers.offers.set(offer(n), { productId: product(n), sellerId: SELLER });
      offers.offers.set(offer(n + 50), { productId: product(n + 50), sellerId: SELLER });
      deliveries.add(BUYER, {
        sellerOrderId: sellerOrder(n),
        sellerId: SELLER,
        deliveredAt: T0.subtract(DAY),
        offerIds: [offer(n), offer(n + 50)],
        refundedOfferIds,
      });
    };

    it('a Pickup purchase is reviewed and rated by default, and is never bought while Pickup orders are off', async () => {
      pickedUp(1);
      pickedUp(2);
      expect((await submit(1)).ok).toBe(true);
      expect((await rate(1)).ok).toBe(true);
      setting.set('reviews-pickup-orders', 'off');
      expect(await submit(2)).toEqual(err({ code: 'reviews.not-eligible' }));
      expect(await rate(2)).toEqual(err({ code: 'reviews.not-eligible' }));
      const toReview = await new ListToReview(gate, deps).execute(customerCtx(), {});
      expect(toReview.ok && toReview.value.products.length).toBe(0);
    });

    it('a refunded line is reviewed by default; while refunded orders are off only the lines kept count', async () => {
      refunded(1);
      expect((await submit(1)).ok).toBe(true);
      refunded(2);
      setting.set('reviews-refunded-orders', 'off');
      expect(await submit(2)).toEqual(err({ code: 'reviews.not-eligible' }));
      // The other line of the same seller order was kept: it may be reviewed.
      expect((await submit(52)).ok).toBe(true);
      // A seller order with a refunded line is not rated.
      expect(await rate(2)).toEqual(err({ code: 'reviews.not-eligible' }));
    });

    it('a seller order whose shipping alone was refunded still counts', async () => {
      refunded(3, []);
      setting.set('reviews-refunded-orders', 'off');
      expect((await submit(3)).ok).toBe(true);
      expect((await rate(3)).ok).toBe(true);
    });
  });

  describe('the live blocked words (reviews v2 phase 0, PR 1b)', () => {
    beforeEach(() => {
      switchOn();
      // ZZ allows two a day; some of these tests write more.
      setting.set('reviews-daily-cap', '20');
    });

    it('a live word of any language holds the review, with the profanity signal only', async () => {
      bought(1);
      bought(2);
      setting.words = ['کلمه بد', 'zzbadword'];
      const held = await submitted(1, { body: 'It was ZZBADWORD honestly' });
      expect(held.review.status).toBe('held');
      const persian = await submitted(2, { title: 'Ok', body: 'این کلمه بد است' });
      expect(persian.review.status).toBe('held');
    });

    it("Market config's own list still counts beside the live words until the Market is seeded", async () => {
      bought(1);
      setting.words = ['zzbadword'];
      const held = await submitted(1, { body: `so ${blocked} really` });
      expect(held.review.status).toBe('held');
    });

    it('once seeded, the live list alone counts: a starter word an admin removed holds nothing (Q1)', async () => {
      bought(1);
      bought(2);
      setting.seeded = true;
      setting.words = ['zzbadword'];
      const clean = await submitted(1, { body: `so ${blocked} really` });
      expect(clean.review.status).not.toBe('held');
      const held = await submitted(2, { body: 'so zzbadword really' });
      expect(held.review.status).toBe('held');
    });

    it('an edit is checked against the live words too', async () => {
      bought(1);
      const review = await submitted(1);
      setting.words = ['zzbadword'];
      const edited = await edit(review.review.id, { body: 'now zzbadword' });
      expect(edited.ok && edited.value.status).toBe('held');
    });

    it('unreadable words fail closed: unavailable, nothing written', async () => {
      bought(1);
      setting.wordsFailing = true;
      expect(await submit(1)).toEqual(err({ code: 'reviews.unavailable' }));
      expect(reviews.productReviews.size).toBe(0);
    });
  });

  describe('the seller rating questions (reviews v2 phase 0, PR 1b)', () => {
    beforeEach(() => {
      switchOn();
      // ZZ allows two a day; some of these tests write more.
      setting.set('reviews-daily-cap', '20');
    });

    it('a question the Market does not ask is not answered: an answer sent is ignored', async () => {
      bought(1);
      setting.set('reviews-question-as-described', 'off');
      const rated = await rate(1, { asDescribed: false });
      expect(rated.ok && rated.value.asDescribed).toBeNull();
      expect(rated.ok && rated.value.arrivedOk).toBe(true);
    });

    it('arrived OK off: no answer, no reason, no delivery problem event', async () => {
      bought(1);
      setting.set('reviews-question-arrived-ok', 'off');
      const before = outbox.appended.length;
      const rated = await rate(1, { arrivedOk: false, reasonCode: 'damaged' });
      expect(rated.ok && rated.value.arrivedOk).toBeNull();
      expect(rated.ok && rated.value.reasonCode).toBeNull();
      expect(outbox.appended.length).toBe(before);
    });

    it('a question asked must be answered', async () => {
      bought(1);
      expect(await rate(1, { asDescribed: undefined })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'asDescribed', code: 'type' }] }),
      );
    });

    it('a reason the Market no longer offers is refused', async () => {
      bought(1);
      setting.set('reviews-arrived-reason-temperature', 'off');
      expect(await rate(1, { arrivedOk: false, reasonCode: 'temperature' })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'value' }] }),
      );
      expect((await rate(1, { arrivedOk: false, reasonCode: 'damaged' })).ok).toBe(true);
    });

    it('the seller summary shares are of the answers given', async () => {
      bought(1, 1, BUYER);
      bought(2, 1, OTHER);
      await rate(1, { asDescribed: false });
      setting.set('reviews-question-as-described', 'off');
      await rate(2, {}, customerCtx(OTHER));
      await reviews.rebuildSummaries(market, { products: [], sellers: [SELLER] }, T0);
      const summary = await reviews.readSellerSummary(market, SELLER);
      expect(summary).toMatchObject({
        ratedSellerOrders: 2,
        asDescribedAnswered: 1,
        asDescribedYes: 0,
        arrivedOkAnswered: 2,
        arrivedOkYes: 2,
      });
    });
  });

  describe('the live publish mode, checks and numbers', () => {
    beforeEach(() => {
      switchOn();
      // ZZ allows two a day; these tests write three.
      setting.set('reviews-daily-cap', '20');
    });

    it('hold-text holds a review with words and publishes a star-only one, whatever its stars', async () => {
      setting.set('reviews-publish-mode', 'hold-text');
      bought(1);
      bought(2);
      bought(3);
      expect((await submitted(1, { rating: 5, body: 'Lovely and fresh.' })).review.status).toBe(
        'held',
      );
      expect((await submitted(2, { rating: 1, title: null, body: null })).review.status).toBe(
        'published',
      );
      expect((await submitted(3, { rating: 1, body: 'Arrived late.' })).review.status).toBe('held');
    });

    it('hold-all holds every review, and an edit of a published one is held too', async () => {
      bought(1);
      const first = await submitted(1, { rating: 4, title: null, body: null });
      expect(first.review.status).toBe('published');
      setting.set('reviews-publish-mode', 'hold-all');
      const edited = await edit(first.review.id, { rating: 5 });
      expect(edited.ok && edited.value.status).toBe('held');
      bought(2);
      expect((await submitted(2, { rating: 5, title: null, body: null })).review.status).toBe(
        'held',
      );
    });

    it('a check switched off no longer holds its text; the others still do', async () => {
      setting.set('reviews-check-phone-number', 'off');
      bought(1);
      bought(2);
      expect((await submitted(1, { body: 'Call me on 0412 345 678 anytime.' })).review.status).toBe(
        'published',
      );
      expect((await submitted(2, { body: 'mail me at ali.k@example.com' })).review.status).toBe(
        'held',
      );
    });

    it('a stored window or length replaces the Market config value', async () => {
      setting.set('reviews-title-max-length', '20');
      bought(1, 10);
      expect(await submit(1, { title: 'A title that is far too long' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      setting.set('reviews-review-window-days', '7');
      expect(await submit(1, { title: 'Short title' })).toEqual(
        err({ code: 'reviews.window-closed' }),
      );
    });
  });

  // ---- submitting -------------------------------------------------------------------------

  describe('submit a product review', () => {
    beforeEach(switchOn);

    it('publishes a clean review of a delivered product and counts it', async () => {
      bought(1);
      const done = await submitted(1);
      expect(done.outcome).toBe('created');
      expect(done.review).toMatchObject({ status: 'published', rating: 5, productId: product(1) });
      expect(done.review.publishedAt).toEqual(T0);
      expect(done.review.editableUntil).toEqual(T0.add({ hours: 24 * rules.editWindowDays }));
      expect(await productSummary(1)).toMatchObject({
        count: 1,
        averageTimes100: 500,
        histogram: [0, 0, 0, 0, 1],
        shown: true,
      });
      expect(reviews.actions).toHaveLength(1);
      expect(reviews.actions[0]).toMatchObject({ action: 'publish', toStatus: 'published' });
    });

    it('is refused for a product never bought, bought by someone else or not yet delivered', async () => {
      expect(await submit(1)).toEqual(err({ code: 'reviews.not-eligible' }));
      bought(1, 1, OTHER);
      expect(await submit(1)).toEqual(err({ code: 'reviews.not-eligible' }));
    });

    it('is refused past the review window, and allowed on the last day', async () => {
      bought(1, rules.reviewWindowDays + 1);
      bought(2, rules.reviewWindowDays - 1);
      expect(await submit(1)).toEqual(err({ code: 'reviews.window-closed' }));
      expect((await submit(2)).ok).toBe(true);
    });

    it('holds a review whose text trips an automatic check, with signal codes and no text', async () => {
      bought(1);
      bought(2);
      bought(3);
      const held = await submitted(1, { body: `This is ${blocked} stuff` });
      expect(held.review.status).toBe('held');
      expect(held.review.publishedAt).toBeNull();
      const withEmail = await submitted(2, { body: 'write me at someone@example.com please' });
      expect(withEmail.review.status).toBe('held');
      expect(reviews.signals.map((s) => s.code)).toEqual(
        expect.arrayContaining(['profanity', 'email-address']),
      );
      // Held reviews are not public and not counted.
      expect(await productSummary(1)).toMatchObject({ count: 0, shown: false });
      expect(await list(1)).toMatchObject({ ok: true, value: { reviews: [] } });
      expect(reviews.actions[0]).toMatchObject({ action: 'auto-hold', toStatus: 'held' });
      // The text appears in no log row, signal or audit entry.
      const trail = JSON.stringify([reviews.actions, reviews.signals, audit.entries]);
      expect(trail).not.toContain(blocked);
      expect(trail).not.toContain('example.com');
    });

    it('rejects a bad rating, an over-long text and a bad product id without asking ordering', async () => {
      const result = await submit(1, { rating: 6, title: 'x'.repeat(rules.titleMaxLength + 1) });
      expect(result).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'rating', code: 'range' },
            { path: 'title', code: 'length' },
          ],
        }),
      );
      expect(
        await new SubmitProductReview(gate, deps).execute(customerCtx(), {
          productId: 'nope',
          rating: 3,
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(deliveries.calls).toBe(0);
    });

    it('refuses a member of the seller, and writes nothing', async () => {
      bought(1);
      affinity.tied.add(`${BUYER}:${SELLER}`);
      expect(await submit(1)).toEqual(err({ code: 'reviews.own-store' }));
      expect(reviews.productReviews.size).toBe(0);
    });

    it('limits an account to the Market daily number of reviews and ratings', async () => {
      const limit = rules.maxSubmissionsPerAccountPerDay;
      for (let n = 1; n <= limit + 1; n += 1) bought(n);
      for (let n = 1; n <= limit; n += 1) expect((await submit(n)).ok).toBe(true);
      expect(await submit(limit + 1)).toEqual(err({ code: 'reviews.rate-limited' }));
      expect(await rate(limit + 1)).toEqual(err({ code: 'reviews.rate-limited' }));
      // The next day the account can write again.
      clock.set(T0.add(DAY).add({ minutes: 1 }));
      expect((await submit(limit + 1)).ok).toBe(true);
    });

    it('takes the account lock before it counts, in submit, edit and rate', async () => {
      switchOn();
      bought(1);
      bought(2);
      const first = await submitted(1);
      await edit(first.review.id, { rating: 4 });
      await rate(2);
      const calls = reviews.limitCalls;
      expect(calls.length).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < calls.length; i += 2) {
        expect(calls[i]).toBe(`lock:${BUYER}`);
        expect(calls[i + 1]).toBe(`count:${BUYER}`);
      }
    });

    it('counts edits and delete-and-resubmit against the daily limit, and never refuses a delete', async () => {
      const limit = rules.maxSubmissionsPerAccountPerDay;
      bought(1);
      let id_ = (await submitted(1)).review.id;
      let used = 1;
      // Spend the rest of the day on edits, deletes and resubmits of one review.
      while (used < limit) {
        const step = used % 2;
        const result = step === 1 ? await edit(id_, { rating: 3 }) : await remove(id_);
        expect(result.ok).toBe(true);
        used += 1;
        if (step === 0) {
          // After a delete the next call is a resubmit, which is also counted.
          if (used >= limit) break;
          const again = await submit(1);
          expect(again.ok).toBe(true);
          used += 1;
          id_ = again.ok ? again.value.review.id : id_;
        }
      }
      // At the limit: a new edit or a new review is limited, a delete still works.
      const current = [...reviews.productReviews.values()][0]!;
      if (current.status !== 'deleted-by-author') {
        expect(await edit(current.id, { rating: 2 })).toEqual(
          err({ code: 'reviews.rate-limited' }),
        );
        expect((await remove(current.id)).ok).toBe(true);
      }
      expect(await submit(1)).toEqual(err({ code: 'reviews.rate-limited' }));
    });

    it('answers a buyer at the limit with the real answer for a review that exists', async () => {
      const limit = rules.maxSubmissionsPerAccountPerDay;
      for (let n = 1; n <= limit; n += 1) bought(n);
      for (let n = 1; n <= limit; n += 1) expect((await submit(n)).ok).toBe(true);
      expect(await submit(1)).toEqual(err({ code: 'reviews.already-reviewed' }));
    });

    it('never records the author in the insert-only log, so deleting the account unlinks it', async () => {
      bought(1);
      const done = await submitted(1, { body: `so ${blocked}` });
      await edit(done.review.id, { body: 'fine now' });
      await remove(done.review.id);
      expect(reviews.actions.length).toBeGreaterThanOrEqual(3);
      expect(reviews.actions.every((a) => a.actorAccountId === null)).toBe(true);
      expect(JSON.stringify(reviews.actions)).not.toContain(String(BUYER));
    });

    it('allows one review per product: a second is refused, a later purchase is recorded', async () => {
      bought(1, 5);
      const first = await submitted(1);
      expect(await submit(1)).toEqual(err({ code: 'reviews.already-reviewed' }));
      // A new delivery of the same product (another offer and seller order) moves the label.
      offers.offers.set(offer(91), { productId: product(1), sellerId: SELLER_2 });
      deliveries.add(BUYER, {
        sellerOrderId: sellerOrder(91),
        sellerId: SELLER_2,
        deliveredAt: T0.subtract({ hours: 24 }),
        offerIds: [offer(91)],
      });
      const again = await submitted(1, { rating: 1, body: 'ignored' });
      expect(again.outcome).toBe('purchase-recorded');
      expect(again.review).toMatchObject({
        id: first.review.id,
        rating: 5,
        sellerId: SELLER_2,
        offerId: offer(91),
      });
      expect(reviews.productReviews.size).toBe(1);
    });

    it('two submits at once leave one review', async () => {
      bought(1);
      const results = await Promise.all([submit(1), submit(1)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(reviews.productReviews.size).toBe(1);
    });

    it('lets the author write a new review after deleting theirs, on the same row', async () => {
      bought(1);
      const first = await submitted(1, { body: 'first words' });
      expect((await remove(first.review.id)).ok).toBe(true);
      clock.set(T0.add(DAY).add({ minutes: 1 })); // the delete counted toward today's limit
      const second = await submitted(1, { rating: 2, body: 'second words' });
      expect(second.outcome).toBe('resubmitted');
      expect(second.review).toMatchObject({ id: first.review.id, rating: 2, status: 'published' });
      expect(await productSummary(1)).toMatchObject({ count: 1, averageTimes100: 200 });
    });

    it('keeps a disputed review about illness hidden when its author deletes and rewrites it', async () => {
      const sick = code === 'AU' ? 'It made me sick' : 'It zzsick me';
      bought(1);
      const first = await submitted(1, { body: sick });
      const { sellerId } = reviews.productReviews.get(first.review.id)!;
      const shop = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: id<'Account'>(0xd15),
          sessionId: id<'Session'>(0xd16),
          sellerId,
        }),
        'reviews-disputing-shop',
      );
      expect(
        await reportReview(deps, shop, {
          reviewId: first.review.id,
          reasonCode: 'illness-disputed',
        }),
      ).toEqual(ok({ reported: true, hidden: true }));
      expect((await remove(first.review.id)).ok).toBe(true);
      clock.set(T0.add(DAY).add({ minutes: 1 }));
      const second = await submitted(1, { body: sick });
      expect(second.outcome).toBe('resubmitted');
      expect(second.review.status).toBe('held');
      expect(reviews.productReviews.get(first.review.id)!.checkDueAt).toEqual(
        clock.now().add({ hours: 48 }),
      );
      expect(outbox.types.slice(-2)).toEqual([
        'reviews.review-held.v1',
        'reviews.review-disputed-for-author.v1',
      ]);
    });

    it('refuses an acting-as session and a non-customer', async () => {
      bought(1);
      expect(
        await submitProductReview(deps, actingAs(customerCtx()), {
          productId: product(1),
          rating: 5,
        }),
      ).toEqual(err({ code: 'access.denied' }));
      expect(await submit(1, {}, adminCtx())).toEqual(err({ code: 'access.denied' }));
      expect(reviews.productReviews.size).toBe(0);
    });

    it('fails closed when ordering does not answer', async () => {
      bought(1);
      deliveries.failing = true;
      expect(await submit(1)).toEqual(err({ code: 'reviews.unavailable' }));
    });

    it('uses the Market default locale and refuses an unsupported one', async () => {
      bought(1);
      expect(await submit(1, { locale: 'xx-XX' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'locale', code: 'value' }] },
      });
      const done = await submitted(1);
      expect(done.review.locale).toBe(config.defaultLocale);
    });
  });

  // ---- editing and deleting ---------------------------------------------------------------

  describe('edit and delete', () => {
    beforeEach(switchOn);

    it('edits only the fields sent, up to the edit window, and keeps the summary current', async () => {
      bought(1);
      const done = await submitted(1);
      clock.set(T0.add({ hours: 24 * (rules.editWindowDays - 1) }));
      const edited = await edit(done.review.id, { rating: 3, title: null });
      expect(edited).toMatchObject({
        ok: true,
        value: {
          rating: 3,
          title: null,
          body: 'Arrived fresh and tasted great',
          status: 'published',
        },
      });
      expect(await productSummary(1)).toMatchObject({ count: 1, averageTimes100: 300 });
      clock.set(T0.add({ hours: 24 * (rules.editWindowDays + 1) }));
      expect(await edit(done.review.id, { rating: 4 })).toEqual(
        err({ code: 'reviews.edit-window-closed' }),
      );
      expect(reviews.actions.map((a) => a.action)).toEqual(['publish', 'author-edit']);
    });

    it('holds an edit that trips a check, and a clean edit does not release a held review', async () => {
      bought(1);
      const done = await submitted(1);
      const flagged = await edit(done.review.id, { body: `now ${blocked}` });
      expect(flagged).toMatchObject({ ok: true, value: { status: 'held' } });
      expect(await productSummary(1)).toMatchObject({ count: 0 });
      clock.set(T0.add(DAY).add({ minutes: 1 })); // the daily limit is counted over 24 hours
      const clean = await edit(done.review.id, { body: 'fixed it' });
      expect(clean).toMatchObject({ ok: true, value: { status: 'held' } });
    });

    it("refuses an empty edit, an unknown review and someone else's review alike", async () => {
      bought(1);
      const done = await submitted(1);
      expect(await edit(done.review.id, {})).toEqual(
        err({ code: 'validation.failed', fields: [{ path: '', code: 'empty' }] }),
      );
      expect(await edit(id(0x999), { rating: 1 })).toEqual(err({ code: 'reviews.not-found' }));
      expect(await edit(done.review.id, { rating: 1 }, customerCtx(OTHER))).toEqual(
        err({ code: 'reviews.not-found' }),
      );
      expect(await remove(done.review.id, customerCtx(OTHER))).toEqual(
        err({ code: 'reviews.not-found' }),
      );
    });

    it('refuses to edit a review a moderator hid, but lets the author delete it, for good', async () => {
      bought(1);
      const done = await submitted(1);
      const stored = reviews.productReviews.get(done.review.id)!;
      reviews.productReviews.set(stored.id, { ...stored, status: 'hidden' });
      expect(await edit(done.review.id, { rating: 1 })).toEqual(
        err({ code: 'reviews.not-editable' }),
      );
      // N4: the author may delete at any time; the text goes and the log keeps the old status.
      expect(await remove(done.review.id)).toEqual(
        ok({ id: done.review.id, status: 'deleted-by-author' }),
      );
      expect(reviews.productReviews.get(done.review.id)).toMatchObject({
        title: null,
        body: null,
        status: 'deleted-by-author',
      });
      expect(reviews.actions.at(-1)).toMatchObject({
        action: 'author-delete',
        fromStatus: 'hidden',
        toStatus: 'deleted-by-author',
      });
      // Deleting after moderation is not a way round it: the review cannot start over.
      clock.set(T0.add(DAY).add({ minutes: 1 }));
      expect(await submit(1)).toEqual(err({ code: 'reviews.already-reviewed' }));
    });

    it('deletes for the author: the text goes, the summary drops, a repeat is the same answer', async () => {
      bought(1);
      const done = await submitted(1);
      expect(await remove(done.review.id)).toEqual(
        ok({ id: done.review.id, status: 'deleted-by-author' }),
      );
      const stored = reviews.productReviews.get(done.review.id)!;
      expect(stored).toMatchObject({ title: null, body: null, status: 'deleted-by-author' });
      expect(await productSummary(1)).toMatchObject({ count: 0 });
      expect(await remove(done.review.id)).toEqual(
        ok({ id: done.review.id, status: 'deleted-by-author' }),
      );
      expect(reviews.actions.filter((a) => a.action === 'author-delete')).toHaveLength(1);
    });

    it('refuses an acting-as session', async () => {
      bought(1);
      const done = await submitted(1);
      expect(await remove(done.review.id, actingAs(customerCtx()))).toEqual(
        err({ code: 'access.denied' }),
      );
    });
  });

  // ---- seller ratings ---------------------------------------------------------------------

  describe('rate a seller order', () => {
    beforeEach(switchOn);

    const sellerSummary = () =>
      new ViewSellerSummary(gate, deps).execute(anonymous, { sellerId: SELLER });
    const repair = () => new RebuildRatingSummaries(gate, deps).execute(system, {});

    it('rates a delivered seller order once; the seller summary changes only when the job runs', async () => {
      bought(1);
      const done = await rate(1);
      expect(done).toMatchObject({ ok: true, value: { satisfaction: 5, status: 'published' } });
      expect(await rate(1)).toEqual(err({ code: 'reviews.already-rated' }));
      // The write path does not touch the seller summary, so a poller cannot read one rating.
      expect(await sellerSummary()).toMatchObject({ ok: true, value: { count: 0 } });
      await repair();
      expect(await sellerSummary()).toMatchObject({ ok: true, value: { count: 1 } });
    });

    it('writes delivery-problem-flagged only when the buyer says it did not arrive in good order', async () => {
      bought(1);
      bought(2);
      expect((await rate(1)).ok).toBe(true);
      expect(outbox.types).toEqual([]);
      expect((await rate(2, { arrivedOk: false, reasonCode: 'damaged', satisfaction: 2 })).ok).toBe(
        true,
      );
      expect(outbox.types).toEqual(['reviews.delivery-problem-flagged.v1']);
      // The seller only, never the order: the seller cannot tie the answer to one buyer.
      expect(outbox.appended[0]!.payload).toEqual({ sellerId: SELLER });
      // A second rating of the same order is refused and writes nothing more.
      clock.set(T0.add({ hours: 25 }));
      expect(await rate(2, { arrivedOk: false })).toEqual(err({ code: 'reviews.already-rated' }));
      expect(outbox.types).toHaveLength(1);
    });

    it('tells the admins once when the share of arrival problems crosses the limit', async () => {
      const alerts = () =>
        outbox.appended.filter((event) => event.type === 'reviews.seller-review-alert-raised.v1');
      for (let i = 1; i <= 10; i += 1) {
        const account = id<'Account'>(0xa00 + i);
        bought(60 + i, 1, account);
        // Two in ten say no: 20 percent, at the limit.
        const arrivedOk = i > 2;
        const rated = await new RateSellerOrder(gate, deps).execute(customerCtx(account), {
          sellerOrderId: sellerOrder(60 + i),
          satisfaction: 4,
          asDescribed: true,
          arrivedOk,
          ...(arrivedOk ? {} : { reasonCode: 'damaged' }),
        });
        expect(rated.ok).toBe(true);
      }
      await repair();
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0]!.payload).toEqual({ sellerId: SELLER, alert: 'arrival-problems' });
      await repair();
      expect(alerts()).toHaveLength(1);
    });

    it('gives only the count while the seller is below the Market minimum', async () => {
      bought(1);
      await rate(1);
      await repair();
      expect(await sellerSummary()).toEqual(
        ok({
          sellerId: SELLER,
          count: 1,
          minimumCount: rules.sellerRatingMinCount,
          meetsMinimum: false,
          averageTimes100: null,
          histogram: null,
          satisfiedBps: null,
          asDescribedBps: null,
          arrivedOkBps: null,
        }),
      );
    });

    it('takes a reason only when the order did not arrive ok', async () => {
      bought(1);
      bought(2);
      expect(await rate(1, { arrivedOk: true, reasonCode: 'damaged' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(
        await rate(2, { arrivedOk: false, reasonCode: 'damaged', satisfaction: 2 }),
      ).toMatchObject({ ok: true, value: { reasonCode: 'damaged', arrivedOk: false } });
    });

    it("is refused for an order that is not the buyer's, is past the window or whose seller is the buyer's", async () => {
      bought(1, 1, OTHER);
      bought(2, rules.reviewWindowDays + 1);
      bought(3);
      affinity.tied.add(`${BUYER}:${SELLER}`);
      expect(await rate(1)).toEqual(err({ code: 'reviews.not-eligible' }));
      expect(await rate(2)).toEqual(err({ code: 'reviews.window-closed' }));
      expect(await rate(3)).toEqual(err({ code: 'reviews.own-store' }));
      expect(reviews.sellerRatings.size).toBe(0);
    });

    it('shows the full summary once the minimum of rated orders is reached', async () => {
      const need = rules.sellerRatingMinCount;
      for (let n = 1; n <= need; n += 1) {
        const buyer = id<'Account'>(0xc00 + n);
        bought(n, 1, buyer);
        expect((await rate(n, {}, customerCtx(buyer))).ok).toBe(true);
        await repair();
        const summary = await sellerSummary();
        expect(summary).toMatchObject({ ok: true, value: { count: n, meetsMinimum: n >= need } });
        if (n < need) {
          expect(summary).toMatchObject({ value: { averageTimes100: null, histogram: null } });
        }
      }
      expect(await sellerSummary()).toMatchObject({
        ok: true,
        value: {
          averageTimes100: 500,
          histogram: [0, 0, 0, 0, need],
          satisfiedBps: 10000,
          asDescribedBps: 10000,
          arrivedOkBps: 10000,
        },
      });
    });
  });

  // ---- reads ------------------------------------------------------------------------------

  describe('what is left to review and what was written', () => {
    beforeEach(switchOn);

    it('lists the products and seller orders still open, and drops them once written', async () => {
      bought(1, 2);
      bought(2, 3);
      bought(3, rules.reviewWindowDays + 5);
      const before = await new ListToReview(gate, deps).execute(customerCtx(), {});
      expect(before).toMatchObject({ ok: true });
      if (!before.ok) throw new Error();
      expect(before.value.products.map((p) => p.productId)).toEqual([product(1), product(2)]);
      expect(before.value.sellerOrders.map((o) => o.sellerOrderId)).toEqual(
        expect.arrayContaining([sellerOrder(1), sellerOrder(2)]),
      );
      expect(before.value.sellerOrders).toHaveLength(2);
      expect(before.value.products[0]!.windowEndsAt).toEqual(
        T0.subtract({ hours: 48 }).add({ hours: 24 * rules.reviewWindowDays }),
      );

      await submitted(1);
      await rate(2);
      const after = await new ListToReview(gate, deps).execute(customerCtx(), {});
      if (!after.ok) throw new Error();
      expect(after.value.products.map((p) => p.productId)).toEqual([product(2)]);
      expect(after.value.sellerOrders.map((o) => o.sellerOrderId)).toEqual([sellerOrder(1)]);

      const mine = await new ListMyReviews(gate, deps).execute(customerCtx(), {});
      if (!mine.ok) throw new Error();
      expect(mine.value.reviews.map((r) => r.productId)).toEqual([product(1)]);
      expect(mine.value.sellerRatings.map((r) => r.sellerOrderId)).toEqual([sellerOrder(2)]);
      // Another customer sees none of it.
      const theirs = await new ListMyReviews(gate, deps).execute(customerCtx(OTHER), {});
      expect(theirs).toEqual(ok({ reviews: [], sellerRatings: [] }));
    });

    it('tells the author why a moderator hid or removed the review, by code only', async () => {
      bought(1);
      bought(2);
      await submitted(1);
      await submitted(2);
      const mine = async () => {
        const read = await new ListMyReviews(gate, deps).execute(customerCtx(), {});
        if (!read.ok) throw new Error();
        return read.value.reviews;
      };
      const [first, second] = await mine();
      const record = (reviewId: Id<'ProductReview'>, status: 'hidden' | 'held') => {
        const stored = reviews.productReviews.get(reviewId)!;
        reviews.productReviews.set(reviewId, { ...stored, status });
      };
      const act = (
        reviewId: Id<'ProductReview'>,
        action: 'hide' | 'remove',
        reasonCode: string,
        actor: Id<'Account'> | null,
      ) =>
        reviews.actions.push({
          id: id<'ModerationAction'>(0xf000 + reviews.actions.length),
          reviewId,
          actorAccountId: actor,
          action,
          reasonCode,
          fromStatus: 'published',
          toStatus: 'hidden',
          at: clock.now(),
        });
      expect((await mine()).every((r) => r.hiddenReason === null)).toBe(true);
      record(first!.id, 'hidden');
      act(first!.id, 'hide', 'irrelevant', id<'Account'>(0xa1));
      // A system action or a code outside the closed lists is never shown.
      record(second!.id, 'hidden');
      act(second!.id, 'hide', 'auto-check', null);
      const shown = new Map((await mine()).map((r) => [r.id, r.hiddenReason]));
      expect(shown.get(first!.id)).toBe('irrelevant');
      expect(shown.get(second!.id)).toBeNull();
    });

    it('refuses an acting-as session and a signed-out caller', async () => {
      expect(await new ListToReview(gate, deps).execute(actingAs(customerCtx()), {})).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await new ListMyReviews(gate, deps).execute(adminCtx(), {})).toEqual(
        err({ code: 'access.denied' }),
      );
    });
  });

  describe('the public list', () => {
    beforeEach(switchOn);

    describe('ratings for a page of cards', () => {
      const ratings = (ids: string) => new ViewCardRatings(gate, deps).execute(anonymous, { ids });
      it('gives the average and count of the products that have reviews, and leaves out the rest', async () => {
        reviews.productSummaries.set(product(1), {
          count: 2,
          sum: 9,
          histogram: [0, 0, 0, 1, 1],
          rebuiltAt: clock.now(),
        });
        const read = await ratings(`${product(1)},${product(2)},${product(1)}`);
        expect(read).toEqual(ok([{ productId: product(1), count: 2, averageTimes100: 450 }]));
      });
      it('refuses an empty list, a bad id and more than 48 products', async () => {
        for (const ids of [
          '',
          'nope',
          `${product(1)},nope`,
          Array(49).fill(product(1)).join(','),
        ]) {
          expect(await ratings(ids)).toMatchObject({
            ok: false,
            error: { code: 'validation.failed' },
          });
        }
      });
      it('answers reviews.disabled while the switch is off', async () => {
        setting.status('off');
        expect(await ratings(String(product(1)))).toEqual(err({ code: 'reviews.disabled' }));
      });
    });

    const readers = (n: number) => {
      const accounts: Id<'Account'>[] = [];
      for (let i = 1; i <= n; i += 1) {
        const account = id<'Account'>(0xd00 + i);
        accounts.push(account);
        bought(1, 1, account);
        // One seller order id per buyer.
        deliveries.byAccount.set(account, [
          {
            sellerOrderId: sellerOrder(500 + i),
            sellerId: SELLER,
            deliveredAt: T0.subtract({ hours: 24 }),
            offerIds: [offer(1)],
            pickup: false,
            refundedOfferIds: [],
          },
        ]);
      }
      return accounts;
    };

    it('shows published reviews newest first with names read now, in pages', async () => {
      const accounts = readers(rules.pageSize + 1);
      for (const [index, account] of accounts.entries()) {
        clock.set(T0.add({ minutes: index }));
        const result = await new SubmitProductReview(gate, deps).execute(customerCtx(account), {
          productId: product(1),
          rating: 5 - (index % 5),
          body: `review ${index}`,
          anonymous: index === 1,
        });
        expect(result.ok).toBe(true);
        names.names.set(account, `Reader ${index}`);
      }
      const first = await list(1);
      if (!first.ok) throw new Error(first.error.code);
      expect(first.value.reviews).toHaveLength(rules.pageSize);
      expect(first.value.nextCursor).not.toBeNull();
      expect(first.value.reviews[0]!.body).toBe(`review ${rules.pageSize}`);
      expect(first.value.reviews[0]!.author).toEqual({
        kind: 'named',
        name: `Reader ${rules.pageSize}`,
      });
      const second = await list(1, { cursor: first.value.nextCursor });
      if (!second.ok) throw new Error(second.error.code);
      expect(second.value.reviews.length).toBeGreaterThan(0);
      const seen = [...first.value.reviews, ...second.value.reviews].map((r) => r.id);
      expect(new Set(seen).size).toBe(seen.length);
      // The public id is random (version 4), not the internal time-ordered one, and the cursor is
      // such an id: neither carries a time.
      const internal = new Set([...reviews.productReviews.keys()]);
      for (const publicId of seen) {
        expect(publicId).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        expect(internal.has(publicId as never)).toBe(false);
      }
      expect(first.value.nextCursor).toBe(first.value.reviews.at(-1)!.id);
      // A made-up cursor, a cursor in the old time form and a review of another product are refused.
      for (const cursor of [
        '4fd2c6a0-0000-4000-8000-000000000000',
        '1760000000000.01990000-0000-7000-8000-000000000001',
      ]) {
        expect(await list(1, { cursor })).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
      expect(await list(2, { cursor: first.value.nextCursor })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      // The anonymous author is never asked for.
      expect(names.asked.flat()).not.toContain(accounts[1]);
      // Dates are the day only: no exact time that could link an anonymous review to an order.
      expect(first.value.reviews[0]).toMatchObject({ publishedOn: '2026-10-25', editedOn: null });
      expect(first.value.reviews[0]).not.toHaveProperty('publishedAt');
      // No public view carries an account id, an email or an order id.
      expect(JSON.stringify(first.value)).not.toContain(String(accounts[0]));
    });

    it('filters by stars, rejects bad queries and survives a name source that fails', async () => {
      const [a, b] = readers(2) as [Id<'Account'>, Id<'Account'>];
      await new SubmitProductReview(gate, deps).execute(customerCtx(a), {
        productId: product(1),
        rating: 5,
      });
      clock.set(T0.add({ minutes: 1 }));
      await new SubmitProductReview(gate, deps).execute(customerCtx(b), {
        productId: product(1),
        rating: 2,
      });
      names.names.set(a, 'Ann A.');
      names.failing = true;
      const twoStars = await list(1, { stars: '2' });
      expect(twoStars).toMatchObject({ ok: true });
      if (!twoStars.ok) throw new Error();
      expect(twoStars.value.reviews.map((r) => r.rating)).toEqual([2]);
      expect(twoStars.value.reviews[0]!.author).toEqual({ kind: 'verified-buyer' });
      expect(await list(1, { stars: '9' })).toMatchObject({ ok: false });
      expect(await list(1, { sort: 'popular' })).toMatchObject({ ok: false });
      expect(await list(1, { cursor: 'garbage' })).toMatchObject({ ok: false });
    });
  });

  // ---- maintenance ------------------------------------------------------------------------

  // ---- the moderator queue ----------------------------------------------------------------

  describe('the moderator queue', () => {
    const queue = (input: object = {}, context = adminCtx()) =>
      new ListModerationQueue(gate, deps).execute(context, input);
    const view = (reviewId: Id<'ProductReview'>, context = adminCtx()) =>
      new ViewModerationReview(gate, deps).execute(context, { reviewId });
    const moderate = (
      reviewId: Id<'ProductReview'>,
      action: string,
      reasonCode: string,
      context = adminCtx(),
    ) => new ModerateReview(gate, deps).execute(context, { reviewId, action, reasonCode });
    const removeIt = (reviewId: Id<'ProductReview'>, reasonCode: string, context = adminCtx()) =>
      new RemoveReview(gate, deps).execute(context, { reviewId, action: 'remove', reasonCode });
    /** A held review (trips the blocked-word check) of product n by `account`. */
    const held = async (n: number, account = BUYER) => {
      bought(n, 1, account);
      const result = await new SubmitProductReview(gate, deps).execute(customerCtx(account), {
        productId: product(n),
        rating: 1,
        body: `This is ${blocked} stuff`,
      });
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.review.status).toBe('held');
      return result.value.review.id;
    };
    const live = async (n: number, account = BUYER) => {
      bought(n, 1, account);
      const result = await new SubmitProductReview(gate, deps).execute(customerCtx(account), {
        productId: product(n),
        rating: 5,
        body: 'Arrived fresh',
      });
      if (!result.ok) throw new Error(result.error.code);
      return result.value.review.id;
    };

    beforeEach(() => {
      switchOn();
    });

    describe('events for the notices (package 4b)', () => {
      // The seller's and admins' events; the author's (phase 5) are checked below.
      const AUTHOR = 'reviews.review-update-for-author.v1';
      const forSellers = () => outbox.appended.filter((event) => event.type !== AUTHOR);
      const events = () => forSellers().map((event) => event.type);
      const lastPayload = () => forSellers()[forSellers().length - 1]!.payload;

      it('writes review-published for a clean review and review-held for a held one, ids only', async () => {
        const liveId = await live(1);
        expect(events()).toEqual(['reviews.review-published.v1']);
        expect(lastPayload()).toEqual({
          reviewId: liveId,
          productId: product(1),
          sellerId: SELLER,
          rating: 5,
        });
        const heldId = await held(2);
        expect(events()).toEqual(['reviews.review-published.v1', 'reviews.review-held.v1']);
        expect(lastPayload()).toEqual({
          reviewId: heldId,
          productId: product(2),
          sellerId: SELLER,
        });
        // The text appears in no event.
        expect(JSON.stringify(outbox.appended)).not.toContain(blocked);
        expect(JSON.stringify(outbox.appended)).not.toContain('Arrived fresh');
      });

      it('writes review-held again only when an edit sends a visible review back to the admins', async () => {
        const liveId = await live(1);
        outbox.appended.length = 0;
        const clean = await new EditProductReview(gate, deps).execute(customerCtx(), {
          reviewId: liveId,
          body: 'Still good',
        });
        expect(clean.ok).toBe(true);
        expect(events()).toEqual([]);
        clock.set(T0.add({ hours: 25 }));
        const flagged = await new EditProductReview(gate, deps).execute(customerCtx(), {
          reviewId: liveId,
          body: `This is ${blocked} now`,
        });
        expect(flagged).toMatchObject({ ok: true, value: { status: 'held' } });
        expect(events()).toEqual(['reviews.review-held.v1']);
        // Held and edited again: the admins already have it.
        clock.set(T0.add({ hours: 50 }));
        await new EditProductReview(gate, deps).execute(customerCtx(), {
          reviewId: liveId,
          body: `Still ${blocked}`,
        });
        expect(events()).toEqual(['reviews.review-held.v1']);
      });

      it('writes review-published when an admin releases a held review', async () => {
        const heldId = await held(1);
        outbox.appended.length = 0;
        expect((await moderate(heldId, 'publish', 'checked-ok')).ok).toBe(true);
        expect(events()).toEqual(['reviews.review-published.v1']);
      });

      it('writes review-hidden for a visible review that is hidden or removed, and review-restored', async () => {
        const a = await live(1);
        const b = await live(2, OTHER);
        outbox.appended.length = 0;
        expect((await moderate(a, 'hide', 'spam')).ok).toBe(true);
        expect(events()).toEqual(['reviews.review-hidden.v1']);
        expect((await moderate(a, 'restore', 'hidden-in-error')).ok).toBe(true);
        expect(events()).toEqual(['reviews.review-hidden.v1', 'reviews.review-restored.v1']);
        expect((await removeIt(b, 'illegal')).ok).toBe(true);
        expect(events()).toHaveLength(3);
        expect(events()[2]).toBe('reviews.review-hidden.v1');
        // A hidden review that is removed later is no news to the seller.
        expect((await moderate(a, 'hide', 'spam')).ok).toBe(true);
        outbox.appended.length = 0;
        expect((await removeIt(a, 'abusive')).ok).toBe(true);
        expect(events()).toEqual([]);
      });

      it('writes nothing when a moderation action is refused', async () => {
        const a = await live(1);
        outbox.appended.length = 0;
        stepUp.proofs = 0;
        const refused = await moderate(a, 'hide', 'spam');
        expect(refused.ok).toBe(false);
        expect(outbox.appended).toEqual([]);
      });
    });

    describe("events for the author's notices (reviews v2 phase 5)", () => {
      const AUTHOR = 'reviews.review-update-for-author.v1';
      const updates = () =>
        outbox.appended
          .filter((event) => event.type === AUTHOR)
          .map((event) => {
            const payload = event.payload as { update: string; reason: string };
            return `${payload.update}:${payload.reason}`;
          });

      it('tells the author of a held review, never of one published at once, ids only', async () => {
        const liveId = await live(1);
        expect(updates()).toEqual([]);
        const heldId = await held(2);
        expect(updates()).toEqual(['held:none']);
        const event = outbox.appended.find((e) => e.type === AUTHOR)!;
        expect(event.payload).toEqual({
          reviewId: heldId,
          productId: product(2),
          accountId: BUYER,
          update: 'held',
          reason: 'none',
        });
        // No seller, and no text.
        expect(JSON.stringify(event.payload)).not.toContain(SELLER);
        expect(JSON.stringify(outbox.appended)).not.toContain(blocked);
        expect(liveId).not.toBe(heldId);
      });

      it('tells the author when an edit sends a visible review back to the admins', async () => {
        const liveId = await live(1);
        clock.set(T0.add({ hours: 25 }));
        await new EditProductReview(gate, deps).execute(customerCtx(), {
          reviewId: liveId,
          body: `This is ${blocked} now`,
        });
        expect(updates()).toEqual(['held:none']);
      });

      it('tells the author of a release, a hide or removal with its reason, and a restore', async () => {
        const a = await held(1);
        const b = await live(2, OTHER);
        outbox.appended.length = 0;
        expect((await moderate(a, 'publish', 'checked-ok')).ok).toBe(true);
        expect((await moderate(a, 'hide', 'spam')).ok).toBe(true);
        expect((await moderate(a, 'restore', 'hidden-in-error')).ok).toBe(true);
        expect((await removeIt(b, 'defamatory')).ok).toBe(true);
        expect(updates()).toEqual([
          'published:none',
          'hidden:spam',
          'restored:none',
          'removed:defamatory',
        ]);
      });

      it('tells nothing when a moderation action is refused', async () => {
        const a = await held(1);
        outbox.appended.length = 0;
        stepUp.proofs = 0;
        expect((await moderate(a, 'hide', 'spam')).ok).toBe(false);
        expect(updates()).toEqual([]);
      });
    });

    it('lists held, reported and actioned reviews with counts, newest first, in pages', async () => {
      const a = await held(1);
      clock.set(T0.add({ minutes: 1 }));
      const b = await held(2);
      clock.set(T0.add({ minutes: 2 }));
      const c = await live(3, OTHER);
      reviews.reports.push({ reviewId: c, reasonCode: 'abusive', status: 'open' });
      const first = await queue({ tab: 'held', limit: 1 });
      expect(first).toMatchObject({
        ok: true,
        value: {
          tab: 'held',
          counts: { held: 2, reported: 1, actioned: 0 },
          items: [{ id: b, status: 'held', openReports: 0 }],
        },
      });
      if (!first.ok || first.value.nextCursor === null) throw new Error('no next page');
      expect(first.value.items[0]!.signalCodes).toContain('profanity');
      const second = await queue({ tab: 'held', limit: 1, cursor: first.value.nextCursor });
      expect(second).toMatchObject({ ok: true, value: { items: [{ id: a }], nextCursor: null } });
      expect(await queue({ tab: 'reported' })).toMatchObject({
        ok: true,
        value: { items: [{ id: c, openReports: 1 }] },
      });
    });

    it('names the blocked word category of a held review, never as a signal code (phase 4)', async () => {
      const political = '11111111-1111-4111-8111-111111111111';
      const archived = '22222222-2222-4222-8222-222222222222';
      deps = {
        ...deps,
        blockedWordCategories: {
          categoriesIn: (_context, text) =>
            text.toLowerCase().includes(blocked.toLowerCase()) ? [political, archived] : [],
          categoryName: (_market, categoryId) => (categoryId === political ? 'Political' : null),
        },
      };
      const a = await held(1);
      expect(reviews.signals.filter((s) => s.subjectId === a).map((s) => s.code)).toEqual([
        'profanity',
        `bwc-${political}`,
        `bwc-${archived}`,
      ]);
      const listed = await queue({ tab: 'held' });
      expect(listed.ok && listed.value.items[0]).toMatchObject({
        signalCodes: ['profanity'],
        blockedWordCategories: ['Political'],
      });
      const one = await view(a);
      expect(one.ok && one.value).toMatchObject({
        signalCodes: ['profanity'],
        blockedWordCategories: ['Political'],
      });
    });

    it('is for admins with the permission only, and refuses a bad tab, cursor or limit', async () => {
      expect(await queue({}, customerCtx())).toEqual(err({ code: 'access.denied' }));
      expect(await queue({}, actingAs(adminCtx()))).toEqual(err({ code: 'access.denied' }));
      expect(await queue({ tab: 'flagged', cursor: 'x', limit: 0 })).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'tab', code: 'value' },
            { path: 'cursor', code: 'format' },
            { path: 'limit', code: 'range' },
          ],
        }),
      );
    });

    it('works while the Market switch is off', async () => {
      const a = await held(1);
      setting.status('off');
      expect((await queue()).ok).toBe(true);
      expect((await view(a)).ok).toBe(true);
      expect((await moderate(a, 'hide', 'spam')).ok).toBe(true);
    });

    it('shows one review with its reports, signals, history and the actions that apply', async () => {
      const a = await held(1);
      reviews.reports.push({ reviewId: a, reasonCode: 'abusive', status: 'open' });
      reviews.reports.push({ reviewId: a, reasonCode: 'abusive', status: 'open' });
      const shown = await view(a);
      expect(shown).toMatchObject({
        ok: true,
        value: {
          id: a,
          status: 'held',
          openReports: 2,
          reportReasons: [{ reasonCode: 'abusive', count: 2 }],
          history: [{ action: 'auto-hold', byModerator: false }],
          allowedActions: ['publish', 'hide', 'remove', 'dismiss-reports'],
        },
      });
      expect(await view(id(0xdead))).toEqual(err({ code: 'reviews.not-found' }));
      expect(
        await new ViewModerationReview(gate, deps).execute(adminCtx(), { reviewId: 'x' }),
      ).toEqual(err({ code: 'validation.failed', fields: [{ path: 'reviewId', code: 'format' }] }));
    });

    it('publishes a held review: public, counted in the summary, logged by the moderator', async () => {
      const a = await held(1);
      expect((await list(1)).ok && (await list(1))).toMatchObject({ value: { reviews: [] } });
      const done = await moderate(a, 'publish', 'checked-ok');
      expect(done).toMatchObject({ ok: true, value: { status: 'published' } });
      expect((await productSummary(1)).count).toBe(1);
      expect(reviews.actions.at(-1)).toMatchObject({
        action: 'publish',
        actorAccountId: ADMIN,
        reasonCode: 'checked-ok',
        fromStatus: 'held',
        toStatus: 'published',
      });
      expect(stepUp.spent).toContain('reviews.review.moderate');
    });

    it('hides and restores, drops and returns the stars, and closes the reports it acted on', async () => {
      const a = await live(1);
      expect((await productSummary(1)).count).toBe(1);
      reviews.reports.push({ reviewId: a, reasonCode: 'spam', status: 'open' });
      const hid = await moderate(a, 'hide', 'spam');
      expect(hid).toMatchObject({
        ok: true,
        value: { status: 'hidden', openReports: 0, allowedActions: ['restore', 'remove'] },
      });
      expect(reviews.reports[0]!.status).toBe('actioned');
      expect((await productSummary(1)).count).toBe(0);
      expect(await moderate(a, 'restore', 'hidden-in-error')).toMatchObject({
        ok: true,
        value: { status: 'published' },
      });
      expect((await productSummary(1)).count).toBe(1);
    });

    it('removes only with the remove use case, for good, and a removed review cannot come back', async () => {
      const a = await live(1);
      expect(await moderate(a, 'remove', 'illegal')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'action', code: 'value' }] }),
      );
      expect(await removeIt(a, 'spam')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'value' }] }),
      );
      expect(await removeIt(a, 'defamatory')).toMatchObject({
        ok: true,
        value: { status: 'removed', allowedActions: [] },
      });
      expect(await moderate(a, 'restore', 'reinstated')).toEqual(
        err({ code: 'reviews.not-moderatable' }),
      );
      expect(await moderate(a, 'publish', 'checked-ok')).toEqual(
        err({ code: 'reviews.not-moderatable' }),
      );
    });

    it('refuses an action the status does not allow, a reason of another action and bad input', async () => {
      const a = await live(1);
      expect(await moderate(a, 'publish', 'checked-ok')).toEqual(
        err({ code: 'reviews.not-moderatable' }),
      );
      expect(await moderate(a, 'hide', 'checked-ok')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'value' }] }),
      );
      // No reason exists for a negative review.
      expect(await moderate(a, 'hide', 'negative')).toMatchObject({ ok: false });
      expect(await moderate(a, 'dismiss-reports', 'duplicate')).toEqual(
        err({ code: 'reviews.not-moderatable' }),
      );
      expect(await moderate(id(0xdead), 'hide', 'spam')).toEqual(
        err({ code: 'reviews.not-found' }),
      );
      expect(reviews.productReviews.get(a)!.status).toBe('published');
    });

    it('needs the two-step proof for a change and commits nothing without it', async () => {
      const a = await live(1);
      stepUp.proofs = 0;
      const before = reviews.actions.length;
      expect(await moderate(a, 'hide', 'spam')).toEqual(
        err({ code: 'second-factor.required', actionKey: 'reviews.review.moderate' }),
      );
      expect(await removeIt(a, 'illegal')).toEqual(
        err({ code: 'second-factor.required', actionKey: 'reviews.review.moderate' }),
      );
      expect(reviews.productReviews.get(a)!.status).toBe('published');
      expect(reviews.actions).toHaveLength(before);
      // A refused status does not use a proof up.
      stepUp.proofs = 1;
      expect(await moderate(a, 'restore', 'reinstated')).toEqual(
        err({ code: 'reviews.not-moderatable' }),
      );
      expect(stepUp.proofs).toBe(1);
    });

    it('dismisses reports with no proof and no status change', async () => {
      const a = await live(1);
      reviews.reports.push({ reviewId: a, reasonCode: 'irrelevant', status: 'open' });
      stepUp.proofs = 0;
      const done = await moderate(a, 'dismiss-reports', 'not-against-policy');
      expect(done).toMatchObject({ ok: true, value: { status: 'published', openReports: 0 } });
      expect(reviews.reports[0]!.status).toBe('dismissed');
      expect(reviews.actions.filter((x) => x.actorAccountId !== null)).toHaveLength(0);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'reviews.review.moderated',
        after: { action: 'dismiss-reports', stepUpSessionId: null },
      });
    });

    it('audits codes only: never the text, the title or the author', async () => {
      const a = await live(1);
      await moderate(a, 'hide', 'abusive');
      const text = JSON.stringify(audit.entries.at(-1));
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'reviews.review.moderated',
        targetId: a,
        before: { status: 'published' },
        after: { status: 'hidden', action: 'hide', reasonCode: 'abusive' },
      });
      expect(text).not.toContain('Arrived fresh');
      expect(text).not.toContain(BUYER);
    });

    it('does not count a moderator publish against the author daily limit', async () => {
      const limit = rules.maxSubmissionsPerAccountPerDay;
      const a = await held(1);
      for (let n = 2; n <= limit; n += 1) bought(n);
      // The held submit counted 1. Publishing it as a moderator adds nothing.
      await moderate(a, 'publish', 'checked-ok');
      for (let n = 2; n <= limit; n += 1) expect((await submit(n)).ok).toBe(true);
      bought(limit + 1);
      expect(await submit(limit + 1)).toEqual(err({ code: 'reviews.rate-limited' }));
    });

    it('a hidden review cannot be rewritten after the author deletes it', async () => {
      const a = await live(1);
      await moderate(a, 'hide', 'spam');
      expect((await remove(a)).ok).toBe(true);
      expect(await submit(1)).toEqual(err({ code: 'reviews.already-reviewed' }));
    });
  });

  describe('maintenance', () => {
    it('rebuilds drifted summaries from the published rows, and does nothing while off', async () => {
      bought(1);
      expect(await new RebuildRatingSummaries(gate, deps).execute(system, {})).toEqual(
        ok({ rebuilt: 0 }),
      );
      switchOn();
      await submitted(1);
      reviews.productSummaries.set(product(1), {
        count: 40,
        sum: 40,
        histogram: [40, 0, 0, 0, 0],
        rebuiltAt: null,
      });
      expect(await new RebuildRatingSummaries(gate, deps).execute(system, {})).toMatchObject({
        ok: true,
      });
      expect(await productSummary(1)).toMatchObject({ count: 1, averageTimes100: 500 });
      // Twice gives the same numbers.
      const writes = reviews.summaryWrites;
      expect(await new RebuildRatingSummaries(gate, deps).execute(system, {})).toEqual(
        ok({ rebuilt: 0 }),
      );
      // Rows whose numbers did not change are not written again.
      expect(reviews.summaryWrites).toBe(writes);
      expect(await productSummary(1)).toMatchObject({ count: 1, averageTimes100: 500 });
    });

    it('detaches a deleted account: reviews stay as Former customer, on or off, twice safely', async () => {
      switchOn();
      bought(1);
      await submitted(1);
      bought(2);
      await rate(2);
      setting.status('off');
      const first = await new DetachAuthor(gate, deps).execute(system, { accountId: BUYER });
      expect(first).toEqual(ok({ reviews: 1, ratings: 1 }));
      // N11: the order ids are dropped too, ordering still ties them to the person.
      expect([...reviews.productReviews.values()].map((r) => r.lastSellerOrderId)).toEqual([null]);
      expect([...reviews.sellerRatings.values()].map((r) => r.sellerOrderId)).toEqual([null]);
      expect(await new DetachAuthor(gate, deps).execute(system, { accountId: BUYER })).toEqual(
        ok({ reviews: 0, ratings: 0 }),
      );
      setting.status('on');
      const page = await list(1);
      if (!page.ok) throw new Error();
      expect(page.value.reviews[0]!.author).toEqual({ kind: 'former-customer' });
      expect(page.value.reviews[0]!.body).toBe('Arrived fresh and tasted great');
      expect(await new DetachAuthor(gate, deps).execute(system, { accountId: 'x' })).toMatchObject({
        ok: false,
      });
    });

    it('is reachable for other modules through the facade, with the caller context unchanged', async () => {
      switchOn();
      bought(1);
      await submitted(1);
      const facade = new ReviewsFacadeImplementation(
        new ViewProductSummary(gate, deps),
        new ViewSellerSummary(gate, deps),
        new DetachAuthor(gate, deps),
        new ListProductRatingTotals(gate, deps),
        new CountSellerReviews(gate, deps),
        new CountMarketReviews(gate, deps),
        new ViewSellerOrderReviewState(gate, deps),
        new ListRecentlyHelpfulReviews(gate, deps),
      );
      expect(await facade.productSummary(anonymous, product(1))).toMatchObject({
        ok: true,
        value: { count: 1 },
      });
      expect(await facade.sellerSummary(anonymous, SELLER)).toMatchObject({
        ok: true,
        value: { count: 0, averageTimes100: null },
      });
      expect(await facade.detachAuthor(system, BUYER)).toEqual(ok({ reviews: 1, ratings: 0 }));
    });
  });

  describe('review request state (phase 5)', () => {
    const state = (n: number, context = system, daysAgo = 1, accountId = BUYER) =>
      new ViewSellerOrderReviewState(gate, deps).execute(context, {
        accountId,
        sellerOrderId: sellerOrder(n),
        deliveredAt: T0.subtract({ hours: 24 * daysAgo }).toString(),
      });

    it('is open for a delivery in the window that the buyer has not reviewed or rated', async () => {
      switchOn();
      bought(1);
      expect(await state(1)).toEqual(ok('open'));
    });

    it('is reviewed once the buyer reviewed a product of the seller order, or rated it', async () => {
      switchOn();
      bought(1);
      bought(2);
      await submitted(1);
      expect(await state(1)).toEqual(ok('reviewed'));
      const rated = await rate(2);
      expect(rated.ok).toBe(true);
      expect(await state(2)).toEqual(ok('reviewed'));
      expect(await state(2, system, 1, OTHER)).toEqual(ok('open'));
    });

    it('is open again after the buyer deleted their review', async () => {
      switchOn();
      bought(1);
      const review = await submitted(1);
      expect((await remove(review.review.id)).ok).toBe(true);
      expect(await state(1)).toEqual(ok('open'));
    });

    it('is closed past the review window', async () => {
      switchOn();
      bought(1, rules.reviewWindowDays + 1);
      expect(await state(1, system, rules.reviewWindowDays + 1)).toEqual(ok('closed'));
    });

    it('is closed unless reviews are on for everyone', async () => {
      bought(1);
      for (const status of ['off', 'internal', 'read-only'] as const) {
        setting.status(status);
        expect(await state(1)).toEqual(ok('closed'));
      }
      switchOn();
      setting.set('reviews-emergency-stop', 'on');
      expect(await state(1)).toEqual(ok('closed'));
    });

    it('answers the system actor only, and refuses a malformed request', async () => {
      switchOn();
      bought(1);
      expect(await state(1, customerCtx())).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await new ViewSellerOrderReviewState(gate, deps).execute(system, {
          accountId: 'x',
          sellerOrderId: sellerOrder(1),
          deliveredAt: 'yesterday',
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  describe('recently helpful reviews (phase 5b)', () => {
    const recent = (input: object, context = system) =>
      new ListRecentlyHelpfulReviews(gate, deps).execute(context, input);
    const voteOn = (reviewId: Id<'ProductReview'>, account: Id<'Account'>) =>
      new CastHelpfulVote(gate, deps).execute(customerCtx(account), {
        reviewId: reviews.publicIdOf(reviewId),
      });

    it('names the published reviews voted on since the instant, with author and count now', async () => {
      switchOn();
      bought(1);
      bought(2);
      const first = (await submitted(1)).review.id;
      const second = (await submitted(2)).review.id;
      clock.set(T0.add({ hours: 1 }));
      expect((await voteOn(first, OTHER)).ok).toBe(true);
      expect((await voteOn(first, id<'Account'>(0xf01))).ok).toBe(true);
      clock.set(T0.add({ hours: 240 }));
      expect((await voteOn(second, OTHER)).ok).toBe(true);

      const all = await recent({ since: T0.toString() });
      expect(all.ok && all.value.next).toBe(null);
      expect(
        all.ok && [...all.value.items].sort((a, b) => a.productId.localeCompare(b.productId)),
      ).toEqual([
        { reviewId: first, productId: product(1), accountId: BUYER, helpfulCount: 2 },
        { reviewId: second, productId: product(2), accountId: BUYER, helpfulCount: 1 },
      ]);
      // Only the votes since the instant count; the review's total is still the whole count.
      const lately = await recent({ since: T0.add({ hours: 120 }).toString() });
      expect(lately).toEqual(
        ok({
          items: [{ reviewId: second, productId: product(2), accountId: BUYER, helpfulCount: 1 }],
          next: null,
        }),
      );
      // Pages in id order with a cursor.
      const one = await recent({ since: T0.toString(), limit: 1 });
      if (!one.ok) throw new Error();
      expect(one.value.items).toHaveLength(1);
      expect(one.value.next).toBe(one.value.items[0]!.reviewId);
      const rest = await recent({ since: T0.toString(), after: one.value.next, limit: 1 });
      if (!rest.ok) throw new Error();
      expect(rest.value.items.map((item) => item.reviewId)).not.toContain(one.value.next);
    });

    it('names nobody while reviews are not on for everyone, nor a detached author', async () => {
      switchOn();
      bought(1);
      const mine = (await submitted(1)).review.id;
      expect((await voteOn(mine, OTHER)).ok).toBe(true);
      for (const status of ['off', 'internal', 'read-only'] as const) {
        setting.status(status);
        expect(await recent({ since: T0.toString() })).toEqual(ok({ items: [], next: null }));
      }
      switchOn();
      expect((await new DetachAuthor(gate, deps).execute(system, { accountId: BUYER })).ok).toBe(
        true,
      );
      expect(await recent({ since: T0.toString() })).toEqual(ok({ items: [], next: null }));
    });

    it('answers the system actor only, and refuses a malformed request', async () => {
      switchOn();
      expect(await recent({ since: T0.toString() }, customerCtx())).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      for (const bad of [
        {},
        { since: 'yesterday' },
        { since: T0.toString(), limit: 501 },
        { since: T0.toString(), after: 'x' },
      ]) {
        expect(await recent(bad)).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
    });
  });

  describe('seller health feed', () => {
    const count = (input: object, context = system) =>
      new CountSellerReviews(gate, deps).execute(context, input);
    const win = (from: Temporal.Instant, to: Temporal.Instant) => ({
      from: from.toString(),
      to: to.toString(),
    });
    const around = win(T0.subtract({ hours: 1 }), T0.add({ hours: 1 }));

    it('counts the seller reviews published in each window and their stars, in order', async () => {
      switchOn();
      bought(1);
      bought(2);
      await submitted(1, { rating: 5 });
      await submitted(2, { rating: 3 });

      const read = await count({
        sellerId: SELLER,
        windows: [
          around,
          win(T0.subtract({ hours: 48 }), T0.subtract({ hours: 24 })),
          win(T0.add({ hours: 1 }), T0.add({ hours: 2 })),
        ],
      });

      expect(read).toEqual(
        ok([
          { reviews: 2, starsSum: 8 },
          { reviews: 0, starsSum: 0 },
          { reviews: 0, starsSum: 0 },
        ]),
      );
    });

    it('counts only the asked seller', async () => {
      switchOn();
      bought(1);
      await submitted(1, { rating: 4 });

      const other = await count({
        sellerId: 'a0000000-0000-7000-8000-000000000999',
        windows: [around],
      });

      expect(other).toEqual(ok([{ reviews: 0, starsSum: 0 }]));
    });

    it('answers only the system, refuses bad windows and is off while reviews are off', async () => {
      const input = { sellerId: SELLER, windows: [around] };
      expect(await count(input)).toEqual(err({ code: 'reviews.disabled' }));
      switchOn();
      expect(await count(input, customerCtx())).toEqual(err({ code: 'access.denied' }));
      expect(await count(input, anonymous)).toEqual(err({ code: 'access.denied' }));
      expect(await count({ sellerId: SELLER, windows: [win(T0, T0)] })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'windows.0.to', code: 'range' }] },
      });
      expect(
        await count({ sellerId: SELLER, windows: [{ from: 'yesterday', to: 'today' }] }),
      ).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await count({ sellerId: SELLER, windows: [] })).toMatchObject({ ok: false });
      expect(await count({ sellerId: SELLER, windows: Array(9).fill(around) })).toMatchObject({
        ok: false,
      });
    });
  });

  describe('market review counts for the admin dashboard', () => {
    const countMarket = (input: object, context = adminCtx()) =>
      new CountMarketReviews(gate, deps).execute(context, input);
    const win = (from: Temporal.Instant, to: Temporal.Instant) => ({
      from: from.toString(),
      to: to.toString(),
    });
    const around = win(T0.subtract({ hours: 1 }), T0.add({ hours: 1 }));

    it("counts every seller's reviews published in each window, by rating, in order", async () => {
      switchOn();
      bought(1);
      bought(2, 1, BUYER, SELLER_2);
      await submitted(1, { rating: 5 });
      await submitted(2, { rating: 3 });

      const read = await countMarket({
        windows: [
          around,
          win(T0.subtract({ hours: 48 }), T0.subtract({ hours: 24 })),
          win(T0.add({ hours: 1 }), T0.add({ hours: 2 })),
        ],
      });

      expect(read).toEqual(
        ok([
          { reviews: 2, starsSum: 8, histogram: [0, 0, 1, 0, 1] },
          { reviews: 0, starsSum: 0, histogram: [0, 0, 0, 0, 0] },
          { reviews: 0, starsSum: 0, histogram: [0, 0, 0, 0, 0] },
        ]),
      );
    });

    it('answers a platform admin only, refuses bad windows and is off while reviews are off', async () => {
      const input = { windows: [around] };
      expect(await countMarket(input)).toEqual(err({ code: 'reviews.disabled' }));
      switchOn();
      expect(await countMarket(input, customerCtx())).toEqual(err({ code: 'access.denied' }));
      expect(await countMarket(input, anonymous)).toEqual(err({ code: 'access.unauthenticated' }));
      expect(await countMarket(input, system)).toEqual(err({ code: 'access.denied' }));
      expect(await countMarket({ windows: [win(T0, T0)] })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'windows.0.to', code: 'range' }] },
      });
      expect(await countMarket({ windows: [{ from: 'yesterday', to: 'today' }] })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await countMarket({ windows: [] })).toMatchObject({ ok: false });
      expect(await countMarket({ windows: Array(5).fill(around) })).toMatchObject({ ok: false });
    });

    it('does not count a review that was hidden after it was published', async () => {
      switchOn();
      bought(1);
      const review = await submitted(1, { rating: 4 });
      expect(await countMarket({ windows: [around] })).toEqual(
        ok([{ reviews: 1, starsSum: 4, histogram: [0, 0, 0, 1, 0] }]),
      );
      expect(
        (
          await new ModerateReview(gate, deps).execute(adminCtx(), {
            reviewId: review.review.id,
            action: 'hide',
            reasonCode: 'spam',
          })
        ).ok,
      ).toBe(true);
      expect(await countMarket({ windows: [around] })).toEqual(
        ok([{ reviews: 0, starsSum: 0, histogram: [0, 0, 0, 0, 0] }]),
      );
    });
  });

  // ---- package 5: helpful votes, overlap signals, rating totals ----------------------------

  describe('package 5', () => {
    beforeEach(switchOn);

    const publicIdOf = (reviewId: Id<'ProductReview'>) => reviews.publicIdOf(reviewId);
    const vote = (reviewId: Id<'ProductReview'>, account = OTHER) =>
      new CastHelpfulVote(gate, deps).execute(customerCtx(account), {
        reviewId: publicIdOf(reviewId),
      });
    const unvote = (reviewId: Id<'ProductReview'>, account = OTHER) =>
      new RemoveHelpfulVote(gate, deps).execute(customerCtx(account), {
        reviewId: publicIdOf(reviewId),
      });
    /** A review of product n written by `account` (a fresh buyer of that product). */
    const reviewBy = async (account: Id<'Account'>, n: number, minute = 0) => {
      bought(n, 1, account);
      clock.set(T0.add({ minutes: minute }));
      const result = await new SubmitProductReview(gate, deps).execute(customerCtx(account), {
        productId: product(n),
        rating: 4,
        body: 'Arrived fresh and tasted great',
      });
      if (!result.ok) throw new Error(`submit refused: ${result.error.code}`);
      return result.value.review.id;
    };

    describe('buyer reports (reviews v2 phase 3)', () => {
      const report = (reviewId: Id<'ProductReview'>, account = OTHER, reasonCode = 'abusive') =>
        new ReportReviewAsBuyer(gate, deps).execute(customerCtx(account), {
          reviewId: publicIdOf(reviewId),
          reasonCode,
        });
      const statusesOf = (reviewId: Id<'ProductReview'>) =>
        reviews.sellerReports
          .filter((r) => r.reviewId === reviewId)
          .map((r) => reviews.reportStatus.get(r.id));
      const reportedEvents = () =>
        outbox.appended.filter((e) => e.type === 'reviews.review-reported.v1').length;

      it('waits below the Market number, then opens every report together with one notice', async () => {
        const review = await reviewBy(BUYER, 1);
        const before = reportedEvents();
        expect(await report(review)).toEqual(ok({ reported: true }));
        expect(statusesOf(review)).toEqual(['waiting']);
        expect(reportedEvents()).toBe(before);
        // The same buyer again changes nothing.
        expect(await report(review, OTHER, 'fake')).toEqual(ok({ reported: true }));
        expect(statusesOf(review)).toEqual(['waiting']);
        // The second buyer reaches the default number (2).
        expect(await report(review, id<'Account'>(0xb3), 'fake')).toEqual(ok({ reported: true }));
        expect(statusesOf(review)).toEqual(['open', 'open']);
        expect(reportedEvents()).toBe(before + 1);
        // Once in the queue, a further report opens at once and raises no second notice.
        expect(await report(review, id<'Account'>(0xb4))).toEqual(ok({ reported: true }));
        expect(statusesOf(review)).toEqual(['open', 'open', 'open']);
        expect(reportedEvents()).toBe(before + 1);
        // The review itself stays published.
        expect(reviews.productReviews.get(review)!.status).toBe('published');
      });

      it('follows the live number and reasons, and is off with its switch', async () => {
        const review = await reviewBy(BUYER, 1);
        setting.set('reviews-buyer-report-threshold', '1');
        expect(await report(review)).toEqual(ok({ reported: true }));
        expect(statusesOf(review)).toEqual(['open']);
        setting.set('reviews-buyer-report-reason-fake', 'off');
        expect(await report(review, id<'Account'>(0xb3), 'fake')).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'unknown' }] }),
        );
        // A store's reason is not a buyer's.
        expect(await report(review, id<'Account'>(0xb3), 'extortion')).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
        setting.set('reviews-buyer-report', 'off');
        expect(await report(review, id<'Account'>(0xb3))).toEqual(
          err({ code: 'reviews.disabled' }),
        );
      });

      it('tells the page which reasons to offer, none while buyer reports are off or read-only', async () => {
        await reviewBy(BUYER, 1);
        const summary = () =>
          new ViewProductSummary(gate, deps).execute(anonymous, { productId: product(1) });
        expect(await summary()).toMatchObject({
          ok: true,
          value: { reportReasons: ['personal-information', 'abusive', 'irrelevant', 'fake'] },
        });
        setting.set('reviews-buyer-report-reason-irrelevant', 'off');
        expect(await summary()).toMatchObject({
          ok: true,
          value: { reportReasons: ['personal-information', 'abusive', 'fake'] },
        });
        setting.status('read-only');
        expect(await summary()).toMatchObject({ ok: true, value: { reportReasons: [] } });
        setting.status('on');
        setting.set('reviews-buyer-report', 'off');
        expect(await summary()).toMatchObject({ ok: true, value: { reportReasons: [] } });
      });

      it('refuses the author, a member of the seller, an unknown or unpublished review, a guest and acting-as', async () => {
        const review = await reviewBy(BUYER, 1);
        expect(await report(review, BUYER)).toEqual(err({ code: 'reviews.own-review' }));
        affinity.tied.add(`${OTHER}:${SELLER}`);
        expect(await report(review)).toEqual(err({ code: 'reviews.own-store' }));
        affinity.tied.clear();
        expect(
          await new ReportReviewAsBuyer(gate, deps).execute(customerCtx(OTHER), {
            reviewId: '00000000-0000-4000-8000-000000000000',
            reasonCode: 'abusive',
          }),
        ).toEqual(err({ code: 'reviews.not-found' }));
        const held = await reviewBy(id<'Account'>(0xb4), 2);
        const stored = reviews.productReviews.get(held)!;
        reviews.productReviews.set(held, { ...stored, status: 'held' });
        expect(await report(held)).toEqual(err({ code: 'reviews.not-found' }));
        expect(
          await new ReportReviewAsBuyer(gate, deps).execute(anonymous, {
            reviewId: publicIdOf(review),
            reasonCode: 'abusive',
          }),
        ).toEqual(err({ code: 'access.unauthenticated' }));
        expect(
          await new ReportReviewAsBuyer(gate, deps).execute(actingAs(customerCtx(OTHER)), {
            reviewId: publicIdOf(review),
            reasonCode: 'abusive',
          }),
        ).toEqual(err({ code: 'access.denied' }));
        expect(statusesOf(review)).toEqual([]);
      });

      it('limits an account to 20 reports a day and rolls the one over it back', async () => {
        const ids: Id<'ProductReview'>[] = [];
        for (let n = 1; n <= 21; n += 1) {
          ids.push(await reviewBy(id<'Account'>(0xc00 + n), n));
        }
        // Twenty-one new reviewers of one seller in a day hold the last review (the burst signal);
        // publish it so it can be reported.
        for (const review of ids) {
          reviews.productReviews.set(review, {
            ...reviews.productReviews.get(review)!,
            status: 'published',
          });
        }
        clock.set(T0.add({ minutes: 30 }));
        for (const review of ids.slice(0, 20)) {
          expect(await report(review)).toEqual(ok({ reported: true }));
        }
        // The in-memory unit of work does not roll back, so only the answer is checked here; the
        // database spec checks the rollback.
        expect(await report(ids[20]!)).toEqual(err({ code: 'reviews.rate-limited' }));
      });
    });

    describe('quick tags (reviews v2 phase 3)', () => {
      it('stores offered tags in list order, refuses unknown, repeated or too many, and edits them', async () => {
        switchOn();
        bought(1);
        const created = await submitted(1, { tags: ['damaged', 'fresh'] });
        expect(created.review.tags).toEqual(['fresh', 'damaged']);
        expect(await submit(2, { tags: ['tasty'] })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'tags', code: 'unknown' }] }),
        );
        bought(2);
        expect(await submit(2, { tags: ['fresh', 'fresh'] })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'tags', code: 'duplicate' }] }),
        );
        expect(
          await submit(2, { tags: ['fresh', 'damaged', 'good-value', 'well-packed'] }),
        ).toEqual(err({ code: 'validation.failed', fields: [{ path: 'tags', code: 'too-many' }] }));
        // A tags-only edit replaces the tags, up to the Market's live number.
        setting.set('reviews-quick-tags-max', '4');
        const edited = await edit(created.review.id, {
          tags: ['would-buy-again', 'fresh', 'damaged', 'good-value'],
        });
        expect(edited).toMatchObject({
          ok: true,
          value: { tags: ['fresh', 'good-value', 'would-buy-again', 'damaged'] },
        });
        expect(reviews.productReviews.get(created.review.id)!.tags).toEqual([
          'fresh',
          'good-value',
          'would-buy-again',
          'damaged',
        ]);
      });

      it('refuses tags while switched off, and hides a tag the Market switched off', async () => {
        switchOn();
        bought(1);
        const created = await submitted(1, { tags: ['fresh', 'short-dated'] });
        setting.set('reviews-quick-tag-short-dated', 'off');
        const page = await list(1);
        expect(page.ok && page.value.reviews[0]!.tags).toEqual(['fresh']);
        setting.set('reviews-quick-tags', 'off');
        bought(2);
        expect(await submit(2, { tags: ['fresh'] })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'tags', code: 'not-allowed' }] }),
        );
        const hidden = await list(1);
        expect(hidden.ok && hidden.value.reviews[0]!.tags).toEqual([]);
        expect(reviews.productReviews.get(created.review.id)!.tags).toEqual([
          'fresh',
          'short-dated',
        ]);
      });

      it('counts tags on the summary, filters the list by a tag and offers tags to the writer', async () => {
        switchOn();
        bought(1, 1);
        await submitted(1, { tags: ['fresh', 'damaged'] });
        const second = await reviewBy(id<'Account'>(0xb7), 1);
        await new EditProductReview(gate, deps).execute(customerCtx(id<'Account'>(0xb7)), {
          reviewId: second,
          tags: ['fresh'],
        });
        const summary = await productSummary(1);
        expect(summary.tagCounts).toEqual([
          { tag: 'fresh', count: 2 },
          { tag: 'damaged', count: 1 },
        ]);
        expect(summary.quickTags).toHaveLength(8);
        const damaged = await list(1, { tag: 'damaged' });
        expect(damaged.ok && damaged.value.reviews).toHaveLength(1);
        expect(await list(1, { tag: 'tasty' })).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
        bought(3);
        const todo = await new ListToReview(gate, deps).execute(customerCtx(), {});
        expect(todo.ok && todo.value.quickTags).toEqual({
          offered: [
            'fresh',
            'well-packed',
            'arrived-cold',
            'good-value',
            'would-buy-again',
            'short-dated',
            'damaged',
            'not-fresh',
          ],
          max: 3,
        });
        setting.set('reviews-quick-tags', 'off');
        const off = await productSummary(1);
        expect(off.tagCounts).toEqual([]);
        expect(off.quickTags).toEqual([]);
      });
    });

    describe('helpful votes', () => {
      it('casts a vote once, answers a repeat the same, and takes it back', async () => {
        const review = await reviewBy(BUYER, 1);
        expect(await vote(review)).toEqual(
          ok({ reviewId: publicIdOf(review), helpfulCount: 1, voted: true }),
        );
        expect(await vote(review)).toEqual(
          ok({ reviewId: publicIdOf(review), helpfulCount: 1, voted: true }),
        );
        expect(await vote(review, id<'Account'>(0xb3))).toMatchObject({
          ok: true,
          value: { helpfulCount: 2 },
        });
        expect(await unvote(review)).toEqual(
          ok({ reviewId: publicIdOf(review), helpfulCount: 1, voted: false }),
        );
        // Taking back a vote that is not there is the same answer.
        expect(await unvote(review)).toMatchObject({ ok: true, value: { helpfulCount: 1 } });
      });

      it('shows the count in the public list, never who voted', async () => {
        const review = await reviewBy(BUYER, 1);
        await vote(review);
        const page = await list(1);
        if (!page.ok) throw new Error(page.error.code);
        expect(page.value.reviews[0]).toMatchObject({ helpfulCount: 1 });
        expect(JSON.stringify(page.value)).not.toContain(OTHER);
      });

      it('refuses the author, a member of the seller, an unknown or unpublished review, and a non-buyer', async () => {
        const review = await reviewBy(BUYER, 1);
        expect(await vote(review, BUYER)).toEqual(err({ code: 'reviews.own-review' }));
        affinity.tied.add(`${OTHER}:${SELLER}`);
        expect(await vote(review)).toEqual(err({ code: 'reviews.own-store' }));
        affinity.tied.clear();
        expect(
          await new CastHelpfulVote(gate, deps).execute(customerCtx(OTHER), {
            reviewId: '00000000-0000-4000-8000-000000000000',
          }),
        ).toEqual(err({ code: 'reviews.not-found' }));
        expect(
          await new CastHelpfulVote(gate, deps).execute(customerCtx(OTHER), { reviewId: 'x' }),
        ).toEqual(err({ code: 'reviews.not-found' }));
        // A held review is not public, so it cannot be voted on.
        const held = await reviewBy(id<'Account'>(0xb4), 2);
        const stored = reviews.productReviews.get(held)!;
        reviews.productReviews.set(held, { ...stored, status: 'held' });
        expect(await vote(held)).toEqual(err({ code: 'reviews.not-found' }));
        expect(await new CastHelpfulVote(gate, deps).execute(anonymous, { reviewId: 'x' })).toEqual(
          err({ code: 'access.unauthenticated' }),
        );
        expect(
          await new CastHelpfulVote(gate, deps).execute(actingAs(customerCtx(OTHER)), {
            reviewId: publicIdOf(review),
          }),
        ).toEqual(err({ code: 'access.denied' }));
        expect(reviews.helpfulCountOf(review)).toBe(0);
      });

      it('limits an account to the Market daily number of votes, and a vote taken back frees none', async () => {
        const limit = 2;
        const base = deps.policy;
        deps = {
          ...deps,
          policy: {
            settings: (m) => ({ ...base.settings(m)!, maxHelpfulVotesPerAccountPerDay: limit }),
          },
        };
        const targets: Id<'ProductReview'>[] = [];
        for (let n = 1; n <= limit + 1; n += 1) {
          targets.push(await reviewBy(id<'Account'>(0xc00 + n), n, n));
        }
        clock.set(T0.add({ hours: 1 }));
        for (const target of targets.slice(0, limit)) expect((await vote(target)).ok).toBe(true);
        const third = targets[limit]!;
        expect(await vote(third)).toEqual(err({ code: 'reviews.rate-limited' }));
        // (The real unit rolls the refused vote back; test/db checks that against PostgreSQL.)
        // An old vote at the limit still gets its real answer.
        expect(await vote(targets[0]!)).toMatchObject({ ok: true, value: { helpfulCount: 1 } });
        // The next day the account can vote again.
        clock.set(T0.add(DAY).add({ hours: 2 }));
        expect((await vote(third)).ok).toBe(true);
      });

      it('lists the most helpful first and pages without repeating or skipping a review', async () => {
        const authors = [1, 2, 3, 4].map((n) => id<'Account'>(0xe00 + n));
        const [r1, r2, r3, r4] = [
          await reviewBy(authors[0]!, 1, 1),
          await reviewBy(authors[1]!, 1, 2),
          await reviewBy(authors[2]!, 1, 3),
          await reviewBy(authors[3]!, 1, 4),
        ] as const;
        const voters = [1, 2, 3].map((n) => id<'Account'>(0xf00 + n));
        clock.set(T0.add({ hours: 1 }));
        // r3: three votes, r1: two, r4: one, r2: none. Newest first would be r4, r3, r2, r1.
        for (const voter of voters) await vote(r3, voter);
        for (const voter of voters.slice(0, 2)) await vote(r1, voter);
        await vote(r4, voters[0]);
        const seen: string[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 6; page += 1) {
          const result: Awaited<ReturnType<typeof list>> = await list(1, {
            sort: 'helpful',
            ...(cursor === null ? {} : { cursor }),
          });
          if (!result.ok) throw new Error(result.error.code);
          seen.push(...result.value.reviews.map((r) => r.id));
          cursor = result.value.nextCursor;
          if (cursor === null) break;
        }
        expect(seen).toEqual([r3, r1, r4, r2].map(publicIdOf));
        expect(await list(1, { sort: 'popular' })).toMatchObject({
          ok: false,
          error: { fields: [{ path: 'sort', code: 'value' }] },
        });
      });

      it('drops an account votes when the account is detached, and counts follow', async () => {
        const review = await reviewBy(BUYER, 1);
        await vote(review);
        await new DetachAuthor(gate, deps).execute(system, { accountId: OTHER });
        expect(reviews.helpfulCountOf(review)).toBe(0);
      });

      it('answers reviews.disabled while off and when the switch goes off between calls', async () => {
        const review = await reviewBy(BUYER, 1);
        setting.status('off');
        expect(await vote(review)).toEqual(err({ code: 'reviews.disabled' }));
        expect(await unvote(review)).toEqual(err({ code: 'reviews.disabled' }));
      });
    });

    describe('signals for the same address or payment fingerprint as the seller', () => {
      const facts = (extra: object = {}) => ({
        sameAddress: null,
        samePaymentFingerprint: null,
        ...extra,
      });
      const codesOf = () => reviews.signals.map((s) => s.code);

      it('holds a review that went to the seller address, with a code and no text, and does not refuse it', async () => {
        bought(1);
        overlap.bySellerOrder.set(sellerOrder(1), facts({ sameAddress: true }));
        const result = await submitted(1);
        expect(result.review.status).toBe('held');
        expect(codesOf()).toEqual(['same-address-as-seller']);
        expect(JSON.stringify(reviews.signals)).not.toContain('Arrived fresh');
        expect(reviews.actions.at(-1)).toMatchObject({ action: 'auto-hold', toStatus: 'held' });
        // Held means it is not in the product's numbers until a human looks.
        expect((await productSummary(1)).count).toBe(0);
      });

      it('raises the fingerprint signal, and both signals together with a text hit', async () => {
        bought(1);
        overlap.bySellerOrder.set(
          sellerOrder(1),
          facts({ sameAddress: true, samePaymentFingerprint: true }),
        );
        await submitted(1, { body: `${blocked} stuff` });
        expect(codesOf().sort()).toEqual(
          ['profanity', 'same-address-as-seller', 'same-payment-fingerprint'].sort(),
        );
      });

      it('publishes as usual when the source knows nothing, finds no overlap or is down', async () => {
        bought(1);
        bought(2);
        bought(3);
        overlap.bySellerOrder.set(
          sellerOrder(2),
          facts({ sameAddress: false, samePaymentFingerprint: false }),
        );
        expect((await submitted(1)).review.status).toBe('published');
        expect((await submitted(2)).review.status).toBe('published');
        overlap.failing = true;
        clock.set(T0.add(DAY).add({ minutes: 1 }));
        expect((await submitted(3)).review.status).toBe('published');
        expect(reviews.signals).toEqual([]);
      });

      it('records a seller rating signal without holding the rating', async () => {
        bought(1);
        overlap.bySellerOrder.set(sellerOrder(1), facts({ samePaymentFingerprint: true }));
        const rated = await rate(1);
        expect(rated).toMatchObject({ ok: true, value: { status: 'published' } });
        expect(reviews.signals).toMatchObject([
          { subject: 'seller-rating', code: 'same-payment-fingerprint' },
        ]);
      });
    });

    describe('signals for a staged order or a wave of new reviewers', () => {
      const codes = () => reviews.signals.map((x) => x.code);

      it('holds a review of an order delivered minutes after it was paid', async () => {
        offers.offers.set(offer(1), { productId: product(1), sellerId: SELLER });
        deliveries.add(BUYER, {
          sellerOrderId: sellerOrder(1),
          sellerId: SELLER,
          deliveredAt: T0.subtract({ hours: 24 }),
          paidAt: T0.subtract({ hours: 24, minutes: 2 }),
          offerIds: [offer(1)],
        });
        const result = await submitted(1);
        expect(result.review.status).toBe('held');
        expect(codes()).toEqual(['delivered-too-fast']);
      });

      it('holds the next review when twenty first-time reviewers wrote for the seller today', async () => {
        for (let i = 1; i <= 20; i += 1) {
          const account = id<'Account'>(0x900 + i);
          bought(10 + i, 1, account);
          const done = await submit(10 + i, {}, customerCtx(account));
          expect(done.ok).toBe(true);
        }
        bought(1);
        const result = await submitted(1);
        expect(result.review.status).toBe('held');
        expect(codes()).toContain('burst-of-new-reviewers');
      });

      it('tells the admins once, by the review that reaches the burst limit', async () => {
        for (let i = 1; i <= 19; i += 1) {
          const account = id<'Account'>(0x900 + i);
          bought(10 + i, 1, account);
          await submit(10 + i, {}, customerCtx(account));
        }
        const alerts = () =>
          outbox.appended.filter((event) => event.type === 'reviews.seller-review-alert-raised.v1');
        // Nineteen others so far: this review is the twentieth first-timer, no limit yet.
        bought(1);
        await submitted(1);
        expect(alerts()).toHaveLength(0);
        // Twenty others: this review reaches the limit and tells the admins.
        const next = id<'Account'>(0x9f0);
        bought(40, 1, next);
        await submit(40, {}, customerCtx(next));
        expect(alerts()).toHaveLength(1);
        expect(alerts()[0]!.payload).toEqual({ sellerId: SELLER, alert: 'burst' });
        // The next one is over the limit, held, and says nothing more.
        const later = id<'Account'>(0x9f1);
        bought(41, 1, later);
        await submit(41, {}, customerCtx(later));
        expect(alerts()).toHaveLength(1);
      });

      it('does not count a reviewer who wrote before the window, or fewer than twenty', async () => {
        for (let i = 1; i <= 19; i += 1) {
          const account = id<'Account'>(0x900 + i);
          bought(10 + i, 1, account);
          await submit(10 + i, {}, customerCtx(account));
        }
        bought(1);
        expect((await submitted(1)).review.status).toBe('published');
        expect(codes()).not.toContain('burst-of-new-reviewers');
      });
    });

    describe('star totals for search', () => {
      const totals = (input: object = {}, context: CallContext = system) =>
        new ListProductRatingTotals(gate, deps).execute(context, input);

      it('lists the totals of products with published reviews, in pages by product id', async () => {
        for (let n = 1; n <= 3; n += 1) await reviewBy(id<'Account'>(0x900 + n), n, n);
        await reviewBy(id<'Account'>(0x910), 3, 5);
        const first = await totals({ limit: 2 });
        if (!first.ok) throw new Error(first.error.code);
        expect(first.value.items).toEqual([
          { productId: product(1), count: 1, sum: 4 },
          { productId: product(2), count: 1, sum: 4 },
        ]);
        expect(first.value.next).toBe(product(2));
        const second = await totals({ limit: 2, after: first.value.next });
        expect(second).toEqual(
          ok({ items: [{ productId: product(3), count: 2, sum: 8 }], next: null }),
        );
      });

      it('leaves out a product whose only review was deleted', async () => {
        const review = await reviewBy(BUYER, 1);
        await remove(review);
        expect(await totals()).toEqual(ok({ items: [], next: null }));
      });

      it('is reviews.disabled while off, refuses bad input, and is for the system only', async () => {
        expect(await totals({ limit: 0 })).toMatchObject({ ok: false });
        expect(await totals({ after: 'x' })).toMatchObject({
          ok: false,
          error: { fields: [{ path: 'after', code: 'format' }] },
        });
        expect(await totals({}, customerCtx())).toEqual(err({ code: 'access.denied' }));
        setting.status('off');
        expect(await totals()).toEqual(err({ code: 'reviews.disabled' }));
      });
    });
  });
});
