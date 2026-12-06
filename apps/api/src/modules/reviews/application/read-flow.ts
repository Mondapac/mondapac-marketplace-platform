import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { shownTags } from '../domain/quick-tags';
import { PHOTO_STRIP_LIMIT } from '../domain/review-photos';
import { authorLabel } from '../domain/author';
import { windowEndsAt } from '../domain/rules';
import {
  averageTimes100,
  shareBps,
  summaryShownFrom,
  type SellerSummary,
  type StarSummary,
} from '../domain/summary';
import type { ProductRatingSummary, SellerRatingSummary } from '../contracts/reviews.facade';
import { buyerAccountId } from './caller';
import { activeSettings } from './market-switch';
import type { FieldIssue, ReviewsFailure, SummaryFailure } from './failures';
import { HIDE_REASON_CODES, REMOVE_REASON_CODES } from '../domain/moderation';
import type { PublishedReviewRecord, ReviewCursor, ReviewSort } from './ports/review.repository';
import type { ReviewPhotoRecord } from './ports/review-photo.repository';
import { deliveredPurchases, lookbackSince } from './purchases';
import type { ReviewsDependencies } from './reviews-dependencies';
import {
  ownReviewView,
  ownSellerRatingView,
  reviewPhotoView,
  type CardRating,
  type OwnReviewView,
  type OwnSellerRatingView,
  type PublicReviewView,
} from './views';

// The reads: the buyer's own (what is left to review, what they wrote) and the public ones
// (published reviews of a product, the product and seller summaries). Every read answers
// `reviews.disabled` while reviews are off in the Market. Summaries come from the rebuilt table;
// a subject with no row has no ratings.

const MY_LIST_LIMIT = 100;

const dayOf = (instant: Temporal.Instant): string => instant.toString().slice(0, 10);

const denied = err({ code: 'access.denied' } as const);

// ---- what is left to review -------------------------------------------------------------------

export interface ToReviewProduct {
  readonly productId: Id<'Product'>;
  /** The latest delivered purchase of the product: the "Bought from" offer and seller. */
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly deliveredAt: Temporal.Instant;
  readonly windowEndsAt: Temporal.Instant;
}

export interface ToReviewSellerOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly deliveredAt: Temporal.Instant;
  readonly windowEndsAt: Temporal.Instant;
}

export interface ToReviewView {
  readonly products: readonly ToReviewProduct[];
  readonly sellerOrders: readonly ToReviewSellerOrder[];
  /**
   * The quick tags the review form offers (reviews v2 phase 3), in the list's order, and the most
   * one review may carry; `offered` is empty while quick tags are off.
   */
  readonly quickTags: { readonly offered: readonly string[]; readonly max: number };
  /** Phase 6: the most photos the form takes per review; 0 while photos are off. */
  readonly photos: { readonly max: number };
}

