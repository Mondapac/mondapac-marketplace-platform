import type { ShopPointsGate } from '../application/ports/shop-points-gate';

/**
 * Always closed: the tax adviser has not said which document a shop gets for the charge (ADR-0078).
 * An admin can record the answers under the topic `seller-points` of `tax`, which is on hold. The slice
 * that builds the document takes it off hold and puts a reader of it in this place. No setting opens it.
 */
export class ClosedShopPointsGate implements ShopPointsGate {
  open() {
    return Promise.resolve(null);
  }
}
