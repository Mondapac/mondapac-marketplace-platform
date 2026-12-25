import { PAGE_PREVIEWS, type PagePreviews } from '../application/ports/page-previews';
import { FacadePagePreviews } from './facade-page-previews';
import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  RAW_READ_PORT,
  type RawReadPort,
} from '../../../platform/persistence/raw-reads/raw-read-port';
import {
  CATALOG_FACADE,
  CATALOG_FILTERS_FACADE,
  CATALOG_INDEX_FACADE,
  CATALOG_CULTURES_FACADE,
  type CatalogCulturesFacade,
} from '../../catalog';
import type { CatalogFacade, CatalogFiltersFacade, CatalogIndexFacade } from '../../catalog';
import { SEARCH_FILTER_SOURCE, type SearchFilterSource } from '../application/ports/search-filters';
import { FacadeSearchFilters } from './facade-search-filters';
import { CERTIFICATION_FACADE, type CertificationFacade } from '../../certification';
import { ENGAGEMENT_FACADE, type EngagementFacade } from '../../engagement';
import { INVENTORY_FACADE, type InventoryFacade } from '../../inventory';
import { ORDERING_RANKING_FACADE, type OrderingRankingFacade } from '../../ordering';
import { STOREFRONT_FACADE, type StorefrontFacade } from '../../storefront';
import {
  SALES_RANKS,
  SHOWCASE_DEFINITIONS,
  SHOWCASE_DOCUMENTS_READER,
  type SalesRanks,
  type ShowcaseDefinitions,
  type ShowcaseDocumentsReader,
} from '../application/ports/showcase-sources';
import { SHOWCASE_CACHE, ShowcaseCache } from '../application/showcase-cache';
import { FacadeSalesRanks } from './facade-sales-ranks';
import { FacadeShowcaseDefinitions } from './facade-showcase-definitions';
import { PrismaShowcaseDocumentsReader } from './prisma-showcase-documents.reader';
import {
  PRICING_FACADE,
  PRICING_SPECIALS_FACADE,
  type PricingFacade,
  type PricingSpecialsFacade,
} from '../../pricing';
import { PROMOTIONS_FACADE, type PromotionsFacade } from '../../promotions';
import { REVIEWS_FACADE, type ReviewsFacade } from '../../reviews';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  OFFER_DOCUMENT_REPOSITORY,
  type OfferDocumentRepository,
} from '../application/ports/offer-document.repository';
import { OFFER_FEED, type OfferFeed } from '../application/ports/offer-feed';
import { OFFER_CULTURE_SOURCE, type OfferCultureSource } from '../application/ports/offer-cultures';
import { FacadeOfferCultures } from './facade-offer-cultures';
import { OFFER_DIET_SOURCE, type OfferDietSource } from '../application/ports/offer-diet-facts';
import { FacadeOfferDietFacts } from './facade-offer-diet-facts';
import { FOOD_FILTER_SOURCE, type FoodFilterSource } from '../application/ports/food-filters';
import { FacadeFoodFilters } from './facade-food-filters';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { SELL_UNIT_STATES, type SellUnitStates } from '../application/ports/sell-unit-states';
import {
  OFFER_VARIANT_READER,
  type OfferVariantReader,
} from '../application/ports/offer-variant.reader';
import {
  OFFER_SEARCH_READER,
  type OfferSearchReader,
} from '../application/ports/offer-search.reader';
import { PUBLIC_VISIBILITY, type PublicVisibility } from '../application/ports/public-visibility';
import { SEARCH_POLICY, type SearchPolicy } from '../application/ports/search-policy';
import {
  SELLER_ELIGIBILITY,
  type SellerEligibility,
} from '../application/ports/seller-eligibility';
import {
  SHELF_DOCUMENTS_READER,
  type ShelfDocumentsReader,
} from '../application/ports/shelf-documents.reader';
import { SHELF_SOURCES, type ShelfSources } from '../application/ports/shelf-sources';
import { WAS_PRICE_CHECK, type WasPriceCheck } from '../application/ports/was-price-check';
import { SPECIAL_PRICES, type SpecialPrices } from '../application/ports/special-prices';
import { FacadeSpecialPrices } from './facade-special-prices';
import { SALE_PRICES, type SalePrices } from '../application/ports/sale-prices';
import {
  OFFER_CANDIDATES_READER,
  type OfferCandidatesReader,
} from '../application/ports/offer-candidates.reader';
import { PrismaOfferCandidatesReader } from './prisma-offer-candidates.reader';
import { FacadeSalePrices } from './facade-sale-prices';
import { FacadeWasPriceCheck } from './facade-was-price-check';
import {
  PRODUCT_DETAIL_SOURCES,
  type ProductDetailSources,
} from '../application/ports/product-detail-sources';
import { PRODUCT_IMAGES, type ProductImages } from '../application/ports/product-images';
import { BRAND_PRODUCTS, type BrandProducts } from '../application/ports/brand-products';
import { STORE_RESOLVER, type StoreResolver } from '../application/ports/store-resolver';
import {
  CATEGORY_SUBTREE_SOURCE,
  type CategorySubtreeSource,
} from '../application/ports/category-subtree';
import {
  PRODUCT_RATING_REPOSITORY,
  PRODUCT_RATING_SOURCE,
  type ProductRatingRepository,
  type ProductRatingSource,
} from '../application/ports/product-rating';
import { FacadeProductRatingSource } from './facade-product-rating-source';
import { PrismaProductRatingRepository } from './prisma-product-rating.repository';
import { FacadeCategorySubtree } from './facade-category-subtree';
import { FacadeProductImages } from './facade-product-images';
import { FacadeBrandProducts } from './facade-brand-products';
import { FacadeShowcaseTiles } from './facade-showcase-tiles';
import { SHOWCASE_TILES, type ShowcaseTiles } from '../application/ports/showcase-tiles';
import { FacadeStoreResolver } from './facade-store-resolver';
import { PERSONAL_SIGNALS, type PersonalSignals } from '../application/ports/personal-signals';
import { FacadePersonalSignals } from './facade-personal-signals';
import { FacadeProductDetailSources } from './facade-product-detail-sources';
import { FacadeShelfSources } from './facade-shelf-sources';
import { FacadePublishedVariants } from './facade-published-variants';
import {
  PUBLISHED_VARIANTS,
  type PublishedVariants,
} from '../application/ports/published-variants';
import { PrismaShelfDocumentsReader } from './prisma-shelf-documents.reader';
import { ConfigSearchPolicy } from './config-search-policy';
import { FacadeOfferFeed } from './facade-offer-feed';
import { FacadeSellUnitStates } from './facade-sell-unit-states';
import { PrismaOfferVariantReader } from './prisma-offer-variant.reader';
import { FacadePublicVisibility } from './facade-public-visibility';
import { FacadeSellerEligibility } from './facade-seller-eligibility';
import { PrismaOfferDocumentRepository } from './prisma-offer-document.repository';
import { OFFER_FACET_READER, type OfferFacetReader } from '../application/ports/offer-facet.reader';
import { OFFER_SEARCH_INDEX, type OfferSearchIndex } from '../application/ports/offer-search-index';
import {
  CATEGORY_KEYWORD_SOURCE,
  type CategoryKeywordSource,
} from '../application/ports/category-keywords';
import { CATEGORY_TREE_SOURCE, type CategoryTreeSource } from '../application/ports/category-tree';
import { RawOfferScopeReader } from './raw-offer-scope.reader';
import { RawStoreSearchReader } from './raw-store-search.reader';
import { RawSuggestReader } from './raw-suggest.reader';
import { InMemorySuggestCache } from './in-memory-suggest-cache';
import { SUGGEST_CACHE, type SuggestCache } from '../application/ports/suggest-cache';
import { CLOCK } from '../../../platform/clock/clock.module';
import type { Clock } from '@mondapac/shared-kernel';
import { PrismaStoreDocumentRepository } from './prisma-store-document.repository';
import {
  STORE_DOCUMENT_REPOSITORY,
  type StoreDocumentRepository,
} from '../application/ports/store-document.repository';
import { PostgresOfferSearchIndex } from './postgres-offer-search-index';
import { FacadeCategoryKeywords } from './facade-category-keywords';
import { FacadeCategoryTree } from './facade-category-tree';
import { FacadeStoreDirectory } from './facade-store-directory';
import { STORE_DIRECTORY, type StoreDirectory } from '../application/ports/store-directory';
import { RawOfferFacetReader } from './raw-offer-facet.reader';
import { RawOfferSearchReader } from './raw-offer-search.reader';
import {
  INDEX_STAMP,
  REINDEX_PROGRESS,
  type IndexStamp,
  type ReindexProgress,
} from '../application/ports/reindex';
import { FacadeIndexStamp } from './facade-index-stamp';
import { PrismaReindexProgress } from './prisma-reindex-progress';
import { PrismaLiveListingCounter } from './prisma-live-listing-counter';
import {
  LIVE_LISTING_COUNTER,
  type LiveListingCounter,
} from '../application/ports/live-listing-counter';
import { ZERO_RESULT_LOG, type ZeroResultLog } from '../application/ports/zero-result-log';
import { PrismaZeroResultLog } from './prisma-zero-result-log';