export async function listToReview(
  deps: ReviewsDependencies,
  context: CallContext,
): Promise<Result<ToReviewView, ReviewsFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  // What the buyer may still review: nothing while nothing new may be written.
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  const now = deps.clock.now();

  // Only deliveries still inside the window are listed; the lookback of the purchase lookup is
  // wider and is filtered here.
  const purchases = await deliveredPurchases(
    deps,
    context,
    { since: lookbackSince(now, settings) },
    true,
    settings,
  );
  if (!purchases.ok) return purchases;
  const open = (deliveredAt: Temporal.Instant) => {
    const ends = windowEndsAt(deliveredAt, settings.reviewWindowDays);
    return (
      Temporal.Instant.compare(now, deliveredAt) >= 0 && Temporal.Instant.compare(now, ends) <= 0
    );
  };

  const latest = new Map<Id<'Product'>, (typeof purchases.value.candidates)[number]>();
  for (const candidate of purchases.value.candidates) {
    if (!open(candidate.deliveredAt)) continue;
    const known = latest.get(candidate.productId);
    if (
      known === undefined ||
      candidate.deliveredAt.epochMilliseconds > known.deliveredAt.epochMilliseconds
    ) {
      latest.set(candidate.productId, candidate);
    }
  }
  const inWindowOrders = purchases.value.orders.filter((order) => open(order.deliveredAt));

  const state = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok({
        reviewed: await deps.reviews.reviewedProductIds(context.market, accountId, [
          ...latest.keys(),
        ]),
        rated: await deps.reviews.ratedSellerOrderIds(
          context.market,
          accountId,
          inWindowOrders.map((order) => order.sellerOrderId),
        ),
      }),
    { readOnly: true },
  );
  if (!state.ok) return err({ code: 'reviews.unavailable' });

  return ok({
    products: [...latest.values()]
      .filter((candidate) => !state.value.reviewed.has(candidate.productId))
      .sort((a, b) => b.deliveredAt.epochMilliseconds - a.deliveredAt.epochMilliseconds)
      .map((candidate) => ({
        productId: candidate.productId,
        offerId: candidate.offerId,
        sellerId: candidate.sellerId,
        sellerOrderId: candidate.sellerOrderId,
        deliveredAt: candidate.deliveredAt,
        windowEndsAt: windowEndsAt(candidate.deliveredAt, settings.reviewWindowDays),
      })),
    sellerOrders: inWindowOrders
      .filter((order) => !state.value.rated.has(order.sellerOrderId))
      .map((order) => ({
        sellerOrderId: order.sellerOrderId,
        sellerId: order.sellerId,
        deliveredAt: order.deliveredAt,
        windowEndsAt: windowEndsAt(order.deliveredAt, settings.reviewWindowDays),
      })),
    quickTags: { offered: settings.quickTags, max: settings.quickTagsMax },
    photos: { max: settings.photos ? settings.photosMax : 0 },
  });
}

// ---- what the buyer wrote ---------------------------------------------------------------------

export interface MyReviewsView {
  readonly reviews: readonly OwnReviewView[];
  readonly sellerRatings: readonly OwnSellerRatingView[];
}

/** A moderator's reason as the author may see it: a code of the closed hide or remove list. */
const shownHideReason = (code: string | undefined): string | null =>
  code !== undefined &&
  ([...HIDE_REASON_CODES, ...REMOVE_REASON_CODES] as readonly string[]).includes(code)
    ? code
    : null;

export async function listMyReviews(
  deps: ReviewsDependencies,
  context: CallContext,
): Promise<Result<MyReviewsView, ReviewsFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const reviewsRead = await deps.reviews.listOwnProductReviews(
        context.market,
        accountId,
        MY_LIST_LIMIT,
      );
      return ok({
        reviews: reviewsRead,
        hideReasons: await deps.reviews.latestHideReasons(
          context.market,
          reviewsRead
            .filter((r) => r.status === 'hidden' || r.status === 'removed')
            .map((r) => r.id),
        ),
        ratings: await deps.reviews.listOwnSellerRatings(context.market, accountId, MY_LIST_LIMIT),
        // The author sees their own photos in every status (a held review's too).
        photos: await deps.photos.listActiveForReviews(
          context.market,
          reviewsRead.filter((r) => r.status !== 'deleted-by-author').map((r) => r.id),
        ),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'reviews.unavailable' });
  return ok({
    reviews: read.value.reviews.map((record) =>
      ownReviewView(
        record,
        settings.editWindowDays,
        shownHideReason(read.value.hideReasons.get(record.id)),
        read.value.photos.get(record.id),
      ),
    ),
    sellerRatings: read.value.ratings.map(ownSellerRatingView),
  });
}

// ---- the public list of a product -------------------------------------------------------------

export interface ListProductReviewsInput {
  readonly productId?: unknown;
  readonly stars?: unknown;
  readonly sort?: unknown;
  readonly cursor?: unknown;
  /** One quick tag the Market offers (reviews v2 phase 3). */
  readonly tag?: unknown;
  /** `with`: only reviews that show a photo (reviews v2 phase 6). */
  readonly photos?: unknown;
}

export interface ProductReviewsPage {
  readonly reviews: readonly PublicReviewView[];
  readonly nextCursor: string | null;
}

