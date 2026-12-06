import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { DeliveredSellerOrder } from '../../ordering';
import type { PurchaseCandidate } from '../domain/eligibility';
import { windowEndsAt } from '../domain/rules';
import type { ReviewsSettings } from './ports/reviews-policy';
import type { ReviewsDependencies } from './reviews-dependencies';

// Eligibility is asked of `ordering` through its facade at write time (owner decision N1); no
// eligibility table is kept here. The customer's own CallContext goes through unchanged, so
// ordering applies its own-resources rule: another customer's orders cannot be asked for.

/**
 * How far back past the review window deliveries are asked for. It only decides whether a refusal
 * is `window-closed` ("too late") or `not-eligible` ("never bought"); the window itself is
 * enforced by `evaluateEligibility` from Market config.
 */
const LOOKBACK_FACTOR = 4;
const CATALOG_BATCH = 200;

export type PurchasesFailure = { readonly code: 'reviews.unavailable' };

export interface DeliveredPurchases {
  readonly orders: readonly DeliveredSellerOrder[];
  /** One candidate per (delivered seller order, offer) whose product catalog could name. */
  readonly candidates: readonly PurchaseCandidate[];
}

export function lookbackSince(now: Temporal.Instant, settings: ReviewsSettings): Temporal.Instant {
  return now.subtract({ hours: settings.reviewWindowDays * 24 * LOOKBACK_FACTOR });
}

export function windowClosesAt(
  deliveredAt: Temporal.Instant,
  settings: ReviewsSettings,
): Temporal.Instant {
  return windowEndsAt(deliveredAt, settings.reviewWindowDays);
}

/**
 * The Market's rules of which purchases count (reviews v2 phase 0, PR 1b): a Pickup purchase only
 * while Pickup orders can review; a refunded line, and for a seller rating a seller order with a
 * refunded line, only while refunded orders can review. A purchase left out is "never bought".
 */
function countedOrders(
  orders: readonly DeliveredSellerOrder[],
  settings: Pick<ReviewsSettings, 'pickupOrders' | 'refundedOrders'>,
  forRating: boolean,
): readonly DeliveredSellerOrder[] {
  return orders.filter(
    (order) =>
      (settings.pickupOrders || !order.pickup) &&
      (settings.refundedOrders || !forRating || order.refundedOfferIds.length === 0),
  );
}

/**
 * The customer's delivered seller orders that count under the Market's rules, each offer mapped to
 * its product. `orders` are the ones a seller rating may be given for; `candidates` leave out a
 * refunded line while refunded orders cannot review.
 */
export async function deliveredPurchases(
  deps: ReviewsDependencies,
  context: CallContext,
  query: { readonly since: Temporal.Instant; readonly sellerOrderId?: Id<'SellerOrder'> },
  withProducts: boolean,
  settings: Pick<ReviewsSettings, 'pickupOrders' | 'refundedOrders'>,
): Promise<Result<DeliveredPurchases, PurchasesFailure>> {
  const delivered = await deps.ordering.myDeliveredSellerOrders(context, {
    deliveredSince: query.since,
    ...(query.sellerOrderId === undefined ? {} : { sellerOrderId: query.sellerOrderId }),
  });
  if (!delivered.ok) return err({ code: 'reviews.unavailable' });
  const orders = countedOrders(delivered.value, settings, true);
  if (!withProducts) return ok({ orders, candidates: [] });

  const productOrders = countedOrders(delivered.value, settings, false);
  const offerIds = [...new Set(productOrders.flatMap((order) => order.offerIds))];
  const productOf = new Map<Id<'Offer'>, Id<'Product'>>();
  for (let from = 0; from < offerIds.length; from += CATALOG_BATCH) {
    const answer = await deps.catalog.offerSellUnits(
      context,
      offerIds.slice(from, from + CATALOG_BATCH),
    );
    if (!answer.ok) return err({ code: 'reviews.unavailable' });
    for (const [offerId, units] of answer.value) productOf.set(offerId, units.productId);
  }
  const candidates: PurchaseCandidate[] = [];
  for (const order of productOrders) {
    for (const offerId of order.offerIds) {
      if (!settings.refundedOrders && order.refundedOfferIds.includes(offerId)) continue;
      const productId = productOf.get(offerId);
      if (productId === undefined) continue;
      candidates.push({
        sellerOrderId: order.sellerOrderId,
        sellerId: order.sellerId,
        offerId,
        productId,
        deliveredAt: order.deliveredAt,
        paidAt: order.paidAt,
      });
    }
  }
  return ok({ orders, candidates });
}
