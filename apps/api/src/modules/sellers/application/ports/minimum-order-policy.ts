import type { MarketContext } from '@mondapac/shared-kernel';

/** The Market values of a minimum order (sellers design 18 decision 3). */
export interface MinimumOrderPolicy {
  /** The Market currency; null for a Market with no `sellers` section, which has no minimums. */
  currency(market: MarketContext): string | null;
  /**
   * The highest minimum order a seller may set now: what an admin set, else `sellers.minimumOrderMax`
   * of the Market file; null for a Market with no `sellers` section. Opens a unit of its own; a failed
   * read throws.
   */
  highest(market: MarketContext): Promise<bigint | null>;
}

export const MINIMUM_ORDER_POLICY = Symbol('MINIMUM_ORDER_POLICY');