// The cursor of the public list is the random public id of the last review shown: it carries no
// time (an exact publish time would let a client binary-search it), and an id of another product
// or a made-up one is refused.
export const PUBLIC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function listProductReviews(
  deps: ReviewsDependencies,
  context: CallContext,
  input: ListProductReviewsInput,
): Promise<Result<ProductReviewsPage, ReviewsFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;

  const fields: FieldIssue[] = [];
  const productId =
    typeof input?.productId === 'string' ? parseId<'Product'>(input.productId) : null;
  if (productId === null || !productId.ok) fields.push({ path: 'productId', code: 'format' });
  let stars: number | null = null;
  if (input?.stars !== undefined) {
    const parsed =
      typeof input.stars === 'string' && /^[1-5]$/.test(input.stars) ? Number(input.stars) : null;
    if (parsed === null) fields.push({ path: 'stars', code: 'range' });
    else stars = parsed;
  }
  // `recent` (default) or `helpful` (most votes first, package 5).
  let sort: ReviewSort = 'recent';
  if (input?.sort !== undefined) {
    if (input.sort === 'recent' || input.sort === 'helpful') sort = input.sort;
    else fields.push({ path: 'sort', code: 'value' });
  }
  let tag: string | null = null;
  if (input?.tag !== undefined) {
    if (
      typeof input.tag === 'string' &&
      (settings.quickTags as readonly string[]).includes(input.tag)
    ) {
      tag = input.tag;
    } else fields.push({ path: 'tag', code: 'value' });
  }
  let withPhotos = false;
  if (input?.photos !== undefined) {
    // While photos are off nothing is shown with a photo, so the filter is refused like a tag
    // the Market does not offer.
    if (input.photos === 'with' && settings.photos) withPhotos = true;
    else fields.push({ path: 'photos', code: 'value' });
  }
  let cursorId: string | null = null;
  if (input?.cursor !== undefined) {
    if (typeof input.cursor === 'string' && PUBLIC_ID.test(input.cursor)) cursorId = input.cursor;
    else fields.push({ path: 'cursor', code: 'format' });
  }
  if (fields.length > 0 || productId === null || !productId.ok) {
    return err({ code: 'validation.failed', fields });
  }

  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly PublishedReviewRecord[];
      readonly photos: ReadonlyMap<Id<'ProductReview'>, readonly ReviewPhotoRecord[]>;
    },
    ReviewsFailure
  >(
    context.market,
    async () => {
      let after: ReviewCursor | null = null;
      if (cursorId !== null) {
        after = await deps.reviews.findPublicCursor(context.market, productId.value, cursorId);
        // An id that is not a review of this product is a forged or stale cursor.
        if (after === null) {
          return err({
            code: 'validation.failed',
            fields: [{ path: 'cursor', code: 'format' }],
          } as const);
        }
      }
      const rows = await deps.reviews.listPublishedProductReviews(context.market, productId.value, {
        sort,
        stars,
        tag,
        withPhotos,
        after,
        limit: settings.pageSize + 1,
      });
      // Photos are shown only while the Market has them on (an admin's switch hides them all).
      const photos = settings.photos
        ? await deps.photos.listActiveForReviews(
            context.market,
            rows.slice(0, settings.pageSize).map((row) => row.id),
          )
        : new Map<Id<'ProductReview'>, readonly ReviewPhotoRecord[]>();
      return ok({ rows, photos });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const page = read.value.rows.slice(0, settings.pageSize);

  // Names are read now and never stored; an author who chose to be anonymous is not even asked.
  const named = [
    ...new Set(
      page.flatMap((record) =>
        record.accountId === null || record.anonymous ? [] : [record.accountId],
      ),
    ),
  ];
  let names: ReadonlyMap<Id<'Account'>, string> = new Map();
  if (named.length > 0) {
    try {
      names = await deps.names.shortNames(context, named);
    } catch {
      // A name source that fails leaves the authors as "Verified buyer"; the list still shows.
      names = new Map();
    }
  }
  const last = page[page.length - 1];
  return ok({
    reviews: page.map((record) => ({
      id: record.publicId,
      rating: record.rating,
      title: record.title,
      body: record.body,
      locale: record.locale,
      author: authorLabel(
        record,
        record.accountId === null ? undefined : names.get(record.accountId),
      ),
      boughtFrom: { offerId: record.offerId, sellerId: record.sellerId },
      publishedOn: dayOf(record.publishedAt!),
      editedOn: record.editedAt === null ? null : dayOf(record.editedAt),
      helpfulCount: record.helpfulCount,
      reply:
        record.reply === null
          ? null
          : {
              sellerId: record.reply.sellerId,
              body: record.reply.body,
              repliedOn: dayOf(record.reply.createdAt),
              editedOn: record.reply.editedAt === null ? null : dayOf(record.reply.editedAt),
            },
      tags: shownTags(record.tags, settings.quickTags),
      photos: (read.value.photos.get(record.id) ?? []).map(reviewPhotoView),
    })),
    nextCursor:
      read.value.rows.length > settings.pageSize && last !== undefined ? last.publicId : null,
  });
}

// ---- summaries --------------------------------------------------------------------------------

const NO_STARS: StarSummary = { count: 0, sum: 0, histogram: [0, 0, 0, 0, 0] };

export async function viewProductSummary(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly productId?: unknown },
): Promise<Result<ProductRatingSummary, SummaryFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const productId =
    typeof input?.productId === 'string' ? parseId<'Product'>(input.productId) : null;
  if (productId === null || !productId.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
  }
  const offeredTags = switched.value.quickTags;
  const photosOn = switched.value.photos;
  const read = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok({
        summary: await deps.reviews.readProductSummary(context.market, productId.value),
        // Quick tags off: no counts are read or shown.
        tags:
          offeredTags.length === 0
            ? []
            : await deps.reviews.readTagCounts(context.market, productId.value),
        // Photos off: none is counted or shown.
        withPhotos: photosOn
          ? await deps.photos.countPublishedReviewsWithPhotos(context.market, productId.value)
          : 0,
        strip: photosOn
          ? await deps.photos.listStrip(context.market, productId.value, PHOTO_STRIP_LIMIT)
          : [],
      }),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'reviews.unavailable' });
  const summary: StarSummary = read.value.summary ?? NO_STARS;
  const counted = new Map(read.value.tags.map((row) => [row.tag, row.count]));
  return ok({
    productId: productId.value,
    count: summary.count,
    averageTimes100: averageTimes100(summary),
    histogram: summary.histogram,
    shown: summaryShownFrom(summary.count, 1),
    // A read-only Market takes no new report.
    reportReasons:
      switched.value.buyerReport && switched.value.status === 'on'
        ? switched.value.buyerReportReasons
        : [],
    // The offered tags with at least one review, in the list's order (a tag switched off is gone).
    tagCounts: offeredTags.flatMap((tag) => {
      const count = counted.get(tag) ?? 0;
      return count > 0 ? [{ tag, count }] : [];
    }),
    quickTags: offeredTags,
    photos: {
      // A read-only Market takes no new photo.
      uploads:
        photosOn && switched.value.status !== 'read-only' && switched.value.productReviews
          ? switched.value.photosMax
          : 0,
      reviewsWithPhotos: read.value.withPhotos,
      strip: read.value.strip.map((photo) => ({
        id: photo.publicId,
        reviewId: photo.reviewPublicId,
        width: photo.width,
        height: photo.height,
      })),
    },
  });
}

