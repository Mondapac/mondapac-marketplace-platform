import type { PurchaseFacts } from '../application/ports/purchase-facts';

/**
 * {@link PurchaseFacts} until the order counting (build PR 1.1) is in this branch: it never answers,
 * so no condition on orders is met or missed. `orders.spend` and `orders.count` stay `planned`, and a
 * program with a planned piece cannot be turned on.
 */
export class UnavailablePurchaseFacts implements PurchaseFacts {
  totals() {
    return Promise.resolve('unavailable' as const);
  }
}
