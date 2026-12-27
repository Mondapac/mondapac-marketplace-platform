import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

// The events reviews publishes (buyer reviews and ratings package 4b): ids and whole numbers
// only. Never the title, the text, a name or a reason text; a consumer that needs more reads the
// facade. The catalogue snapshot (`test/contracts/event-catalogue.snapshot.json`) changes with
// every type here.
//
// A review has no version counter, so each event names its own aggregate: the id of the thing
// that happened (a moderation action, a report, a rating) or a fresh id for a submission, with
// version 1. Consumers must not rely on the order between two events of one review.

/** A review became visible: published at once, released from a hold or edited clean. */
export const ReviewPublished = defineEvent({
  type: 'reviews.review-published.v1',
  aggregateType: 'review-publication',
  payload: {
    reviewId: eventField.id(),
    productId: eventField.id(),
    sellerId: eventField.id(),
    rating: eventField.integer(),
  },
});

/** The automatic checks, or a shop's dispute of an illness, held a review for an admin. */
export const ReviewHeld = defineEvent({
  type: 'reviews.review-held.v1',
  aggregateType: 'review-hold',
  payload: {
    reviewId: eventField.id(),
    productId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/** An admin hid or removed a review. The reason code stays in the moderation log. */
export const ReviewHidden = defineEvent({
  type: 'reviews.review-hidden.v1',
  aggregateType: 'review-moderation',
  payload: {
    reviewId: eventField.id(),
    productId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/** An admin restored a hidden review. */
export const ReviewRestored = defineEvent({
  type: 'reviews.review-restored.v1',
  aggregateType: 'review-moderation',
  payload: {
    reviewId: eventField.id(),
    productId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/** A seller reported a review; it now waits in the admin queue. */
export const ReviewReported = defineEvent({
  type: 'reviews.review-reported.v1',
  aggregateType: 'review-report',
  payload: {
    reviewId: eventField.id(),
    reportId: eventField.id(),
  },
});

/** A buyer said an order did not arrive in good order (the "arrived OK" answer was no).
 * It names the seller only, never the order: the seller must not be able to tie the answer to one buyer. */
export const DeliveryProblemFlagged = defineEvent({
  type: 'reviews.delivery-problem-flagged.v1',
  aggregateType: 'seller-rating',
  payload: {
    sellerId: eventField.id(),
  },
});

/** The kinds of seller review alert an admin is told about (reviews v2 phase 4). */
export const SELLER_REVIEW_ALERTS = ['burst', 'arrival-problems'] as const;

/**
 * Something about one seller's reviews needs an admin's eye: a wave of first-time reviewers
 * (`burst`) or a share of "did not arrive in good order" answers over the limit
 * (`arrival-problems`). The seller id and the kind only; notifications makes it an admin notice.
 */
export const SellerReviewAlertRaised = defineEvent({
  type: 'reviews.seller-review-alert-raised.v1',
  aggregateType: 'seller-review-alert',
  payload: {
    sellerId: eventField.id(),
    alert: eventField.enumOf(SELLER_REVIEW_ALERTS),
  },
});

/** What happened to a buyer's own review that the buyer is told about (reviews v2 phase 5). */
export const AUTHOR_REVIEW_UPDATES = [
  'published',
  'held',
  'hidden',
  'removed',
  'restored',
  'seller-replied',
] as const;

/**
 * The moderator's reason a buyer is told when their review was hidden or removed, or `none` (every
 * other update). The codes of `domain/moderation.ts` (hide and remove), never a text.
 */
export const AUTHOR_REVIEW_REASONS = [
  'none',
  'personal-information',
  'abusive',
  'irrelevant',
  'not-a-purchase',
  'extortion',
  'incentivised',
  'spam',
  'other',
  'illegal',
  'defamatory',
] as const;

/**
 * Something happened to a buyer's own review that the buyer is told about in their account
 * (reviews v2 phase 5): a held review was released (`published`), the checks or an edit held it
 * (`held`), an admin hid, removed or restored it (with the reason code of a hide or removal), or
 * the shop replied. Names the author's account so notifications can address the buyer's notice;
 * no seller id, so a consumer cannot tie a buyer to a shop's answer through it. Not raised for a
 * review whose author was detached ("Former customer"), nor for a review published at once (the
 * buyer sees that on the form).
 */
export const ReviewUpdateForAuthor = defineEvent({
  type: 'reviews.review-update-for-author.v1',
  aggregateType: 'review-author-update',
  payload: {
    reviewId: eventField.id(),
    productId: eventField.id(),
    accountId: eventField.id(),
    update: eventField.enumOf(AUTHOR_REVIEW_UPDATES),
    reason: eventField.enumOf(AUTHOR_REVIEW_REASONS),
  },
});

/**
 * The shop said that an illness the buyer's review describes is not true, so the review is hidden
 * until a person has checked it (the lawyer's answer 15); the buyer is told. An event of its own:
 * the updates of `review-update-for-author.v1` are a closed list. What the person decides then
 * comes as one of those updates. Ids only, and no seller id, as there.
 */
export const ReviewDisputedForAuthor = defineEvent({
  type: 'reviews.review-disputed-for-author.v1',
  aggregateType: 'review-author-dispute',
  payload: {
    reviewId: eventField.id(),
    productId: eventField.id(),
    accountId: eventField.id(),
  },
});

/** Every event reviews publishes, registered with the event catalogue by `ReviewsModule`. */
export const REVIEWS_EVENTS: readonly EventDefinition[] = [
  ReviewPublished,
  ReviewHeld,
  ReviewHidden,
  ReviewRestored,
  ReviewReported,
  DeliveryProblemFlagged,
  SellerReviewAlertRaised,
  ReviewUpdateForAuthor,
  ReviewDisputedForAuthor,
];
