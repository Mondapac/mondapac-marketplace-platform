import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { OfferNamesSystemQuery } from '../application/use-cases/offer-names-system.use-case';
import type { OfferTaxCategoriesQuery } from '../application/use-cases/offer-tax-categories.use-case';
import type { OfferShippingSafetyQuery } from '../application/use-cases/offer-shipping-safety.use-case';
import type { OfferPrimaryCategoriesQuery } from '../application/use-cases/offer-primary-categories.use-case';
import type { SellUnitLabelsQuery } from '../application/use-cases/sell-unit-labels.use-case';
import type { OfferSellUnitsSystemQuery } from '../application/use-cases/offer-sell-units-system.use-case';
import type { OnSaleSpansSystemQuery } from '../application/use-cases/on-sale-spans-system.use-case';
import type { OnSaleSpansQuery } from '../application/use-cases/on-sale-spans.use-case';
import type { OfferSellUnitsQuery } from '../application/use-cases/offer-sell-units.use-case';
import type { OfferListingsQuery } from '../application/use-cases/offer-listings.use-case';
import type { OfferListingsSystemQuery } from '../application/use-cases/offer-listings-system.use-case';
import type { OfferBadgesQuery } from '../application/use-cases/offer-badges.use-case';
import type { DietFactsQuery } from '../application/use-cases/diet-facts.use-case';
import type { DietFactsSystemQuery } from '../application/use-cases/diet-facts-system.use-case';
import type { PublishedProductQuery } from '../application/use-cases/published-product.use-case';
import type { BrandProductIdsQuery } from '../application/use-cases/brand-product-ids.use-case';
import type { ShowcaseBrandsQuery } from '../application/use-cases/showcase-brands.use-case';
import type { ShowcaseBrandsSystemQuery } from '../application/use-cases/showcase-brands-system.use-case';
import type { PickedProductsQuery } from '../application/use-cases/picked-products.use-case';
import type { PickedProductsSystemQuery } from '../application/use-cases/picked-products-system.use-case';
import type { PublishedProductImagesQuery } from '../application/use-cases/published-product-images.use-case';
import type { PendingProductRevisionsQuery } from '../application/use-cases/pending-product-revisions.use-case';
import type { PublishedProductCardsQuery } from '../application/use-cases/published-product-cards.use-case';
import type { ProductGroupsQuery } from '../application/use-cases/product-groups.use-case';
import type { ProductGroupsSystemQuery } from '../application/use-cases/product-groups-system.use-case';
import type { ProductsForLinkingQuery } from '../application/use-cases/products-for-linking.use-case';
import type { OfferPostReviewRefer } from '../application/use-cases/offer-post-review-refer.use-case';
import type { SellerProductOwnersQuery } from '../application/use-cases/seller-product-owners.use-case';
import type { SellersFirstOnSaleQuery } from '../application/use-cases/sellers-first-on-sale.use-case';
import type { SellersWithProductsQuery } from '../application/use-cases/sellers-with-products.use-case';
import type {
  BrandProductIds,
  CatalogBatchTooLarge,
  CatalogFacade,
  CatalogUnavailable,
  OfferDietFactsMap,
  CatalogValidationFailed,
  OfferBadgesMap,
  OfferListingsMap,
  OfferPostReviewReferral,
  OfferSellUnitsMap,
  ProductGroups,
  ProductLinkFacts,
  PublishedProductCard,
  PublishedImageRef,
  PublishedProduct,
  SellUnitKey,
  SellUnitLabelsMap,
  ShowcaseBrandsAnswer,
  ShowcaseBrandsInput,
  OfferShippingSafety,
} from '../contracts/catalog.facade';

/** The use cases behind the facade, one per method (two for a pair). */
export interface CatalogFacadeUseCases {
  readonly offerSellUnits: OfferSellUnitsQuery;
  readonly offerSellUnitsSystem: OfferSellUnitsSystemQuery;
  readonly onSaleSpans: OnSaleSpansQuery;
  readonly onSaleSpansSystem: OnSaleSpansSystemQuery;
  readonly offerNamesSystem: OfferNamesSystemQuery;
  readonly offerTaxCategories: OfferTaxCategoriesQuery;
  readonly offerShippingSafety: OfferShippingSafetyQuery;
  readonly offerPrimaryCategories: OfferPrimaryCategoriesQuery;
  readonly sellUnitLabels: SellUnitLabelsQuery;
  readonly offerListings: OfferListingsQuery;
  readonly offerListingsSystem: OfferListingsSystemQuery;
  readonly offerBadges: OfferBadgesQuery;
  readonly dietFacts: DietFactsQuery;
  readonly dietFactsSystem: DietFactsSystemQuery;
  readonly publishedProduct: PublishedProductQuery;
  readonly brandProductIds: BrandProductIdsQuery;
  readonly showcaseBrands: ShowcaseBrandsQuery;
  readonly showcaseBrandsSystem: ShowcaseBrandsSystemQuery;
  readonly pickedProducts: PickedProductsQuery;
  readonly pickedProductsSystem: PickedProductsSystemQuery;
  readonly publishedProductImages: PublishedProductImagesQuery;
  readonly pendingProductRevisions: PendingProductRevisionsQuery;
  readonly sellerProductOwners: SellerProductOwnersQuery;
  readonly sellersWithProducts: SellersWithProductsQuery;
  readonly sellersFirstOnSale: SellersFirstOnSaleQuery;
  readonly productsForLinking: ProductsForLinkingQuery;
  readonly productGroups: ProductGroupsQuery;
  readonly productGroupsSystem: ProductGroupsSystemQuery;
  readonly publishedProductCards: PublishedProductCardsQuery;
  readonly offerPostReviewRefer: OfferPostReviewRefer;
}

