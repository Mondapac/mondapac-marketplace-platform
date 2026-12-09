import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';

/**
 * What the price list reader (seller assistant phase 1, PR 5) needs from other modules, as plain
 * shapes: catalog's shared file reader and the seller's own "Add offer" search and Offers list,
 * run with the caller's own `CallContext` (ADR-0019 R3), and the Market's currency. catalog's
 * seller-assistant facade fits it as it is; the module wires the two together.
 */
export interface PriceListTable {
  readonly header: readonly string[];
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
}

export interface PriceListProduct {
  readonly productId: string;
  readonly productCode: string;
  readonly name: string | null;
  readonly brandName: string | null;
  readonly categoryName: string | null;
  readonly alreadySelling: boolean;
}

export type PriceListBarcodeStatus =
  'found' | 'already-selling' | 'not-allowed' | 'not-found' | 'invalid';

export interface PriceListBarcodeMatch {
  readonly input: string;
  readonly status: PriceListBarcodeStatus;
  readonly product: PriceListProduct | null;
}

export interface PriceListNameMatch {
  readonly input: string;
  readonly candidates: readonly PriceListProduct[];
  readonly total: number;
  readonly notice: 'no-activity' | null;
}

export interface PriceListSkuMatch {
  readonly sku: string;
  readonly offerId: string;
  readonly productName: string | null;
}

export type PriceListSourceFailure =
  { readonly code: 'access.denied' } | { readonly code: 'catalog.unavailable' };

export interface PriceListSource {
  /** A refusal carries catalog's file code (`file.too-large`, `file.formula-cell`, ...). */
  readTable(
    bytes: Uint8Array,
    maxRows: number,
  ): Promise<Result<PriceListTable, { readonly code: string }>>;
  matchProducts(
    context: CallContext,
    query: { readonly barcodes: readonly string[]; readonly names: readonly string[] },
  ): Promise<
    Result<
      {
        readonly barcodes: readonly PriceListBarcodeMatch[];
        readonly names: readonly PriceListNameMatch[];
      },
      PriceListSourceFailure
    >
  >;
  matchOwnSkus(
    context: CallContext,
    skus: readonly string[],
  ): Promise<Result<readonly PriceListSkuMatch[], PriceListSourceFailure>>;
  /** The Market's currency (its configured default), an ISO 4217 code. */
  currencyOf(market: MarketContext): string;
}

export const PRICE_LIST_SOURCE = Symbol('ASSISTANT_PRICE_LIST_SOURCE');
