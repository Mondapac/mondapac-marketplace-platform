import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { ENGAGEMENT_FACADE, EngagementModule, type EngagementFacade } from '../engagement';
import { InventoryModule } from '../inventory';
import { ORDERING_RANKING_FACADE, OrderingModule, type OrderingRankingFacade } from '../ordering';
import { PRICING_SPECIALS_FACADE, PricingModule, type PricingSpecialsFacade } from '../pricing';
import { PROMOTIONS_FACADE, PromotionsModule, type PromotionsFacade } from '../promotions';
import { CATALOG_ACTIVITIES_FACADE, CatalogModule, type CatalogActivitiesFacade } from '../catalog';
import {
  CERTIFICATION_FACADE,
  CertificationModule,
  type CertificationFacade,
} from '../certification';
import { REVIEWS_FACADE, ReviewsModule, type ReviewsFacade } from '../reviews';
import { SELLERS_FACADE, SellersModule, type SellersFacade } from '../sellers';
import { SHIPPING_FACADE, ShippingModule, type ShippingFacade } from '../shipping';
import { SETTINGS_FACADE, SettingsModule, type SettingsFacade } from '../settings';
import { CATEGORY_SUBTREE_SOURCE } from './application/ports/category-subtree';
import { OFFER_DOCUMENT_REPOSITORY } from './application/ports/offer-document.repository';
import { OFFER_FEED } from './application/ports/offer-feed';
import { OFFER_SEARCH_INDEX } from './application/ports/offer-search-index';
import { CATEGORY_KEYWORD_SOURCE } from './application/ports/category-keywords';
import { CATEGORY_TREE_SOURCE } from './application/ports/category-tree';
import { STORE_DIRECTORY } from './application/ports/store-directory';
import { STORE_DOCUMENT_REPOSITORY } from './application/ports/store-document.repository';
import { OFFER_CULTURE_SOURCE } from './application/ports/offer-cultures';
import { OFFER_DIET_SOURCE } from './application/ports/offer-diet-facts';
import { FOOD_FILTER_SOURCE } from './application/ports/food-filters';
import { OFFER_SEARCH_READER } from './application/ports/offer-search.reader';
import { SEARCH_FILTER_SOURCE } from './application/ports/search-filters';
import { PRODUCT_IMAGES } from './application/ports/product-images';
import {
  PRODUCT_RATING_REPOSITORY,
  PRODUCT_RATING_SOURCE,
} from './application/ports/product-rating';
import { BRAND_PRODUCTS } from './application/ports/brand-products';
import { SHOWCASE_TILES } from './application/ports/showcase-tiles';
import { STORE_RESOLVER } from './application/ports/store-resolver';
import { PERSONAL_SIGNALS } from './application/ports/personal-signals';
import { PUBLIC_VISIBILITY } from './application/ports/public-visibility';
import { SEARCH_POLICY, type SearchPolicy } from './application/ports/search-policy';
import { ZERO_RESULT_LOG, type ZeroResultLog } from './application/ports/zero-result-log';
import { SELLER_ELIGIBILITY } from './application/ports/seller-eligibility';
import { SELL_UNIT_STATES } from './application/ports/sell-unit-states';
import { OFFER_VARIANT_READER } from './application/ports/offer-variant.reader';
import { SHELF_DOCUMENTS_READER } from './application/ports/shelf-documents.reader';
import { SHELF_SOURCES } from './application/ports/shelf-sources';
import { SALE_PRICES } from './application/ports/sale-prices';
import { WAS_PRICE_CHECK } from './application/ports/was-price-check';
import { PRODUCT_DETAIL_SOURCES } from './application/ports/product-detail-sources';
import { PUBLISHED_VARIANTS } from './application/ports/published-variants';
import type { ProductDetailDependencies } from './application/product-detail-dependencies';
import type { RecommendationDependencies } from './application/recommendation-dependencies';
import type { ShelfDependencies } from './application/shelf-dependencies';
import { ListBoughtTogether } from './application/use-cases/list-bought-together.use-case';
import { ListBestsellers } from './application/use-cases/list-bestsellers.use-case';
import { ListForYouGuest } from './application/use-cases/list-for-you-guest.use-case';
import { ListForYou } from './application/use-cases/list-for-you.use-case';
import { ListRecentlyViewedGuest } from './application/use-cases/list-recently-viewed-guest.use-case';
import { ListRecentlyViewed } from './application/use-cases/list-recently-viewed.use-case';
import { ListOffers } from './application/use-cases/list-offers.use-case';
import { OffersReader, type OffersDependencies } from './application/offers-reader';
import { OFFER_CANDIDATES_READER } from './application/ports/offer-candidates.reader';
import { ListSpecials } from './application/use-cases/list-specials.use-case';
import type { SearchDependencies } from './application/search-dependencies';
import { RebuildOfferIndex } from './application/use-cases/rebuild-offer-index.use-case';
import { ViewProductDetail } from './application/use-cases/view-product-detail.use-case';
import { SearchProducts } from './application/use-cases/search-products.use-case';
import { SearchStores } from './application/use-cases/search-stores.use-case';
import { SuggestSearch } from './application/use-cases/suggest-search.use-case';
import type { SuggestDependencies } from './application/suggest-dependencies';
import { SUGGEST_CACHE } from './application/ports/suggest-cache';
import { SyncProductRatings } from './application/use-cases/sync-product-ratings.use-case';
import type { RatingSyncDependencies } from './application/rating-sync-dependencies';
import { SyncOfferDocuments } from './application/use-cases/sync-offer-documents.use-case';
import { searchProviders } from './infrastructure/search-providers';
import { ReindexOfferAttributes } from './application/use-cases/reindex-offer-attributes.use-case';
import {
  RequestOfferReindex,
  type RequestOfferReindexDependencies,
} from './application/use-cases/request-offer-reindex.use-case';
import type { ReindexDependencies } from './application/reindex-dependencies';
import { INDEX_STAMP, REINDEX_PROGRESS } from './application/ports/reindex';
import { reindexAttributesJob } from './presentation/jobs/reindex-offer-attributes.job';
import { rebuildIndexJob } from './presentation/jobs/rebuild-offer-index.job';
import { syncRatingsJob } from './presentation/jobs/sync-product-ratings.job';
import { ForYouController } from './presentation/for-you.controller';
import { RecentlyViewedController } from './presentation/recently-viewed.controller';
import { ProductDetailController } from './presentation/product-detail.controller';
import { SearchController } from './presentation/search.controller';
import {
  MyStoreDirectoryController,
  StoreDirectoryController,
} from './presentation/store-directory.controller';
import { FOLLOWED_STORES, type FollowedStores } from './application/ports/followed-stores';
import type { StoreSearchReader } from './application/ports/store-search.reader';
import { StoreDirectoryReader } from './application/store-directory-reader';
import { ListMyStoreDirectory } from './application/use-cases/my-store-directory.use-case';
import { FacadeFollowedStores } from './infrastructure/facade-followed-stores';
import { ListStoreDirectory } from './application/use-cases/store-directory.use-case';
import {
  STORE_DIRECTORY_SOURCES,
  type StoreDirectorySources,
} from './application/ports/store-directory-sources';
import { FacadeStoreDirectorySources } from './infrastructure/facade-store-directory-sources';
import type { StoreDocumentRepository } from './application/ports/store-document.repository';
import { BoughtTogetherController } from './presentation/bought-together.controller';
import { ShelfController } from './presentation/shelf.controller';
import {
  AdminShowcasePreviewController,
  ShowcaseController,
} from './presentation/showcase.controller';
import { ListShowcases } from './application/use-cases/list-showcases.use-case';
import { ListPersonalShowcaseGuest } from './application/use-cases/list-personal-showcase-guest.use-case';
import {
  ListPersonalShowcase,
  type PersonalShowcaseDependencies,
} from './application/use-cases/list-personal-showcase.use-case';
import { PersonalShowcaseController } from './presentation/personal-showcase.controller';
import { PreviewShowcase } from './application/use-cases/preview-showcase.use-case';
import {
  ViewPagePreview,
  type PagePreviewDependencies,
} from './application/use-cases/view-page-preview.use-case';
import { PAGE_PREVIEWS } from './application/ports/page-previews';
import { PagePreviewController } from './presentation/page-preview.controller';
import { CheckShowcaseHealth } from './application/use-cases/check-showcase-health.use-case';
import { checkShowcaseHealthJob } from './presentation/jobs/check-showcase-health.job';
import type { ShowcaseDependencies } from './application/showcase-dependencies';
import {
  SALES_RANKS,
  SHOWCASE_DEFINITIONS,
  SHOWCASE_DOCUMENTS_READER,
} from './application/ports/showcase-sources';
import { SHOWCASE_CACHE } from './application/showcase-cache';
import { SITE_OFFERS, StorefrontModule, type SiteOffersRegistry } from '../storefront';
import type { ProductSpecialsDependencies } from './application/product-specials-dependencies';
import { SPECIAL_PRICES } from './application/ports/special-prices';
import { DescribeProductSpecials } from './application/use-cases/describe-product-specials.use-case';
import { StorefrontProductSpecials } from './infrastructure/storefront-product-specials';
import { catalogIndexSubscriptions } from './presentation/subscribers/catalog-index.subscriptions';
import { namesIndexSubscriptions } from './presentation/subscribers/names-index.subscriptions';
import { sellerAccessIndexSubscriptions } from './presentation/subscribers/seller-access-index.subscriptions';
import { cultureIndexSubscriptions } from './presentation/subscribers/culture-index.subscriptions';
import {
  SEARCH_ASSISTANT_FACADE,
  SEARCH_REPORTING_FACADE,
  SEARCH_SUPPLY_FACADE,
} from './contracts';
import {
  ZeroResultTextsOf,
  type ZeroResultDependencies,
} from './application/use-cases/zero-result-texts.use-case';
import { PurgeZeroResultQueries } from './application/use-cases/purge-zero-result-queries.use-case';
import { SearchReportingFacadeImplementation } from './presentation/search-reporting.facade';
import { purgeZeroResultQueriesJob } from './presentation/jobs/purge-zero-result-queries.job';
import type { Clock } from '@mondapac/shared-kernel';
import {
  LIVE_LISTING_COUNTER,
  type LiveListingCounter,
} from './application/ports/live-listing-counter';
import { CountLiveListings } from './application/use-cases/count-live-listings.use-case';
import { SearchSupplyFacadeImplementation } from './presentation/search-supply.facade';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { SearchAssistantFacadeImplementation } from './presentation/search-assistant.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: SearchDependencies) => U;

