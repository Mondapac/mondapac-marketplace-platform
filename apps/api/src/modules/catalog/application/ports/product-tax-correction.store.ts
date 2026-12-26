import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ProductScope } from '../../domain/product';
import type {
  TaxCorrectionItemState,
  TaxCorrectionLine,
  TaxCorrectionSkip,
  TaxCorrectionState,
} from '../../domain/product-tax-correction';

/** What preparing a batch reads of one product. */
export interface TaxCorrectionProduct {
  readonly productId: Id<'Product'>;
  readonly scope: ProductScope;
  readonly sellerId: Id<'Seller'> | null;
  /** A version of the seller waits for review. */
  readonly pending: boolean;
  /** Null when the product is not on the marketplace. */
  readonly published: {
    readonly revisionId: Id<'ProductRevision'>;
    readonly taxCategoryCode: string;
    /** The main category; null without one. */
    readonly categoryId: Id<'Category'> | null;
  } | null;
}

export interface TaxCorrectionBatch {
  readonly id: Id<'ProductTaxCorrection'>;
  readonly state: TaxCorrectionState;
  readonly reason: string;
  /** SHA-256 (hex) of `taxCorrectionText` when the batch was prepared. */
  readonly digest: string;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly version: number;
}

export interface TaxCorrectionItem extends TaxCorrectionLine {
  readonly state: TaxCorrectionItemState;
  readonly skip: TaxCorrectionSkip | null;
}

/** The corrected products of one seller whose mail is due. */
export interface TaxCorrectionNotice {
  readonly sellerId: Id<'Seller'>;
  /** Failed sends so far. */
  readonly attempts: number;
  readonly products: readonly {
    readonly productCode: string;
    /** The name in the asked locale, from the corrected revision; null without one. */
    readonly name: string | null;
    readonly fromTaxCode: string;
    readonly toTaxCode: string;
  }[];
}

/**
 * The batches of tax corrections (tax section PR 1.6; `catalog.product_tax_corrections` and its
 * items). Every method runs in the caller's unit, through the Market-scoped client. What a batch
 * says is written once; only drafts are ever deleted.
 */
export interface ProductTaxCorrectionStore {
  /** The facts of these products in this Market, in no order; an unknown id is absent. */
  products(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
  ): Promise<readonly TaxCorrectionProduct[]>;

  /**
   * Stores a prepared batch (`draft`, version 1) with its lines. Removes this admin's earlier draft
   * and the drafts prepared before `expired`: nobody can confirm those any more.
   */
  add(
    market: MarketContext,
    batch: Pick<
      TaxCorrectionBatch,
      'id' | 'reason' | 'digest' | 'createdByAccountId' | 'createdAt'
    >,
    lines: readonly TaxCorrectionLine[],
    expired: Temporal.Instant,
  ): Promise<void>;

  find(market: MarketContext, id: Id<'ProductTaxCorrection'>): Promise<TaxCorrectionBatch | null>;

  /** The products of a batch, by product id. */
  items(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
  ): Promise<readonly TaxCorrectionItem[]>;

  /** Gives a draft at this version to the worker; false when it is not a draft at it any more. */
  confirm(
    market: MarketContext,
    batch: Pick<TaxCorrectionBatch, 'id' | 'version'>,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Takes the batch confirmed first that is queued, or running with a lease that ran out, for
   * `holder` until `leaseUntil`; null when there is none. A second runner gets null.
   */
  claim(
    market: MarketContext,
    holder: string,
    now: Temporal.Instant,
    leaseUntil: Temporal.Instant,
  ): Promise<TaxCorrectionBatch | null>;

  /** Extends the lease; false when the holder lost it. */
  renew(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
    holder: string,
    leaseUntil: Temporal.Instant,
  ): Promise<boolean>;

  /** Writes what became of a waiting product; false when it was not waiting any more. */
  settle(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
    productId: Id<'Product'>,
    outcome:
      | { readonly state: 'corrected'; readonly revisionId: Id<'ProductRevision'> }
      | { readonly state: 'skipped'; readonly skip: TaxCorrectionSkip },
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Counts a failed unit of a waiting product; at `attempts` it is settled as `failed`. True when it
   * is given up now.
   */
  attemptFailed(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
    productId: Id<'Product'>,
    attempts: number,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** One seller whose mail is due at `now`, or null. */
  dueNotice(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
    locale: string,
    now: Temporal.Instant,
  ): Promise<TaxCorrectionNotice | null>;

  /** True while a seller's mail is neither sent nor given up. */
  hasOpenNotices(market: MarketContext, id: Id<'ProductTaxCorrection'>): Promise<boolean>;

  /**
   * Records what became of a seller's mail: sent, to be tried again at `nextAttemptAt`, or given
   * up (`nextAttemptAt` null).
   */
  noticeSettled(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
    sellerId: Id<'Seller'>,
    outcome:
      | { readonly sent: true }
      | {
          readonly sent: false;
          readonly attempts: number;
          readonly nextAttemptAt: Temporal.Instant | null;
        },
    now: Temporal.Instant,
  ): Promise<void>;

  /** Ends a running batch of this holder. */
  finish(
    market: MarketContext,
    id: Id<'ProductTaxCorrection'>,
    holder: string,
    now: Temporal.Instant,
  ): Promise<boolean>;
}

export const PRODUCT_TAX_CORRECTION_STORE = Symbol('PRODUCT_TAX_CORRECTION_STORE');
