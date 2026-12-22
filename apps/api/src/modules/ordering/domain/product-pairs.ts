/**
 * "Bought together" per product (related products phase 1, `ordering.product_pairs`): pure
 * counting, no I/O. Rebuilt for a Market every night from the paid orders of the last 90 days.
 *
 * Counted at product level, not per Offer and then summed (Mojtaba's finding on the design): two
 * buyers with one seller and two with another are four buyers of the product, which a per-Offer
 * threshold of 3 would lose. The pair counting itself is the Offer pairs' counter run over product
 * ids (same threshold, same per-order cap, same memory ceiling, same top-partner cut).
 */
import {
  BOUGHT_TOGETHER_MIN_BUYERS,
  MAX_COUNTER_ENTRIES,
  OfferPairCounter,
  storedRows,
  type AddOutcome,
} from './offer-pairs';
import type { SalesExclusions, SalesOrder } from './offer-sales-ranks';

/**
 * The fewest distinct buyer accounts that make a product pair; also a CHECK on the table. Never
 * lower than 3 (Mojtaba, design 3.2): a pair must not reveal what one buyer bought.
 */
export const PRODUCT_PAIR_MIN_BUYERS = BOUGHT_TOGETHER_MIN_BUYERS;

/** One stored row: `pairedProductId` is a partner of `productId`. `buyers` never leaves ordering. */
export interface ProductPairRow {
  readonly productId: string;
  readonly pairedProductId: string;
  readonly buyers: number;
}

/**
 * The products an order counts for: the products of its lines (seller orders that are not
 * cancelled, as read), leaving out the lines of a seller whose team the buyer is tied to, each
 * product once. `excluded` when the buyer is tied to the platform's staff, or every line was left
 * out. A line whose Offer has no known product (`productOf` lacks it) is skipped.
 */
export function countedProducts(
  order: SalesOrder,
  exclusions: SalesExclusions,
  productOf: ReadonlyMap<string, string>,
): readonly string[] | 'excluded' {
  if (exclusions.staffAccounts.has(order.accountId)) return 'excluded';
  const tiedSellers = exclusions.sellerTies.get(order.accountId);
  const products = new Set<string>();
  let kept = false;
  for (const line of order.lines) {
    if (tiedSellers?.has(line.sellerId) === true) continue;
    kept = true;
    const productId = productOf.get(line.offerId);
    if (productId !== undefined) products.add(productId);
  }
  if (!kept && order.lines.length > 0) return 'excluded';
  return [...products];
}

/**
 * Counts product pairs over orders (pure). A pair counts once per distinct buyer however many
 * orders that buyer placed with it; an order with more than 20 distinct products is skipped (a bulk
 * basket); only pairs with at least {@link PRODUCT_PAIR_MIN_BUYERS} distinct buyers are kept. The
 * buyer id lives only in this object's memory for the run: never returned, stored or logged.
 */
export class ProductPairCounter {
  readonly #pairs: OfferPairCounter;

  constructor(maxEntries: number = MAX_COUNTER_ENTRIES) {
    this.#pairs = new OfferPairCounter(maxEntries);
  }

  /** Adds one order's products. `ceiling` means the counter is full: stop and refuse the rebuild. */
  add(buyerId: string, productIds: readonly string[]): AddOutcome {
    return this.#pairs.add(buyerId, productIds);
  }

  /**
   * The rows to store: both directions of each kept pair, each product keeping only its top 24
   * partners (most buyers, ties by product id), because no read asks for more.
   */
  rows(): ProductPairRow[] {
    return storedRows(this.#pairs.pairs()).map((row) => ({
      productId: row.offerId,
      pairedProductId: row.pairedOfferId,
      buyers: row.orders,
    }));
  }
}