const PORTS: readonly [keyof SearchDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['documents', OFFER_DOCUMENT_REPOSITORY],
  ['index', OFFER_SEARCH_INDEX],
  ['filterSource', SEARCH_FILTER_SOURCE],
  ['policy', SEARCH_POLICY],
  ['feed', OFFER_FEED],
  ['visibility', PUBLIC_VISIBILITY],
  ['sellers', SELLER_ELIGIBILITY],
  ['sellUnits', SELL_UNIT_STATES],
  ['variants', OFFER_VARIANT_READER],
  ['clock', CLOCK],
  ['shelves', SHELF_DOCUMENTS_READER],
  ['stores', STORE_RESOLVER],
  ['brands', BRAND_PRODUCTS],
  ['images', PRODUCT_IMAGES],
  ['categories', CATEGORY_SUBTREE_SOURCE],
  ['categoryTree', CATEGORY_TREE_SOURCE],
  ['categoryKeywords', CATEGORY_KEYWORD_SOURCE],
  ['storeDirectory', STORE_DIRECTORY],
  ['storeDocuments', STORE_DOCUMENT_REPOSITORY],
  ['cultures', OFFER_CULTURE_SOURCE],
  ['diets', OFFER_DIET_SOURCE],
  ['foodFilters', FOOD_FILTER_SOURCE],
  ['zeroResults', ZERO_RESULT_LOG],
  ['cards', PRODUCT_DETAIL_SOURCES],
  ['sales', SALE_PRICES],
  ['wasPrice', WAS_PRICE_CHECK],
];

