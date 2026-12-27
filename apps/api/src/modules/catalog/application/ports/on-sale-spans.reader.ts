import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { OnSaleSpansMap, SellUnitKey } from '../../contracts/catalog.facade';

/** The read behind `onSaleSpans`: see the facade for what counts and which key is absent. */
export interface OnSaleSpansReader {
  read(
    market: MarketContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): Promise<OnSaleSpansMap>;
}

export const ON_SALE_SPANS_READER = Symbol('ON_SALE_SPANS_READER');
