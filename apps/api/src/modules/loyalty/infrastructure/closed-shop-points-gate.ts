import type { ShopPointsGate } from '../application/ports/shop-points-gate';

/**
 * Always closed: the tax adviser has not said which document a shop gets for the charge (ADR-0076).
 * The slice that builds the document puts the topic `seller-points` of `tax` in its place. No setting
 * opens it.
 */
export class ClosedShopPointsGate implements ShopPointsGate {
  open() {
    return Promise.resolve(null);
  }
}