/** Every search use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SearchDependencies,
      ),
  };
}

const REINDEX_PORTS: readonly [keyof ReindexDependencies, InjectionToken][] = [
  ...PORTS,
  ['progress', REINDEX_PROGRESS],
  ['stamp', INDEX_STAMP],
];

/** The attribute reindex has its own dependency object: the sync ports, progress and the stamp. */
function reindexProvider(): FactoryProvider<ReindexOfferAttributes> {
  return {
    provide: ReindexOfferAttributes,
    inject: [USE_CASE_GATE, ...REINDEX_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new ReindexOfferAttributes(
        gate,
        Object.fromEntries(
          REINDEX_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as ReindexDependencies,
      ),
  };
}

/** The reindex request (multi-culture package 3a): one write to the progress row. */
const requestReindexProvider: FactoryProvider<RequestOfferReindex> = {
  provide: RequestOfferReindex,
  inject: [USE_CASE_GATE, UNIT_OF_WORK, REINDEX_PROGRESS, CLOCK],
  useFactory: (
    gate: UseCaseGate,
    unitOfWork: RequestOfferReindexDependencies['unitOfWork'],
    progress: RequestOfferReindexDependencies['progress'],
    clock: RequestOfferReindexDependencies['clock'],
  ) => new RequestOfferReindex(gate, { unitOfWork, progress, clock }),
};

const SHELF_PORTS: readonly [keyof ShelfDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['reader', OFFER_SEARCH_READER],
  ['shelves', SHELF_DOCUMENTS_READER],
  ['sources', SHELF_SOURCES],
  ['visibility', PUBLIC_VISIBILITY],
  ['policy', SEARCH_POLICY],
  ['variants', PUBLISHED_VARIANTS],
  ['sellUnits', OFFER_VARIANT_READER],
  ['images', PRODUCT_IMAGES],
  ['categories', CATEGORY_SUBTREE_SOURCE],
  ['cards', PRODUCT_DETAIL_SOURCES],
  ['sales', SALE_PRICES],
  ['wasPrice', WAS_PRICE_CHECK],
];

/** The Offers page adds its candidates, pricing's specials, the stores and the category tree. */
const OFFERS_PORTS: readonly [keyof OffersDependencies, InjectionToken][] = [
  ...SHELF_PORTS,
  ['clock', CLOCK],
  ['candidates', OFFER_CANDIDATES_READER],
  ['prices', SPECIAL_PRICES],
  ['directorySources', STORE_DIRECTORY_SOURCES],
  ['storeDocuments', STORE_DOCUMENT_REPOSITORY],
  ['categoryTree', CATEGORY_TREE_SOURCE],
  ['brands', BRAND_PRODUCTS],
];

const offersDependencies = (values: readonly unknown[]): OffersDependencies =>
  Object.fromEntries(
    OFFERS_PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as OffersDependencies;

/** The showcase reads add storefront's definitions, the ranks, brands, own reads and the cache. */
const SHOWCASE_PORTS: readonly [keyof ShowcaseDependencies, InjectionToken][] = [
  ...SHELF_PORTS,
  ['definitions', SHOWCASE_DEFINITIONS],
  ['ranks', SALES_RANKS],
  ['brands', BRAND_PRODUCTS],
  ['documents', SHOWCASE_DOCUMENTS_READER],
  ['tiles', SHOWCASE_TILES],
  ['cache', SHOWCASE_CACHE],
  ['clock', CLOCK],
];

/** The page preview (page editor PR 1.1) adds storefront's preview links to the showcase reads. */
const PAGE_PREVIEW_PORTS: readonly [keyof PagePreviewDependencies, InjectionToken][] = [
  ...SHOWCASE_PORTS,
  ['previews', PAGE_PREVIEWS],
];

/** The personal showcases (phase 5) add the shopper's signals to the showcase reads. */
const PERSONAL_SHOWCASE_PORTS: readonly [keyof PersonalShowcaseDependencies, InjectionToken][] = [
  ...SHOWCASE_PORTS,
  ['signals', PERSONAL_SIGNALS],
];

/** The shelf use cases share their own dependency object. */
function shelfProvider<U, D extends ShelfDependencies = ShelfDependencies>(
  type: new (gate: UseCaseGate, deps: D) => U,
  ports: readonly [keyof D, InjectionToken][] = SHELF_PORTS as readonly [keyof D, InjectionToken][],
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...ports.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(ports.map(([name], index) => [name, values[index]])) as unknown as D,
      ),
  };
}

const RECOMMENDATION_PORTS: readonly [keyof RecommendationDependencies, InjectionToken][] = [
  ...SHELF_PORTS,
  ['signals', PERSONAL_SIGNALS],
];

/** The four personal shelf use cases (customer and guest) share their own dependency object. */
function recommendationProvider<U>(
  type: new (gate: UseCaseGate, deps: RecommendationDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...RECOMMENDATION_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          RECOMMENDATION_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as RecommendationDependencies,
      ),
  };
}

