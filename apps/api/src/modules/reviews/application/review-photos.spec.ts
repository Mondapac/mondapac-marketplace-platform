import { err, parseId, Temporal } from '@mondapac/shared-kernel';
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
  FakeDeliveries,
  FakeNames,
  FakeOffers,
  FakeOverlap,
  FakeStepUp,
  MemoryReviewPhotoFiles,
  MemoryReviewPhotos,
  MemoryReplyTemplates,
  MemoryReviews,
  MemoryReviewsSetting,
} from '../../../../test/support/reviews-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { REVIEWS_AUDIT_ACTIONS } from '../domain/audit';
import { reviewPhotoObjectKey } from '../domain/review-photos';
import { ConfigReviewsPolicy } from '../infrastructure/config-reviews-policy';
import type { ReviewPhotoDependencies } from './photo-flow';
import { AddReviewPhoto } from './use-cases/add-review-photo.use-case';
import { DeleteProductReview } from './use-cases/delete-product-review.use-case';
import { DetachAuthor } from './use-cases/detach-author.use-case';
import { ListMyReviews } from './use-cases/list-my-reviews.use-case';
import { ListProductReviews } from './use-cases/list-product-reviews.use-case';
import { ListToReview } from './use-cases/list-to-review.use-case';
import { ModerateReview } from './use-cases/moderate-review.use-case';
import { ReadModerationReviewPhoto } from './use-cases/read-moderation-review-photo.use-case';
import { ReadOwnReviewPhoto } from './use-cases/read-own-review-photo.use-case';
import { ReadPublicReviewPhoto } from './use-cases/read-public-review-photo.use-case';
import { RemoveOwnReviewPhoto } from './use-cases/remove-own-review-photo.use-case';
import { RemoveReview } from './use-cases/remove-review.use-case';
import { RemoveReviewPhotoAsModerator } from './use-cases/remove-review-photo-as-moderator.use-case';
import { SubmitProductReview } from './use-cases/submit-product-review.use-case';
import { SweepReviewPhotoFiles } from './use-cases/sweep-review-photo-files.use-case';
import { ViewModerationReview } from './use-cases/view-moderation-review.use-case';
import { ViewProductSummary } from './use-cases/view-product-summary.use-case';

// Photos on reviews (reviews v2 phase 6) in memory on both Market fixtures: the switch and the
// Market's number, the hold for a human, who may see a photo when, the author's and the
// moderator's removals, erasure with the review and the account, and the file sweep. The table's
// own guards (keys, statuses, grants) have their database spec; the image pipeline its own spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-07T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xb1);
const OTHER = id<'Account'>(0xb2);
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x5e1);
const product = (n: number) => id<'Product'>(0x1000 + n);
const offer = (n: number) => id<'Offer'>(0x2000 + n);
const sellerOrder = (n: number) => id<'SellerOrder'>(0x3000 + n);
const PHOTO = Buffer.from('a photo').toString('base64');

