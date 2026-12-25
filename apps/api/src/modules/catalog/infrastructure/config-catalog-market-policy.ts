import { measureUnit } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import type { MarketLocales } from '../../../platform/languages/market-locales';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  CatalogNotConfiguredError,
  type CatalogMarketPolicy,
  type TaxCategoryOption,
} from '../application/ports/catalog-market-policy';
import type { SensitiveChangesPolicy } from '../domain/product-revision-policy';
import { DEFAULT_MAX_PENDING_PROPOSALS } from '../domain/seller-category';

type CatalogSection = NonNullable<MarketConfig['catalog']>;

/** Reads the `catalog` section of the Market file (catalog design 7.1) through the registry. */
export class ConfigCatalogMarketPolicy implements CatalogMarketPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly languages?: MarketLocales,
  ) {}

  taxCategoryCodes(market: MarketContext): readonly string[] {
    return this.section(market).taxCategories.map((category) => category.code);
  }

  taxCategories(market: MarketContext): readonly TaxCategoryOption[] {
    return this.section(market).taxCategories.map(({ code, labelKey }) => ({ code, labelKey }));
  }

  sensitiveChanges(market: MarketContext): SensitiveChangesPolicy {
    return { ...this.section(market).sensitiveChanges };
  }

  locales(market: MarketContext): {
    readonly default: string;
    readonly supported: readonly string[];
  } {
    // The locales belong to the Market, not to the catalog section; a missing section is still
    // a configuration fault (the same answer as the other settings).
    this.section(market);
    const config = this.markets.get(market.marketId);
    // Catalogue texts may be written in Draft and Published languages (ADR-0057).
    const supported = this.languages?.writable(market) ?? config.supportedLocales;
    return { default: config.defaultLocale, supported: [...supported] };
  }

  maxVariantsPerProduct(market: MarketContext): number {
    return this.section(market).maxVariantsPerProduct;
  }

  /** The deepest level of the platform category tree (AU 4, ZZ 3). */
  maxCategoryDepth(market: MarketContext): number {
    return this.section(market).maxCategoryDepth;
  }

  maxCategoryChangeTags(market: MarketContext): number {
    return this.section(market).maxCategoryChangeTags;
  }

  maxCategoryImportRows(market: MarketContext): number {
    return this.section(market).maxCategoryImportRows;
  }

  maxCategoryImportBytes(market: MarketContext): number {
    return this.section(market).maxCategoryImportBytes;
  }

  /** The pending cap of category proposals per seller (CAT-54; AU 5, default 5). */
  maxPendingCategoryProposals(market: MarketContext): number {
    return this.section(market).maxPendingCategoryProposals ?? DEFAULT_MAX_PENDING_PROPOSALS;
  }

  /** Missing means none (ADR-0071 decision 2, point 5): never a default a Market did not choose. */
  maxProductsBeforeApproval(market: MarketContext): number {
    return this.section(market).maxProductsBeforeApproval ?? 0;
  }

  maxVariantAttributes(market: MarketContext): number {
    return this.section(market).maxVariantAttributes;
  }

  units(market: MarketContext): ReturnType<CatalogMarketPolicy['units']> {
    return this.section(market).units.map((unit) => ({
      code: unit.code,
      dimension: measureUnit(unit.code)?.dimension ?? 'count',
      labels: { ...unit.labels },
    }));
  }

  productTypes(market: MarketContext): readonly string[] {
    return [...this.section(market).productTypes];
  }

  defaultFamily(market: MarketContext): string {
    return this.section(market).defaultFamily;
  }

  conditions(market: MarketContext): readonly string[] {
    return [...this.section(market).conditions];
  }

  sellFromCatalogue(market: MarketContext): Promise<boolean> {
    // Async for the store of slice 10: a fault comes back as a rejection too.
    try {
      return Promise.resolve(this.section(market).sellFromCatalogue);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  sellerCanCreateProduct(market: MarketContext): Promise<boolean> {
    try {
      return Promise.resolve(this.section(market).sellerCanCreateProduct);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  approvalRequired(market: MarketContext): Promise<boolean> {
    // The port is async for the store of slice 10: a fault comes back as a rejection too.
    try {
      return Promise.resolve(this.section(market).approvalRequired);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private section(market: MarketContext): CatalogSection {
    const catalog = this.markets.get(market.marketId).catalog;
    if (catalog === undefined) throw new CatalogNotConfiguredError(market.marketId);
    return catalog;
  }
}