/** The most products one cards read may ask for (a page of cards). */
export const MAX_CARD_RATINGS = 48;

/**
 * The star average and count of the products on a page of cards (public). A product without a
 * published review is left out, so a card shows nothing for it. `ids` is the comma list of the
 * query; a repeated id counts once.
 */
export async function viewCardRatings(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly ids?: unknown },
): Promise<Result<readonly CardRating[], SummaryFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const parts = typeof input?.ids === 'string' ? input.ids.split(',') : [];
  const ids: Id<'Product'>[] = [];
  let bad = parts.length === 0 || parts.length > MAX_CARD_RATINGS;
  for (const part of parts) {
    const parsed = parseId<'Product'>(part);
    if (!parsed.ok) bad = true;
    else if (!ids.includes(parsed.value)) ids.push(parsed.value);
  }
  if (bad) return err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'format' }] });
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.reviews.readProductSummaries(context.market, ids)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'reviews.unavailable' });
  const out: CardRating[] = [];
  for (const productId of ids) {
    const summary = read.value.get(productId);
    const average = summary === undefined ? null : averageTimes100(summary);
    if (summary !== undefined && average !== null && summaryShownFrom(summary.count, 1)) {
      out.push({ productId, count: summary.count, averageTimes100: average });
    }
  }
  return ok(out);
}