const SUGGEST_PORTS: readonly [keyof SuggestDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['index', OFFER_SEARCH_INDEX],
  ['policy', SEARCH_POLICY],
  ['visibility', PUBLIC_VISIBILITY],
  ['images', PRODUCT_IMAGES],
  ['categoryTree', CATEGORY_TREE_SOURCE],
  ['storeDirectory', STORE_DIRECTORY],
  ['storeDocuments', STORE_DOCUMENT_REPOSITORY],
  ['cache', SUGGEST_CACHE],
];

/** The suggest read has its own dependency object. */
function suggestProvider(): FactoryProvider<SuggestSearch> {
  return {
    provide: SuggestSearch,
    inject: [USE_CASE_GATE, ...SUGGEST_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new SuggestSearch(
        gate,
        Object.fromEntries(
          SUGGEST_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SuggestDependencies,
      ),
  };
}

const RATING_SYNC_PORTS: readonly [keyof RatingSyncDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['ratings', PRODUCT_RATING_REPOSITORY],
  ['source', PRODUCT_RATING_SOURCE],
  ['policy', SEARCH_POLICY],
  ['clock', CLOCK],
];

/** The rating sync has its own dependency object. */
function ratingSyncProvider(): FactoryProvider<SyncProductRatings> {
  return {
    provide: SyncProductRatings,
    inject: [USE_CASE_GATE, ...RATING_SYNC_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new SyncProductRatings(
        gate,
        Object.fromEntries(
          RATING_SYNC_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as RatingSyncDependencies,
      ),
  };
}

const PRODUCT_SPECIALS_PORTS: readonly [keyof ProductSpecialsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['shelves', SHELF_DOCUMENTS_READER],
  ['visibility', PUBLIC_VISIBILITY],
  ['variants', PUBLISHED_VARIANTS],
  ['prices', SPECIAL_PRICES],
  ['wasPrice', WAS_PRICE_CHECK],
  ['policy', SEARCH_POLICY],
];
const PRODUCT_SPECIALS_REGISTRATION = Symbol('SEARCH_PRODUCT_SPECIALS_REGISTRATION');

const DETAIL_PORTS: readonly [keyof ProductDetailDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['shelves', SHELF_DOCUMENTS_READER],
  ['sources', PRODUCT_DETAIL_SOURCES],
  ['visibility', PUBLIC_VISIBILITY],
  ['policy', SEARCH_POLICY],
  ['variants', PUBLISHED_VARIANTS],
  ['images', PRODUCT_IMAGES],
  ['sales', SALE_PRICES],
  ['wasPrice', WAS_PRICE_CHECK],
];

/** The product page read has its own dependency object. */
function productDetailProvider<U>(
  type: new (gate: UseCaseGate, deps: ProductDetailDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DETAIL_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          DETAIL_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as ProductDetailDependencies,
      ),
  };
}

/**
 * Product search (speed mode, Phase 6 package 2; docs/modules/search/search.md): a read model
 * `search.offer_documents` kept fresh from catalog's events and rebuilt by a job, and the public
 * `GET /search/products` over PostgreSQL full-text search (ADR-0004). Storefront reads: the
 * best-sellers and specials shelves (`GET /search/bestsellers`, `GET /search/specials`) over the
 * same read model, ordered by ordering's ranking and pricing's specials. The same three reads are
 * the buyer assistant's READ tools (`SEARCH_ASSISTANT_FACADE`). The product page's data
 * (`GET /search/product-detail/:productId`) is composed from catalog, pricing, inventory and
 * sellers. The personal shelves (personalization package 1d-1) are the signed-in customer's or
 * guest's "for you" (`GET /search/for-you`) and "recently viewed"
 * (`GET /engagement/recommendations/recently-viewed`), read from `engagement`'s facade. The
 * storefront search notes text searches that found nothing (`search.zero_result_queries`, texts
 * only) for reporting's nightly snapshot (`SEARCH_REPORTING_FACADE`, dashboards v2, phase 2).
 */
@Module({
  imports: [
    CatalogModule,
    SettingsModule,
    SellersModule,
    OrderingModule,
    PricingModule,
    PromotionsModule,
    InventoryModule,
    EngagementModule,
    CertificationModule,
    ReviewsModule,
    ShippingModule,
    StorefrontModule,
  ],
  controllers: [
    SearchController,
    StoreDirectoryController,
    MyStoreDirectoryController,
    ShelfController,
    ShowcaseController,
    PersonalShowcaseController,
    AdminShowcasePreviewController,
    PagePreviewController,
    BoughtTogetherController,
    ProductDetailController,
    ForYouController,
    RecentlyViewedController,
  ],
  providers: [
    PersistenceModule.rawReadFor('search'),
    ...searchProviders,
    ...[SearchProducts, SearchStores, SyncOfferDocuments, RebuildOfferIndex].map((type) =>
      useCaseProvider(type as UseCaseClass<unknown>),
    ),
    shelfProvider(ListBestsellers),
    shelfProvider(ListSpecials),
    shelfProvider(ListShowcases, SHOWCASE_PORTS),
    shelfProvider(PreviewShowcase, SHOWCASE_PORTS),
    shelfProvider(ViewPagePreview, PAGE_PREVIEW_PORTS),
    shelfProvider(CheckShowcaseHealth, SHOWCASE_PORTS),
    shelfProvider(ListPersonalShowcase, PERSONAL_SHOWCASE_PORTS),
    shelfProvider(ListPersonalShowcaseGuest, PERSONAL_SHOWCASE_PORTS),
    shelfProvider(ListBoughtTogether),
    recommendationProvider(ListForYou),
    recommendationProvider(ListForYouGuest),
    recommendationProvider(ListRecentlyViewed),
    recommendationProvider(ListRecentlyViewedGuest),
    productDetailProvider(ViewProductDetail),
    // Slider PR 1.5: a slide that follows a product on special. Search answers storefront's
    // site offers port for `product-special` (storefront cannot import search).
    {
      provide: DescribeProductSpecials,
      inject: [USE_CASE_GATE, ...PRODUCT_SPECIALS_PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
        new DescribeProductSpecials(
          gate,
          Object.fromEntries(
            PRODUCT_SPECIALS_PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as ProductSpecialsDependencies,
        ),
    },
    {
      provide: PRODUCT_SPECIALS_REGISTRATION,
      inject: [SITE_OFFERS, DescribeProductSpecials],
      useFactory: (registry: SiteOffersRegistry, describe: DescribeProductSpecials) => {
        registry.register(['product-special'], new StorefrontProductSpecials(describe));
        return true;
      },
    },
    ratingSyncProvider(),
    suggestProvider(),
    reindexProvider(),
    requestReindexProvider,
    // The buyer site's store directory (storefront sellers page filters, phases 1 and 3).
    {
      provide: STORE_DIRECTORY_SOURCES,
      inject: [
        SELLERS_FACADE,
        CATALOG_ACTIVITIES_FACADE,
        CERTIFICATION_FACADE,
        SHIPPING_FACADE,
        REVIEWS_FACADE,
        SEARCH_POLICY,
        ORDERING_RANKING_FACADE,
        PROMOTIONS_FACADE,
        PRICING_SPECIALS_FACADE,
        SETTINGS_FACADE,
        CLOCK,
      ],
      useFactory: (
        sellers: SellersFacade,
        activities: CatalogActivitiesFacade,
        certification: CertificationFacade,
        shipping: ShippingFacade,
        reviews: ReviewsFacade,
        policy: SearchPolicy,
        ranking: OrderingRankingFacade,
        promotions: PromotionsFacade,
        specials: PricingSpecialsFacade,
        settings: SettingsFacade,
        clock: Clock,
      ): StoreDirectorySources =>
        new FacadeStoreDirectorySources(
          sellers,
          activities,
          certification,
          shipping,
          reviews,
          policy,
          ranking,
          promotions,
          specials,
          settings,
          clock,
        ),
    },
    {
      // One reader, so the public and the signed-in read share one composition per Market.
      provide: StoreDirectoryReader,
      inject: [
        UNIT_OF_WORK,
        CLOCK,
        STORE_DOCUMENT_REPOSITORY,
        STORE_DIRECTORY_SOURCES,
        OFFER_SEARCH_INDEX,
        SEARCH_POLICY,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        clock: Clock,
        storeDocuments: StoreDocumentRepository,
        directorySources: StoreDirectorySources,
        index: StoreSearchReader,
        policy: SearchPolicy,
      ) =>
        new StoreDirectoryReader({
          unitOfWork,
          clock,
          storeDocuments,
          directorySources,
          index,
          policy,
        }),
    },
    // The Offers page (marketing plan PR 2.6): one reader, so every request shares its composition.
    {
      provide: OffersReader,
      inject: OFFERS_PORTS.map(([, token]) => token),
      useFactory: (...values: unknown[]) => new OffersReader(offersDependencies(values)),
    },
    {
      provide: ListOffers,
      inject: [USE_CASE_GATE, OffersReader, ...OFFERS_PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, offers: OffersReader, ...values: unknown[]) =>
        new ListOffers(gate, offersDependencies(values), offers),
    },
    {
      provide: ListStoreDirectory,
      inject: [USE_CASE_GATE, StoreDirectoryReader],
      useFactory: (gate: UseCaseGate, directory: StoreDirectoryReader) =>
        new ListStoreDirectory(gate, directory),
    },
    // "Stores I follow" on the sellers page (phase 4): the signed-in customer's own read.
    {
      provide: FOLLOWED_STORES,
      inject: [ENGAGEMENT_FACADE],
      useFactory: (engagement: EngagementFacade): FollowedStores =>
        new FacadeFollowedStores(engagement),
    },
    {
      provide: ListMyStoreDirectory,
      inject: [USE_CASE_GATE, StoreDirectoryReader, FOLLOWED_STORES],
      useFactory: (gate: UseCaseGate, directory: StoreDirectoryReader, follows: FollowedStores) =>
        new ListMyStoreDirectory(gate, directory, follows),
    },
    {
      provide: SEARCH_ASSISTANT_FACADE,
      inject: [SearchProducts, ListBestsellers, ListSpecials, ViewProductDetail, SearchStores],
      useFactory: (
        search: SearchProducts,
        bestsellers: ListBestsellers,
        specials: ListSpecials,
        detail: ViewProductDetail,
        stores: SearchStores,
      ) => new SearchAssistantFacadeImplementation(search, bestsellers, specials, detail, stores),
    },
    {
      provide: CountLiveListings,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, LIVE_LISTING_COUNTER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, counts: LiveListingCounter) =>
        new CountLiveListings(gate, { unitOfWork, counts }),
    },
    // Zero-result searches (dashboards v2, phase 2): the snapshot's read and the 35-day purge.
    ...[ZeroResultTextsOf, PurgeZeroResultQueries].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ZERO_RESULT_LOG, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        zeroResults: ZeroResultLog,
        clock: Clock,
      ) => new type(gate, { unitOfWork, zeroResults, clock } satisfies ZeroResultDependencies),
    })),
    {
      provide: SEARCH_REPORTING_FACADE,
      inject: [ZeroResultTextsOf],
      useFactory: (texts: ZeroResultTextsOf) => new SearchReportingFacadeImplementation(texts),
    },
    {
      provide: SEARCH_SUPPLY_FACADE,
      inject: [CountLiveListings],
      useFactory: (liveListings: CountLiveListings) =>
        new SearchSupplyFacadeImplementation(liveListings),
    },
    registerSubscriptionsFrom(
      'search',
      [SyncOfferDocuments, RequestOfferReindex],
      (sync: SyncOfferDocuments, reindex: RequestOfferReindex) => [
        ...catalogIndexSubscriptions(sync),
        ...sellerAccessIndexSubscriptions(sync),
        ...namesIndexSubscriptions(sync, reindex),
        ...cultureIndexSubscriptions(sync, reindex),
      ],
    ),
    registerJobsFrom(
      'search',
      [
        RebuildOfferIndex,
        SyncProductRatings,
        ReindexOfferAttributes,
        PurgeZeroResultQueries,
        CheckShowcaseHealth,
      ],
      (
        rebuild: RebuildOfferIndex,
        ratings: SyncProductRatings,
        reindex: ReindexOfferAttributes,
        purgeZeroResults: PurgeZeroResultQueries,
        showcaseHealth: CheckShowcaseHealth,
      ) => [
        rebuildIndexJob(rebuild),
        syncRatingsJob(ratings),
        reindexAttributesJob(reindex),
        purgeZeroResultQueriesJob(purgeZeroResults),
        checkShowcaseHealthJob(showcaseHealth),
      ],
    ),
  ],
  exports: [SEARCH_ASSISTANT_FACADE, SEARCH_SUPPLY_FACADE, SEARCH_REPORTING_FACADE],
})
export class SearchModule {}
