import type { Id } from '@mondapac/shared-kernel';
import {
  DietReviewDecided,
  DietReviewReported,
  OfferDeleted,
  OfferHandlingChanged,
  OfferListingChanged,
  OfferMoved,
  OfferPublished,
  OfferSellUnitChanged,
  ProductPaused,
  ProductResumed,
  ProductRevisionPublished,
} from '../../../catalog';
import { AvailabilityChanged } from '../../../inventory';
import { EffectivePriceChanged } from '../../../pricing';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncOfferDocuments } from '../../application/use-cases/sync-offer-documents.use-case';

/** The subscriber names: also the `subscriber` of each delivery. */
export const INDEX_ON_OFFER_PUBLISHED_SUBSCRIBER = 'search.index-published-offer';
export const INDEX_ON_OFFER_DELETED_SUBSCRIBER = 'search.index-deleted-offer';
export const INDEX_ON_OFFER_MOVED_SUBSCRIBER = 'search.index-moved-offer';
export const INDEX_ON_REVISION_PUBLISHED_SUBSCRIBER = 'search.index-published-revision';
export const INDEX_ON_LISTING_CHANGED_SUBSCRIBER = 'search.index-listing-changed-offer';
export const INDEX_ON_PRODUCT_PAUSED_SUBSCRIBER = 'search.index-paused-product';
export const INDEX_ON_PRODUCT_RESUMED_SUBSCRIBER = 'search.index-resumed-product';
export const INDEX_ON_AVAILABILITY_CHANGED_SUBSCRIBER = 'search.index-availability-changed';
export const INDEX_ON_PRICE_CHANGED_SUBSCRIBER = 'search.index-price-changed';
export const INDEX_ON_SELL_UNIT_CHANGED_SUBSCRIBER = 'search.index-sell-unit-changed';
export const INDEX_ON_DIET_REVIEW_DECIDED_SUBSCRIBER = 'search.index-diet-review-decided';
export const INDEX_ON_DIET_REVIEW_REPORTED_SUBSCRIBER = 'search.index-diet-review-reported';
export const INDEX_ON_HANDLING_CHANGED_SUBSCRIBER = 'search.index-handling-changed-offer';

/**
 * Search's subscriptions to catalog (speed mode): an Offer published, deleted or moved, and a
 * product revision published (its text and categories changed for all of the product's Offers).
 * Each event only names what to look at; `SyncOfferDocuments` re-reads catalog, so no payload
 * content is trusted and a repeated or out-of-order delivery converges. Entry adapters: the
 * delivery's Market system-actor context goes unchanged to one `system` use case. A refusal
 * throws, so the delivery is retried and, after its last attempt, dead-lettered with an alert.
 * An Offer put on or taken off sale (`OfferListingChanged`) and a product paused or resumed
 * (the admin pause, catalog design 4.1a) re-read the Offer, or all Offers of the product, so a
 * paused product leaves the index at once and comes back on resume.
 * Variants V8: a document holds its sell units' stock state and buyer price, so inventory's
 * availability change and pricing's effective price change re-read that Offer too (the payload
 * names the Offer only; stock and price are re-read from the facades). A seller switching one sell
 * unit off or on (V5, `OfferSellUnitChanged`) re-reads that Offer as well. A new or retired
 * variant comes with a revision publish. A decided Diet review (`DietReviewDecided`, DA2 part 3)
 * re-reads all Offers of the product, so its "free from", complete statement and diet labels
 * follow the decision; a buyer's report that opened a review (`DietReviewReported`, DA2 part 4)
 * does the same, so they hide until the admin decides. A live Offer's handling change (`OfferHandlingChanged`) re-reads that
 * Offer, since the shop-level "may contain" follows the handling. The nightly rebuild repairs
 * anything a lost delivery left behind.
 */
export function catalogIndexSubscriptions(sync: SyncOfferDocuments): RegisteredSubscription[] {
  const run = async (
    name: string,
    context: Parameters<SyncOfferDocuments['execute']>[0],
    input: Parameters<SyncOfferDocuments['execute']>[1],
  ): Promise<void> => {
    const result = await sync.execute(context, input);
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  return [
    subscription({
      name: INDEX_ON_OFFER_PUBLISHED_SUBSCRIBER,
      event: OfferPublished,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_OFFER_PUBLISHED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_OFFER_DELETED_SUBSCRIBER,
      event: OfferDeleted,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_OFFER_DELETED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_OFFER_MOVED_SUBSCRIBER,
      event: OfferMoved,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_OFFER_MOVED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_REVISION_PUBLISHED_SUBSCRIBER,
      event: ProductRevisionPublished,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_REVISION_PUBLISHED_SUBSCRIBER, context, {
          productId: event.payload.productId as Id<'Product'>,
        }),
    }),
    subscription({
      name: INDEX_ON_LISTING_CHANGED_SUBSCRIBER,
      event: OfferListingChanged,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_LISTING_CHANGED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_PRODUCT_PAUSED_SUBSCRIBER,
      event: ProductPaused,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_PRODUCT_PAUSED_SUBSCRIBER, context, {
          productId: event.payload.productId as Id<'Product'>,
        }),
    }),
    subscription({
      name: INDEX_ON_AVAILABILITY_CHANGED_SUBSCRIBER,
      event: AvailabilityChanged,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_AVAILABILITY_CHANGED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_PRICE_CHANGED_SUBSCRIBER,
      event: EffectivePriceChanged,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_PRICE_CHANGED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_SELL_UNIT_CHANGED_SUBSCRIBER,
      event: OfferSellUnitChanged,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_SELL_UNIT_CHANGED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
    subscription({
      name: INDEX_ON_PRODUCT_RESUMED_SUBSCRIBER,
      event: ProductResumed,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_PRODUCT_RESUMED_SUBSCRIBER, context, {
          productId: event.payload.productId as Id<'Product'>,
        }),
    }),
    subscription({
      name: INDEX_ON_DIET_REVIEW_DECIDED_SUBSCRIBER,
      event: DietReviewDecided,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_DIET_REVIEW_DECIDED_SUBSCRIBER, context, {
          productId: event.payload.productId as Id<'Product'>,
        }),
    }),
    subscription({
      name: INDEX_ON_DIET_REVIEW_REPORTED_SUBSCRIBER,
      event: DietReviewReported,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_DIET_REVIEW_REPORTED_SUBSCRIBER, context, {
          productId: event.payload.productId as Id<'Product'>,
        }),
    }),
    subscription({
      name: INDEX_ON_HANDLING_CHANGED_SUBSCRIBER,
      event: OfferHandlingChanged,
      inbox: 'none',
      handle: (event, _delivery, context) =>
        run(INDEX_ON_HANDLING_CHANGED_SUBSCRIBER, context, {
          offerIds: [event.payload.offerId as Id<'Offer'>],
        }),
    }),
  ];
}