export async function viewSellerSummary(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<SellerRatingSummary, SummaryFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const sellerId = typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (sellerId === null || !sellerId.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
  }
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.reviews.readSellerSummary(context.market, sellerId.value)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'reviews.unavailable' });
  const summary: SellerSummary = read.value ?? {
    ...NO_STARS,
    ratedSellerOrders: 0,
    satisfiedCount: 0,
    asDescribedYes: 0,
    arrivedOkYes: 0,
    asDescribedAnswered: 0,
    arrivedOkAnswered: 0,
  };
  const meetsMinimum = summaryShownFrom(summary.ratedSellerOrders, settings.sellerRatingMinCount);
  // Below the Market minimum only the count is given: the endpoint is public, and a summary of a
  // few ratings would show the seller what one buyer answered.
  return ok({
    sellerId: sellerId.value,
    count: summary.ratedSellerOrders,
    minimumCount: settings.sellerRatingMinCount,
    meetsMinimum,
    averageTimes100: meetsMinimum ? averageTimes100(summary) : null,
    histogram: meetsMinimum ? summary.histogram : null,
    satisfiedBps: meetsMinimum ? shareBps(summary.satisfiedCount, summary.ratedSellerOrders) : null,
    // A share is of the ratings that answered the question (an admin can switch one off), and it
    // too waits for the Market minimum of answers, so a question switched on again does not show
    // what the first few buyers answered.
    asDescribedBps: answeredShare(
      meetsMinimum,
      summary.asDescribedYes,
      summary.asDescribedAnswered,
      settings.sellerRatingMinCount,
    ),
    arrivedOkBps: answeredShare(
      meetsMinimum,
      summary.arrivedOkYes,
      summary.arrivedOkAnswered,
      settings.sellerRatingMinCount,
    ),
  });
}

function answeredShare(
  meetsMinimum: boolean,
  yes: number,
  answered: number,
  minimum: number,
): number | null {
  return meetsMinimum && summaryShownFrom(answered, minimum) ? shareBps(yes, answered) : null;
}

/** What the seller health feed counts for one window: published reviews and their stars. */
export interface SellerReviewCount {
  readonly reviews: number;
  readonly starsSum: number;
}

/** The most windows one call may ask for (a few local days). */
export const SELLER_REVIEW_MAX_WINDOWS = 8;

/**
 * The seller health feed: for each window `[from, to)` the seller's reviews published in it and
 * the sum of their stars, counted by their status now, in one read. The windows are pairs of
 * instants the caller worked out in the seller's own zone (ADR-0005); this module knows no zone.
 * Read only, and answers `reviews.disabled` while the Market has reviews off.
 */
export async function countSellerReviews(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown; readonly windows?: unknown },
): Promise<Result<readonly SellerReviewCount[], SummaryFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const sellerId = typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  const fields: FieldIssue[] = [];
  if (sellerId === null || !sellerId.ok) fields.push({ path: 'sellerId', code: 'format' });
  const windows: { from: Temporal.Instant; to: Temporal.Instant }[] = [];
  const raw = input?.windows;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SELLER_REVIEW_MAX_WINDOWS) {
    fields.push({ path: 'windows', code: 'range' });
  } else {
    raw.forEach((entry: unknown, index) => {
      const w = (entry ?? {}) as { from?: unknown; to?: unknown };
      const from = instantOf(w.from);
      const to = instantOf(w.to);
      if (from === null) fields.push({ path: `windows.${index}.from`, code: 'format' });
      if (to === null) fields.push({ path: `windows.${index}.to`, code: 'format' });
      if (from !== null && to !== null) {
        if (Temporal.Instant.compare(from, to) >= 0) {
          fields.push({ path: `windows.${index}.to`, code: 'range' });
        } else {
          windows.push({ from, to });
        }
      }
    });
  }
  if (fields.length > 0 || sellerId === null || !sellerId.ok) {
    return err({ code: 'validation.failed', fields });
  }
  const read = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok(await deps.reviews.countPublishedForSeller(context.market, sellerId.value, windows)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'reviews.unavailable' });
  return ok(read.value);
}

function instantOf(value: unknown): Temporal.Instant | null {
  if (typeof value !== 'string') return null;
  try {
    return Temporal.Instant.from(value);
  } catch {
    return null;
  }
}
