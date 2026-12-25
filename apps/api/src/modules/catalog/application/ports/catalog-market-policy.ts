import type { MarketContext } from '@mondapac/shared-kernel';
import type { SensitiveChangesPolicy } from '../../domain/product-revision-policy';

/** A tax category of the Market: its code and the message key the panels show it by. */
export interface TaxCategoryOption {
  readonly code: string;
  readonly labelKey: string;
}

export const CATALOG_MARKET_POLICY = Symbol('CATALOG_MARKET_POLICY');

/**
 * What the catalog reads from the Market's `catalog` configuration (catalog design 7.1, 7.3): the
 * only way application code reaches these settings, so slice 10 swaps `approvalRequired` for the
 * ADR-0026 store without touching a caller. Every method takes the `MarketContext` (no default
 * Market) and answers for that Market alone. A Market without a `catalog` section is a
 * configuration fault: the methods throw `CatalogNotConfiguredError`, never a permissive value.
 */
export interface CatalogMarketPolicy {
  /** The tax category codes a product may carry, in the order configured. */
  taxCategoryCodes(market: MarketContext): readonly string[];
  /** The tax categories with the label key each is shown by (`catalog.taxCategories`). */
  taxCategories(market: MarketContext): readonly TaxCategoryOption[];
  /** Which changes to a published product go to review (4.3). */
  sensitiveChanges(market: MarketContext): SensitiveChangesPolicy;
  /** The Market's default locale and the locales content may be written in. */
  locales(market: MarketContext): {
    readonly default: string;
    readonly supported: readonly string[];
  };
  /** The most non-retired variants one product may hold (2.1). */
  maxVariantsPerProduct(market: MarketContext): number;
  /** The deepest level of the platform category tree (categories C2; AU 4, ZZ 3). */
  maxCategoryDepth(market: MarketContext): number;
  /** The most tags one move, merge or archive may mark `rechecking` (C4a; AU 50,000). */
  maxCategoryChangeTags(market: MarketContext): number;
  /** The most data rows one category tree import file may hold (C7a; AU 2,000). */
  maxCategoryImportRows(market: MarketContext): number;
  /** The largest category tree import file in bytes (C7a; AU 5 MiB). */
  maxCategoryImportBytes(market: MarketContext): number;
  /** The most products a seller may prepare before it is approved (ADR-0071; AU 20, missing 0). */
  maxProductsBeforeApproval(market: MarketContext): number;
  /** The most option attributes one product may vary on (attributes A2; AU 2). */
  maxVariantAttributes(market: MarketContext): number;
  /** The units a number-with-unit attribute may offer in this Market, with labels (attributes A3). */
  units(market: MarketContext): readonly {
    readonly code: string;
    /** mass, volume, length or count: from the platform's unit table, not the Market file. */
    readonly dimension: string;
    readonly labels: { readonly [locale: string]: string };
  }[];
  /** The product types this Market offers (3.1 rule 4). */
  productTypes(market: MarketContext): readonly string[];
  /** The attribute family a new product starts in (4.1). */
  defaultFamily(market: MarketContext): string;
  /** The condition codes an Offer may carry (7.1). */
  conditions(market: MarketContext): readonly string[];
  /** Whether a seller may create an Offer on a PLATFORM product (7.3, OFR-03); read at creation. */
  sellFromCatalogue(market: MarketContext): Promise<boolean>;
  /** Whether a seller may create a new SELLER product (7.3, OFR-01); read at creation. */
  sellerCanCreateProduct(market: MarketContext): Promise<boolean>;
  /** Whether a new revision waits for review (4.2 row 1); read in the submitting unit. */
  approvalRequired(market: MarketContext): Promise<boolean>;
}

export class CatalogNotConfiguredError extends Error {
  constructor(readonly marketId: string) {
    super(`Market "${marketId}" has no catalog configuration`);
    this.name = 'CatalogNotConfiguredError';
  }
}