const ACTIONS = new Set<string>(REVIEWS_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each([['AU'], ['ZZ']] as const)('review photos in market %s', (code) => {
  const market = testMarketContext(code, 'default');

  let clock: FixedClock;
  let gate: ReturnType<typeof createUseCaseGate>;
  let reviews: MemoryReviews;
  let photos: MemoryReviewPhotos;
  let files: MemoryReviewPhotoFiles;
  let setting: MemoryReviewsSetting;
  let deliveries: FakeDeliveries;
  let offers: FakeOffers;
  let stepUp: FakeStepUp;
  let audit: RecordingAudit;
  let outbox: RecordingOutbox;
  let deps: ReviewPhotoDependencies;

  const customerCtx = (accountId = BUYER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'photos-customer-abcd',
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
      'photos-admin-abcd',
    );
  const anonymous = testCallContext(market, 'anonymous', 'photos-anon-abcd');
  const system = testCallContext(market, 'system', 'photos-system-abcd');

  beforeEach(() => {
    clock = new FixedClock(T0);
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
    });
    reviews = new MemoryReviews();
    photos = new MemoryReviewPhotos(reviews);
    files = new MemoryReviewPhotoFiles();
    setting = new MemoryReviewsSetting()
      .status('on')
      .set('reviews-photos', 'on')
      .set('reviews-daily-cap', '200');
    deliveries = new FakeDeliveries();
    offers = new FakeOffers();
    stepUp = new FakeStepUp();
    audit = new RecordingAudit();
    outbox = new RecordingOutbox();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      reviews,
      photos,
      templates: new MemoryReplyTemplates(),
      photoFiles: files,
      settings: setting,
      team: { isTeam: () => Promise.resolve(false) },
      policy: new ConfigReviewsPolicy(markets),
      ordering: deliveries.facade(),
      catalog: offers.facade(),
      names: new FakeNames(),
      affinity: new FakeAffinity(),
      overlap: new FakeOverlap(),
      audit,
      outbox,
      stepUp,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const bought = (n: number, accountId = BUYER) => {
    offers.offers.set(offer(n), { productId: product(n), sellerId: SELLER });
    deliveries.add(accountId, {
      sellerOrderId: sellerOrder(n),
      sellerId: SELLER,
      deliveredAt: T0.subtract({ hours: 24 }),
      offerIds: [offer(n)],
    });
  };
  const reviewed = async (n: number, accountId = BUYER) => {
    bought(n, accountId);
    const result = await new SubmitProductReview(gate, deps).execute(customerCtx(accountId), {
      productId: product(n),
      rating: 4,
      title: 'Good rice',
      body: 'Arrived well packed and cooked nicely',
    });
    if (!result.ok) throw new Error(`submit refused: ${result.error.code}`);
    return result.value.review.id;
  };
  const add = (reviewId: Id<'ProductReview'>, data: unknown = PHOTO, accountId = BUYER) =>
    new AddReviewPhoto(gate, deps).execute(customerCtx(accountId), {
      reviewId,
      body: { data },
    });
  const added = async (reviewId: Id<'ProductReview'>) => {
    const result = await add(reviewId);
    if (!result.ok) throw new Error(`add refused: ${result.error.code}`);
    return result.value;
  };
  const publish = async (reviewId: Id<'ProductReview'>) => {
    const result = await new ModerateReview(gate, deps).execute(adminCtx(), {
      reviewId,
      action: 'publish',
      reasonCode: 'checked-ok',
    });
    if (!result.ok) throw new Error(`publish refused: ${result.error.code}`);
    return result.value;
  };
  const list = (n: number, extra: object = {}) =>
    new ListProductReviews(gate, deps).execute(anonymous, { productId: product(n), ...extra });
  const readPublic = (photoId: string, size = 'thumb') =>
    new ReadPublicReviewPhoto(gate, deps).execute(anonymous, { photoId, size });
  const readOwn = (photoId: string, accountId = BUYER) =>
    new ReadOwnReviewPhoto(gate, deps).execute(customerCtx(accountId), {
      photoId,
      size: 'large',
    });
  const readAdmin = (photoId: string) =>
    new ReadModerationReviewPhoto(gate, deps).execute(adminCtx(), { photoId, size: 'large' });
  const summary = async (n: number) => {
    const result = await new ViewProductSummary(gate, deps).execute(anonymous, {
      productId: product(n),
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  describe('the switch and the number', () => {
    it('is off by default: no upload, nothing offered, nothing shown', async () => {
      delete setting.values['reviews-photos'];
      const reviewId = await reviewed(1);
      expect(await add(reviewId)).toEqual(err({ code: 'reviews.photos-disabled' }));
      expect(files.prepared).toBe(0);
      expect((await summary(1)).photos).toEqual({ uploads: 0, reviewsWithPhotos: 0, strip: [] });
      const toReview = await new ListToReview(gate, deps).execute(customerCtx(), {});
      expect(toReview.ok && toReview.value.photos).toEqual({ max: 0 });
      expect(await list(1, { photos: 'with' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'photos', code: 'value' }] },
      });
    });

    it("offers the Market's number on the form and the summary", async () => {
      setting.set('reviews-photos-max', '2');
      await reviewed(1);
      expect((await summary(1)).photos.uploads).toBe(2);
      const toReview = await new ListToReview(gate, deps).execute(customerCtx(), {});
      expect(toReview.ok && toReview.value.photos).toEqual({ max: 2 });
    });

    it("refuses a photo past the Market's number before anything is decoded", async () => {
      setting.set('reviews-photos-max', '1');
      const reviewId = await reviewed(1);
      await added(reviewId);
      expect(await add(reviewId)).toEqual(err({ code: 'reviews.photo-limit' }));
      expect(files.prepared).toBe(1);
      expect(photos.rows.size).toBe(1);
    });

    it('a removed photo frees its place', async () => {
      setting.set('reviews-photos-max', '1');
      const reviewId = await reviewed(1);
      const first = await added(reviewId);
      const removed = await new RemoveOwnReviewPhoto(gate, deps).execute(customerCtx(), {
        reviewId,
        photoId: first.photos[0]!.id,
      });
      expect(removed.ok && removed.value.photos).toEqual([]);
      expect((await add(reviewId)).ok).toBe(true);
    });
  });

  describe('adding a photo', () => {
    it('stores the renditions under keys built by code and holds the review for a human', async () => {
      const reviewId = await reviewed(1);
      expect(reviews.productReviews.get(reviewId)!.status).toBe('published');
      const view = await added(reviewId);
      expect(view.status).toBe('held');
      expect(view.photos).toEqual([{ id: expect.any(String) as string, width: 1280, height: 960 }]);
      const row = [...photos.rows.values()][0]!;
      expect(row.largeKey).toBe(reviewPhotoObjectKey(market.marketId, row.id, 'large'));
      expect(row.thumbKey).toBe(reviewPhotoObjectKey(market.marketId, row.id, 'thumb'));
      expect([...files.files.keys()].sort()).toEqual([row.largeKey, row.thumbKey].sort());
      // The log says why (codes only), the queue shows the photo signal, the seller hears it is held.
      expect(reviews.actions.at(-1)).toMatchObject({
        action: 'author-edit',
        reasonCode: 'photo-added',
        fromStatus: 'published',
        toStatus: 'held',
        actorAccountId: null,
      });
      expect(reviews.signals.map((s) => s.code)).toContain('has-photo');
      expect(outbox.types).toContain('reviews.review-held.v1');
      // Nobody else sees the review or the photo until a moderator publishes it.
      expect(await list(1)).toMatchObject({ ok: true, value: { reviews: [] } });
      expect(await readPublic(view.photos[0]!.id)).toEqual(err({ code: 'reviews.not-found' }));
      expect((await readOwn(view.photos[0]!.id)).ok).toBe(true);
      expect((await readAdmin(view.photos[0]!.id)).ok).toBe(true);
    });

    it('once published, the photo shows on the list, the strip and the public route', async () => {
      const reviewId = await reviewed(1);
      const view = await added(reviewId);
      const detail = await publish(reviewId);
      expect(detail.photos).toEqual(view.photos);
      const page = await list(1);
      expect(page.ok && page.value.reviews[0]!.photos).toEqual(view.photos);
      const strip = (await summary(1)).photos;
      expect(strip.reviewsWithPhotos).toBe(1);
      expect(strip.strip).toEqual([
        {
          id: view.photos[0]!.id,
          reviewId: page.ok ? page.value.reviews[0]!.id : '',
          width: 1280,
          height: 960,
        },
      ]);
      const served = await readPublic(view.photos[0]!.id, 'large');
      expect(served.ok && served.value.contentType).toBe('image/jpeg');
      expect(served.ok && served.value.bytes.toString()).toBe('L:a photo');
    });

    it('the "with photos" filter keeps only reviews with a photo', async () => {
      const withPhoto = await reviewed(1);
      await reviewed(1, OTHER);
      await added(withPhoto);
      await publish(withPhoto);
      const all = await list(1);
      const filtered = await list(1, { photos: 'with' });
      expect(all.ok && all.value.reviews).toHaveLength(2);
      expect(filtered.ok && filtered.value.reviews).toHaveLength(1);
      expect(filtered.ok && filtered.value.reviews[0]!.photos).toHaveLength(1);
    });

    it('switching photos off hides every photo at once and keeps the rows', async () => {
      const reviewId = await reviewed(1);
      const view = await added(reviewId);
      await publish(reviewId);
      setting.set('reviews-photos', 'off');
      const page = await list(1);
      expect(page.ok && page.value.reviews[0]!.photos).toEqual([]);
      expect(await readPublic(view.photos[0]!.id)).toEqual(err({ code: 'reviews.not-found' }));
      expect((await summary(1)).photos).toEqual({ uploads: 0, reviewsWithPhotos: 0, strip: [] });
      expect(photos.rows.size).toBe(1);
    });

    it('a refused file stores nothing and changes nothing', async () => {
      const reviewId = await reviewed(1);
      for (const code of [
        'file.infected',
        'file.scan-unavailable',
        'file.unsupported-type',
      ] as const) {
        files.refusal = code;
        expect(await add(reviewId)).toEqual(err({ code }));
      }
      expect(files.files.size).toBe(0);
      expect(photos.rows.size).toBe(0);
      expect(reviews.productReviews.get(reviewId)!.status).toBe('published');
    });

    it('a busy decoder answers unavailable with a short wait', async () => {
      const reviewId = await reviewed(1);
      files.refusal = 'file.busy';
      expect(await add(reviewId)).toEqual(
        err({ code: 'reviews.unavailable', retryAfterSeconds: expect.any(Number) as number }),
      );
    });

    it('a store that fails mid-write leaves no file and no row', async () => {
      const reviewId = await reviewed(1);
      files.failPut = true;
      expect(await add(reviewId)).toEqual(err({ code: 'reviews.unavailable' }));
      expect(files.files.size).toBe(0);
      expect(photos.rows.size).toBe(0);
    });

    it('refuses a body that is not base64 and a body over the cap, before any decode', async () => {
      const reviewId = await reviewed(1);
      expect(await add(reviewId, 'not base64!')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'data', code: 'format' }] },
      });
      expect(await add(reviewId, 'A'.repeat(6_000_000))).toEqual(err({ code: 'file.too-large' }));
      expect(await add(reviewId, 42)).toMatchObject({
        error: { fields: [{ path: 'data', code: 'type' }] },
      });
      expect(files.prepared).toBe(0);
    });

    it("another buyer's review is not found, and an acting-as session is denied", async () => {
      const reviewId = await reviewed(1);
      expect(await add(reviewId, PHOTO, OTHER)).toEqual(err({ code: 'reviews.not-found' }));
      const actingAs = {
        ...customerCtx(),
        actor: { ...customerCtx().actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(
        await new AddReviewPhoto(gate, deps).execute(actingAs, { reviewId, body: { data: PHOTO } }),
      ).toEqual(err({ code: 'access.denied' }));
      expect(files.prepared).toBe(0);
    });

    it('a review past its edit window, or hidden by a moderator, takes no photo', async () => {
      const late = await reviewed(1);
      clock.advance(Temporal.Duration.from({ hours: 24 * 400 }));
      expect(await add(late)).toEqual(err({ code: 'reviews.edit-window-closed' }));
      clock = new FixedClock(T0);
      deps = { ...deps, clock };
      const hidden = await reviewed(2);
      await new ModerateReview(gate, deps).execute(adminCtx(), {
        reviewId: hidden,
        action: 'hide',
        reasonCode: 'spam',
      });
      expect(await add(hidden)).toEqual(err({ code: 'reviews.not-editable' }));
    });
  });

  describe('who sees a photo', () => {
    it("the author's route serves only their own photo", async () => {
      const reviewId = await reviewed(1);
      const view = await added(reviewId);
      expect(await readOwn(view.photos[0]!.id, OTHER)).toEqual(err({ code: 'reviews.not-found' }));
      const mine = await new ListMyReviews(gate, deps).execute(customerCtx(), {});
      expect(mine.ok && mine.value.reviews[0]!.photos).toEqual(view.photos);
    });

    it('a made-up id or size is the same not-found', async () => {
      expect(await readPublic('not-an-id')).toEqual(err({ code: 'reviews.not-found' }));
      const reviewId = await reviewed(1);
      const view = await added(reviewId);
      await publish(reviewId);
      expect(await readPublic(view.photos[0]!.id, 'original')).toEqual(
        err({ code: 'reviews.not-found' }),
      );
    });
  });

  describe('a photo leaves', () => {
    const leaving = () => [...photos.rows.values()].filter((p) => p.status === 'deleting');

    it('the author takes one off: never served again, the review keeps its status', async () => {
      const reviewId = await reviewed(1);
      const view = await added(reviewId);
      await publish(reviewId);
      const result = await new RemoveOwnReviewPhoto(gate, deps).execute(customerCtx(), {
        reviewId,
        photoId: view.photos[0]!.id,
      });
      expect(result.ok && result.value.status).toBe('published');
      expect(await readPublic(view.photos[0]!.id)).toEqual(err({ code: 'reviews.not-found' }));
      expect(await readOwn(view.photos[0]!.id)).toEqual(err({ code: 'reviews.not-found' }));
      expect(leaving()).toHaveLength(1);
      expect(reviews.actions.at(-1)).toMatchObject({ reasonCode: 'photo-removed' });
    });

    it("the author cannot take another review's photo off", async () => {
      const mine = await reviewed(1);
      const theirs = await reviewed(2, OTHER);
      const view = await new AddReviewPhoto(gate, deps).execute(customerCtx(OTHER), {
        reviewId: theirs,
        body: { data: PHOTO },
      });
      const photoId = view.ok ? view.value.photos[0]!.id : '';
      expect(
        await new RemoveOwnReviewPhoto(gate, deps).execute(customerCtx(), {
          reviewId: mine,
          photoId,
        }),
      ).toEqual(err({ code: 'reviews.not-found' }));
      expect(leaving()).toHaveLength(0);
    });

    it('deleting the review takes its photos with it', async () => {
      const reviewId = await reviewed(1);
      await added(reviewId);
      await added(reviewId);
      await new DeleteProductReview(gate, deps).execute(customerCtx(), { reviewId });
      expect(leaving()).toHaveLength(2);
    });

    it('deleting the account takes every photo of the person', async () => {
      await added(await reviewed(1));
      await added(await reviewed(2));
      const others = await add(await reviewed(3, OTHER), PHOTO, OTHER);
      expect(others.ok).toBe(true);
      await new DetachAuthor(gate, deps).execute(system, { accountId: BUYER });
      expect(leaving()).toHaveLength(2);
    });

    it('a moderator removing the review takes its photos; hiding keeps them', async () => {
      const hidden = await reviewed(1);
      await added(hidden);
      await new ModerateReview(gate, deps).execute(adminCtx(), {
        reviewId: hidden,
        action: 'hide',
        reasonCode: 'spam',
      });
      expect(leaving()).toHaveLength(0);
      const removed = await reviewed(2);
      await added(removed);
      await new RemoveReview(gate, deps).execute(adminCtx(), {
        reviewId: removed,
        action: 'remove',
        reasonCode: 'illegal',
      });
      expect(leaving()).toHaveLength(1);
    });

    it('a moderator takes one photo off with a reason, behind the two-step proof, audited', async () => {
      const reviewId = await reviewed(1);
      const view = await added(reviewId);
      await added(reviewId);
      const remove = (reasonCode: string) =>
        new RemoveReviewPhotoAsModerator(gate, deps).execute(adminCtx(), {
          reviewId,
          photoId: view.photos[0]!.id,
          reasonCode,
        });
      expect(await remove('because')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'value' }] },
      });
      stepUp.proofs = 0;
      expect(await remove('offensive')).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required' },
      });
      expect(leaving()).toHaveLength(0);
      stepUp.proofs = 1;
      const done = await remove('offensive');
      expect(done.ok && done.value.photos).toHaveLength(1);
      expect(done.ok && done.value.status).toBe('held');
      expect(leaving()).toHaveLength(1);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'reviews.review-photo.removed',
        targetId: reviewId,
        after: { reasonCode: 'offensive' },
      });
      const detail = await new ViewModerationReview(gate, deps).execute(adminCtx(), { reviewId });
      expect(detail.ok && detail.value.photos).toHaveLength(1);
    });

    it('the sweep deletes the files, then the rows, and retries a file the store kept', async () => {
      const reviewId = await reviewed(1);
      const kept = await added(reviewId);
      const gone = await added(reviewId);
      await new DeleteProductReview(gate, deps).execute(customerCtx(), { reviewId });
      const stuck = [...photos.rows.values()].find((p) => p.publicId === kept.photos[0]!.id)!;
      files.failRemove.add(stuck.largeKey);
      const sweep = () => new SweepReviewPhotoFiles(gate, deps).execute(system, {});
      expect(await sweep()).toEqual({ ok: true, value: { deleted: 1, failed: 1 } });
      expect([...photos.rows.keys()]).toEqual([stuck.id]);
      expect(gone.photos).toHaveLength(2);
      files.failRemove.clear();
      expect(await sweep()).toEqual({ ok: true, value: { deleted: 1, failed: 0 } });
      expect(photos.rows.size).toBe(0);
      expect(files.files.size).toBe(0);
    });
  });
});
