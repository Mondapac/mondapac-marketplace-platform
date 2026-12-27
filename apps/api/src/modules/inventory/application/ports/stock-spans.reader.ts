import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { InStockSpansMap, SellUnitKey } from '../../contracts/inventory.facade';

/** The read behind `inStockSpans`: see the facade for which key is absent. */
export interface StockSpansReader {
  read(
    market: MarketContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): Promise<InStockSpansMap>;
}

export const STOCK_SPANS_READER = Symbol('STOCK_SPANS_READER');