/**
 * Binds the ports of search. Only this layer may reach `PrismaService`, the module's own raw read
 * port (bound in the module with `PersistenceModule.rawReadFor('search')`) and the facades of
 * other modules.
 */
export const searchProviders: readonly FactoryProvider[] = [
  // Showcases (phase 1): storefront's live definitions, ordering's sales ranks, search's own
  // newest and top-rated reads, and the per-instance answer cache (30 s at most).
  {
    provide: SHOWCASE_DEFINITIONS,
    inject: [STOREFRONT_FACADE],
    useFactory: (storefront: StorefrontFacade): ShowcaseDefinitions =>
      new FacadeShowcaseDefinitions(storefront),
  },
  {
    // The page preview (page editor PR 1.1): storefront's one-time preview links.
    provide: PAGE_PREVIEWS,
    inject: [STOREFRONT_FACADE],
    useFactory: (storefront: StorefrontFacade): PagePreviews => new FacadePagePreviews(storefront),
  },
  {
    provide: SALES_RANKS,
    inject: [ORDERING_RANKING_FACADE],
    useFactory: (ordering: OrderingRankingFacade): SalesRanks => new FacadeSalesRanks(ordering),
  },
  {
    provide: SHOWCASE_DOCUMENTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ShowcaseDocumentsReader =>
      new PrismaShowcaseDocumentsReader(prisma),
  },
  { provide: SHOWCASE_CACHE, useFactory: (): ShowcaseCache => new ShowcaseCache() },
  {
    provide: ZERO_RESULT_LOG,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ZeroResultLog => new PrismaZeroResultLog(prisma),
  },
  {
    provide: LIVE_LISTING_COUNTER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): LiveListingCounter => new PrismaLiveListingCounter(prisma),
  },
  {
    provide: OFFER_DOCUMENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferDocumentRepository =>
      new PrismaOfferDocumentRepository(prisma),
  },
  {
    provide: OFFER_SEARCH_READER,
    inject: [RAW_READ_PORT],
    useFactory: (rawReads: RawReadPort): OfferSearchReader => new RawOfferSearchReader(rawReads),
  },
  {
    provide: REINDEX_PROGRESS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReindexProgress => new PrismaReindexProgress(prisma),
  },
  {
    provide: INDEX_STAMP,
    inject: [CATALOG_INDEX_FACADE],
    useFactory: (catalog: CatalogIndexFacade): IndexStamp => new FacadeIndexStamp(catalog),
  },
  {
    provide: OFFER_FACET_READER,
    inject: [RAW_READ_PORT],
    useFactory: (rawReads: RawReadPort): OfferFacetReader => new RawOfferFacetReader(rawReads),
  },
  {
    provide: SEARCH_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): SearchPolicy => new ConfigSearchPolicy(markets),
  },
  {
    provide: SELL_UNIT_STATES,
    inject: [INVENTORY_FACADE, PRICING_FACADE],
    useFactory: (inventory: InventoryFacade, pricing: PricingFacade): SellUnitStates =>
      new FacadeSellUnitStates(inventory, pricing),
  },
  {
    provide: OFFER_VARIANT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferVariantReader => new PrismaOfferVariantReader(prisma),
  },
  {
    provide: OFFER_CULTURE_SOURCE,
    inject: [CATALOG_CULTURES_FACADE],
    useFactory: (cultures: CatalogCulturesFacade): OfferCultureSource =>
      new FacadeOfferCultures(cultures),
  },
  {
    provide: FOOD_FILTER_SOURCE,
    inject: [SETTINGS_FACADE, CATALOG_FILTERS_FACADE],
    useFactory: (settings: SettingsFacade, catalog: CatalogFiltersFacade): FoodFilterSource =>
      new FacadeFoodFilters(settings, catalog),
  },
  {
    provide: OFFER_DIET_SOURCE,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): OfferDietSource => new FacadeOfferDietFacts(catalog),
  },
  {
    provide: OFFER_FEED,
    inject: [CATALOG_INDEX_FACADE],
    useFactory: (catalog: CatalogIndexFacade): OfferFeed => new FacadeOfferFeed(catalog),
  },
  {
    provide: PUBLIC_VISIBILITY,
    inject: [CATALOG_FACADE, SELLERS_FACADE],
    useFactory: (catalog: CatalogFacade, sellers: SellersFacade): PublicVisibility =>
      new FacadePublicVisibility(catalog, sellers),
  },
  {
    provide: SELLER_ELIGIBILITY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerEligibility => new FacadeSellerEligibility(sellers),
  },
  {
    provide: SHELF_DOCUMENTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ShelfDocumentsReader =>
      new PrismaShelfDocumentsReader(prisma),
  },
  {
    provide: SHELF_SOURCES,
    inject: [ORDERING_RANKING_FACADE, PRICING_SPECIALS_FACADE],
    useFactory: (ordering: OrderingRankingFacade, pricing: PricingSpecialsFacade): ShelfSources =>
      new FacadeShelfSources(ordering, pricing),
  },
  {
    provide: SPECIAL_PRICES,
    inject: [PRICING_FACADE],
    useFactory: (pricing: PricingFacade): SpecialPrices => new FacadeSpecialPrices(pricing),
  },
  {
    provide: SALE_PRICES,
    inject: [PROMOTIONS_FACADE],
    useFactory: (promotions: PromotionsFacade): SalePrices => new FacadeSalePrices(promotions),
  },
  {
    provide: OFFER_CANDIDATES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferCandidatesReader =>
      new PrismaOfferCandidatesReader(prisma),
  },
  {
    provide: WAS_PRICE_CHECK,
    inject: [PROMOTIONS_FACADE],
    useFactory: (promotions: PromotionsFacade): WasPriceCheck =>
      new FacadeWasPriceCheck(promotions),
  },
  {
    provide: PUBLISHED_VARIANTS,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): PublishedVariants => new FacadePublishedVariants(catalog),
  },
  {
    provide: PRODUCT_IMAGES,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): ProductImages => new FacadeProductImages(catalog),
  },
  {
    provide: STORE_RESOLVER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): StoreResolver => new FacadeStoreResolver(sellers),
  },
  {
    provide: BRAND_PRODUCTS,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): BrandProducts => new FacadeBrandProducts(catalog),
  },
  {
    provide: SHOWCASE_TILES,
    inject: [CATALOG_FACADE, CATALOG_INDEX_FACADE],
    useFactory: (catalog: CatalogFacade, index: CatalogIndexFacade): ShowcaseTiles =>
      new FacadeShowcaseTiles(catalog, index),
  },
  {
    provide: OFFER_SEARCH_INDEX,
    inject: [RAW_READ_PORT],
    useFactory: (rawReads: RawReadPort): OfferSearchIndex =>
      new PostgresOfferSearchIndex(
        new RawOfferSearchReader(rawReads),
        new RawOfferFacetReader(rawReads),
        new RawOfferScopeReader(rawReads),
        new RawStoreSearchReader(rawReads),
        new RawSuggestReader(rawReads),
      ),
  },
  {
    // In-process today (no Redis client in the platform); a shared cache replaces it here.
    provide: SUGGEST_CACHE,
    inject: [CLOCK],
    useFactory: (clock: Clock): SuggestCache => new InMemorySuggestCache(clock),
  },
  {
    provide: STORE_DOCUMENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StoreDocumentRepository =>
      new PrismaStoreDocumentRepository(prisma),
  },
  {
    provide: STORE_DIRECTORY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): StoreDirectory => new FacadeStoreDirectory(sellers),
  },
  {
    provide: CATEGORY_KEYWORD_SOURCE,
    inject: [CATALOG_INDEX_FACADE],
    useFactory: (catalog: CatalogIndexFacade): CategoryKeywordSource =>
      new FacadeCategoryKeywords(catalog),
  },
  {
    provide: CATEGORY_TREE_SOURCE,
    inject: [CATALOG_INDEX_FACADE],
    useFactory: (catalog: CatalogIndexFacade): CategoryTreeSource =>
      new FacadeCategoryTree(catalog),
  },
  {
    provide: CATEGORY_SUBTREE_SOURCE,
    inject: [CATALOG_INDEX_FACADE],
    useFactory: (catalog: CatalogIndexFacade): CategorySubtreeSource =>
      new FacadeCategorySubtree(catalog),
  },
  {
    provide: SEARCH_FILTER_SOURCE,
    inject: [CATALOG_FILTERS_FACADE],
    useFactory: (catalog: CatalogFiltersFacade): SearchFilterSource =>
      new FacadeSearchFilters(catalog),
  },
  {
    provide: PERSONAL_SIGNALS,
    inject: [ENGAGEMENT_FACADE, CERTIFICATION_FACADE],
    useFactory: (
      engagement: EngagementFacade,
      certification: CertificationFacade,
    ): PersonalSignals => new FacadePersonalSignals(engagement, certification),
  },
  {
    provide: PRODUCT_DETAIL_SOURCES,
    inject: [CATALOG_FACADE, PRICING_FACADE, INVENTORY_FACADE, SELLERS_FACADE],
    useFactory: (
      catalog: CatalogFacade,
      pricing: PricingFacade,
      inventory: InventoryFacade,
      sellers: SellersFacade,
    ): ProductDetailSources => new FacadeProductDetailSources(catalog, pricing, inventory, sellers),
  },
  {
    provide: PRODUCT_RATING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductRatingRepository =>
      new PrismaProductRatingRepository(prisma),
  },
  {
    provide: PRODUCT_RATING_SOURCE,
    inject: [REVIEWS_FACADE],
    useFactory: (reviews: ReviewsFacade): ProductRatingSource =>
      new FacadeProductRatingSource(reviews),
  },
];
