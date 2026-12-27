import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import {
  AUTHOR_REVIEW_REASONS,
  type AUTHOR_REVIEW_UPDATES,
  type SELLER_REVIEW_ALERTS,
} from '../domain/events';
import {
  DeliveryProblemFlagged,
  ReviewHeld,
  ReviewHidden,
  ReviewPublished,
  ReviewReported,
  ReviewRestored,
  ReviewDisputedForAuthor,
  ReviewUpdateForAuthor,
  SellerReviewAlertRaised,
} from '../domain/events';
import type { ProductReviewRecord } from './ports/review.repository';
import type { ReviewsDependencies } from './reviews-dependencies';

// The events of package 4b, written to the outbox in the unit that changes the review (ADR-0006).
// Ids and the star count only; never text. Each is its own aggregate at version 1 (see
// `domain/events.ts`): a review has no version counter, and nothing orders two of its events.

/** A review is visible now (a new one that passed the checks, or a held one an admin released). */
export async function recordPublished(
  deps: ReviewsDependencies,
  context: CallContext,
  review: ProductReviewRecord,
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    ReviewPublished.record({
      aggregateId: deps.ids.next(),
      aggregateVersion: 1,
      occurredAt: at,
      payload: {
        reviewId: review.id,
        productId: review.productId,
        sellerId: review.sellerId,
        rating: review.rating,
      },
    }),
  ]);
}

/** The automatic checks, or a shop's dispute of an illness, held a review for the admins. */
export async function recordHeld(
  deps: ReviewsDependencies,
  context: CallContext,
  review: ProductReviewRecord,
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    ReviewHeld.record({
      aggregateId: deps.ids.next(),
      aggregateVersion: 1,
      occurredAt: at,
      payload: { reviewId: review.id, productId: review.productId, sellerId: review.sellerId },
    }),
  ]);
}

/** An admin hid or removed a visible or held review, or restored a hidden one. */
export async function recordModerated(
  deps: ReviewsDependencies,
  context: CallContext,
  review: ProductReviewRecord,
  moderationActionId: Id<'ModerationAction'>,
  kind: 'hidden' | 'restored',
  at: Temporal.Instant,
): Promise<void> {
  const definition = kind === 'hidden' ? ReviewHidden : ReviewRestored;
  await deps.outbox.append(context, [
    definition.record({
      aggregateId: moderationActionId,
      aggregateVersion: 1,
      occurredAt: at,
      payload: { reviewId: review.id, productId: review.productId, sellerId: review.sellerId },
    }),
  ]);
}

/** A seller reported a review that was not reported by that seller before. */
export async function recordReported(
  deps: ReviewsDependencies,
  context: CallContext,
  reviewId: Id<'ProductReview'>,
  reportId: Id<'ReviewReport'>,
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    ReviewReported.record({
      aggregateId: reportId,
      aggregateVersion: 1,
      occurredAt: at,
      payload: { reviewId, reportId },
    }),
  ]);
}

/** A buyer answered "no" to "arrived in good order". */
export async function recordDeliveryProblem(
  deps: ReviewsDependencies,
  context: CallContext,
  ratingId: Id<'SellerRating'>,
  sellerId: Id<'Seller'>,
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    DeliveryProblemFlagged.record({
      aggregateId: ratingId,
      aggregateVersion: 1,
      occurredAt: at,
      payload: { sellerId },
    }),
  ]);
}

/** A seller's reviews need an admin's eye (a wave of first-time reviewers, many arrival problems). */
export async function recordSellerAlert(
  deps: ReviewsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  alert: (typeof SELLER_REVIEW_ALERTS)[number],
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    SellerReviewAlertRaised.record({
      aggregateId: deps.ids.next(),
      aggregateVersion: 1,
      occurredAt: at,
      payload: { sellerId, alert },
    }),
  ]);
}

/**
 * Tells the author what happened to their review (reviews v2 phase 5): one event, in the unit that
 * made the change. Nothing when the author was detached (the account is gone).
 */
export async function recordAuthorUpdate(
  deps: ReviewsDependencies,
  context: CallContext,
  review: ProductReviewRecord,
  update: (typeof AUTHOR_REVIEW_UPDATES)[number],
  at: Temporal.Instant,
  reason: (typeof AUTHOR_REVIEW_REASONS)[number] = 'none',
): Promise<void> {
  if (review.accountId === null) return;
  await deps.outbox.append(context, [
    ReviewUpdateForAuthor.record({
      aggregateId: deps.ids.next(),
      aggregateVersion: 1,
      occurredAt: at,
      payload: {
        reviewId: review.id,
        productId: review.productId,
        accountId: review.accountId,
        update,
        reason,
      },
    }),
  ]);
}

/** Tells the author that the shop's dispute of an illness hides the review until it is checked. */
export async function recordAuthorDispute(
  deps: ReviewsDependencies,
  context: CallContext,
  review: ProductReviewRecord,
  at: Temporal.Instant,
): Promise<void> {
  if (review.accountId === null) return;
  await deps.outbox.append(context, [
    ReviewDisputedForAuthor.record({
      aggregateId: deps.ids.next(),
      aggregateVersion: 1,
      occurredAt: at,
      payload: {
        reviewId: review.id,
        productId: review.productId,
        accountId: review.accountId,
      },
    }),
  ]);
}

/** A moderator's hide or remove reason as the author's event carries it; `other` if unknown. */
export function authorReason(code: string): (typeof AUTHOR_REVIEW_REASONS)[number] {
  return (AUTHOR_REVIEW_REASONS as readonly string[]).includes(code) && code !== 'none'
    ? (code as (typeof AUTHOR_REVIEW_REASONS)[number])
    : 'other';
}
