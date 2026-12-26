import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AcceptedTaxPair, TaxAcceptanceSource } from '../../domain/product-tax';

/** The tax of one product as its published revision has it, and the difference accepted for it. */
export interface ProductTaxFacts {
  readonly productId: Id<'Product'>;
  /** Null when the product is not on the marketplace (its status is not `published`). */
  readonly published: {
    readonly revisionId: Id<'ProductRevision'>;
    readonly taxCategoryCode: string;
    /** The main category; null without one. */
    readonly categoryId: Id<'Category'> | null;
  } | null;
  /** The open acceptance, whatever pair it holds; null without one. */
  readonly accepted: (AcceptedTaxPair & { readonly id: Id<'ProductTaxAcceptance'> }) | null;
}

export interface NewTaxAcceptance extends AcceptedTaxPair {
  readonly id: Id<'ProductTaxAcceptance'>;
  readonly productId: Id<'Product'>;
  readonly revisionId: Id<'ProductRevision'>;
  readonly reason: string;
  readonly source: TaxAcceptanceSource;
  /** The open acceptance that was read for the product, which this one ends; null without one. */
  readonly replaces: Id<'ProductTaxAcceptance'> | null;
}

/**
 * The accepted tax differences (tax section PR 1.5; `catalog.product_tax_acceptances`): at most
 * one open row per product, written once and ended once. Every method runs in the open unit of the
 * use case, through the Market-scoped client.
 */
export interface ProductTaxAcceptanceStore {
  /** The facts of these products in this Market, in no order; an unknown id is absent. */
  facts(market: MarketContext, ids: readonly Id<'Product'>[]): Promise<readonly ProductTaxFacts[]>;

  /**
   * Stores these acceptances, at most one per product, and ends the ones they replace. A
   * `StaleAggregateError` when another unit accepted or reopened one of the products since the
   * read: its decision is never overwritten unseen.
   */
  accept(
    market: MarketContext,
    acceptances: readonly NewTaxAcceptance[],
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;

  /** Ends the open acceptance of these products; answers the ones that had one, with its id. */
  reopen(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<string, Id<'ProductTaxAcceptance'>>>;
}

export const PRODUCT_TAX_ACCEPTANCE_STORE = Symbol('PRODUCT_TAX_ACCEPTANCE_STORE');