/**
 * The implementation of {@link CatalogFacade} (catalog design 9.1): each method passes the
 * caller's `CallContext` unchanged to one use case through `execute`, so the gate runs.
 */
export class CatalogFacadeImplementation implements CatalogFacade {
  constructor(private readonly useCases: CatalogFacadeUseCases) {}

  offerSellUnits(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<OfferSellUnitsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  > {
    // The one decision of the facade: which of the pair. The gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.offerSellUnitsSystem
        : this.useCases.offerSellUnits;
    return useCase.execute(context, { offerIds });
  }

  onSaleSpans(
    context: CallContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): ReturnType<CatalogFacade['onSaleSpans']> {
    const useCase =
      context.actor.kind === 'system' ? this.useCases.onSaleSpansSystem : this.useCases.onSaleSpans;
    return useCase.execute(context, { keys, from });
  }

  offerNames(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
    locale: string,
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, string>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.offerNamesSystem.execute(context, { offerIds, locale });
  }

  offerTaxCategories(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, string>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.offerTaxCategories.execute(context, { offerIds });
  }

  offerShippingSafety(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, OfferShippingSafety>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.offerShippingSafety.execute(context, { offerIds });
  }

  offerPrimaryCategories(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, Id<'Category'>>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.offerPrimaryCategories.execute(context, { offerIds });
  }

  sellUnitLabels(
    context: CallContext,
    keys: readonly SellUnitKey[],
    locale: string,
  ): Promise<
    Result<SellUnitLabelsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  > {
    return this.useCases.sellUnitLabels.execute(context, { keys, locale });
  }

  offerListings(
    context: CallContext,
    keys: readonly SellUnitKey[],
    locale: string,
  ): Promise<
    Result<OfferListingsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  > {
    // Which of the pair; the gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.offerListingsSystem
        : this.useCases.offerListings;
    return useCase.execute(context, { keys, locale });
  }

  offerBadges(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<Result<OfferBadgesMap, AccessDenied | CatalogValidationFailed>> {
    return this.useCases.offerBadges.execute(context, { offerIds });
  }

  dietFacts(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      OfferDietFactsMap,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge | CatalogUnavailable
    >
  > {
    // Which of the pair; the gate still checks the rule.
    const useCase =
      context.actor.kind === 'system' ? this.useCases.dietFactsSystem : this.useCases.dietFacts;
    return useCase.execute(context, { offerIds });
  }

  publishedProduct(
    context: CallContext,
    productId: Id<'Product'>,
    locale: string,
    attributeLocale?: string,
  ): Promise<Result<PublishedProduct | null, AccessDenied | CatalogValidationFailed>> {
    return this.useCases.publishedProduct.execute(context, {
      productId,
      locale,
      attributeLocale,
    });
  }

  brandProductIds(
    context: CallContext,
    slug: string,
  ): Promise<Result<BrandProductIds, AccessDenied | CatalogValidationFailed>> {
    return this.useCases.brandProductIds.execute(context, { slug });
  }

  brandProductIdsById(
    context: CallContext,
    brandId: string,
  ): Promise<Result<BrandProductIds, AccessDenied | CatalogValidationFailed>> {
    return this.useCases.brandProductIds.execute(context, { brandId });
  }

  showcaseBrands(
    context: CallContext,
    input: ShowcaseBrandsInput,
  ): Promise<Result<ShowcaseBrandsAnswer, AccessDenied | CatalogValidationFailed>> {
    // The one decision of the facade: which of the pair. The gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.showcaseBrandsSystem
        : this.useCases.showcaseBrands;
    return useCase.execute(context, input);
  }

  pickedProducts(
    context: CallContext,
    productId: string,
  ): Promise<Result<readonly Id<'Product'>[], AccessDenied | CatalogUnavailable>> {
    // The one decision of the facade: which of the pair. The gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.pickedProductsSystem
        : this.useCases.pickedProducts;
    return useCase.execute(context, { productId });
  }

  publishedProductImages(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, readonly PublishedImageRef[]>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.publishedProductImages.execute(context, { productIds });
  }

  pendingProductRevisions(
    context: CallContext,
    revisions: readonly {
      readonly productId: Id<'Product'>;
      readonly revisionId: Id<'ProductRevision'>;
    }[],
  ): Promise<
    Result<
      ReadonlySet<Id<'ProductRevision'>>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.pendingProductRevisions.execute(context, { revisions });
  }

  sellerProductOwners(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, Id<'Seller'>>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.sellerProductOwners.execute(context, { productIds });
  }

  sellersWithProducts(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlySet<Id<'Seller'>>, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  > {
    return this.useCases.sellersWithProducts.execute(context, { sellerIds });
  }

  sellersFirstOnSale(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.useCases.sellersFirstOnSale.execute(context, { sellerIds });
  }

  productsForLinking(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
    sellerId: Id<'Seller'> | null,
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, ProductLinkFacts>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.productsForLinking.execute(context, { productIds, sellerId });
  }

  productGroups(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, ProductGroups>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge | CatalogUnavailable
    >
  > {
    // Which of the pair; the gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.productGroupsSystem
        : this.useCases.productGroups;
    return useCase.execute(context, { productIds });
  }

  publishedProductCards(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
    locale?: string,
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, PublishedProductCard>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  > {
    return this.useCases.publishedProductCards.execute(context, { productIds, locale });
  }

  referOfferForPostReview(context: CallContext, referral: OfferPostReviewReferral) {
    return this.useCases.offerPostReviewRefer.execute(context, {
      offerId: referral.offerId,
      sellerId: referral.sellerId,
      reason: referral.reason,
      sourceRef: referral.sourceRef,
    });
  }
}
