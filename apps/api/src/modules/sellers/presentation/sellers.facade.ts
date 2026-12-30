import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ActiveSinceSystem } from '../application/use-cases/active-since-system.use-case';
import type { ActiveSince } from '../application/use-cases/active-since.use-case';
import type { SellerBusinessActivities } from '../application/use-cases/seller-business-activities.use-case';
import type { SellerActivityMove } from '../application/use-cases/seller-activity-move.use-case';
import type { SellerActivityUsage } from '../application/use-cases/seller-activity-usage.use-case';
import type { SellerBusinessActivitiesSystem } from '../application/use-cases/seller-business-activities-system.use-case';
import type { SellerBusinessActivitiesReview } from '../application/use-cases/seller-business-activities-review.use-case';
import type { BlogAccessSystem } from '../application/use-cases/blog-access-system.use-case';
import type { BlogAccess } from '../application/use-cases/blog-access.use-case';
import type { AiAccessSystem } from '../application/use-cases/ai-access-system.use-case';
import type { AiAccess } from '../application/use-cases/ai-access.use-case';
import type { OfferReviewFlagsSystem } from '../application/use-cases/offer-review-flags-system.use-case';
import type { OfferReviewStoppedSellers } from '../application/use-cases/offer-review-stopped-sellers.use-case';
import type { OfferReviewFlags } from '../application/use-cases/offer-review-flags.use-case';
import type { MayProposeCategoriesSystem } from '../application/use-cases/may-propose-categories-system.use-case';
import type { MayProposeCategories } from '../application/use-cases/may-propose-categories.use-case';
import type { AllowedProductTypesSystem } from '../application/use-cases/allowed-product-types-system.use-case';
import type { AllowedProductTypes } from '../application/use-cases/allowed-product-types.use-case';
import type { CarrierPickupRead } from '../application/use-cases/carrier-pickup.use-case';
import type { PayoutAccountReviewOpen } from '../application/use-cases/payout-account-review-open.use-case';
import type { InvoiceIdentityRead } from '../application/use-cases/invoice-identity.use-case';
import type { BuyerPickupAddressRead } from '../application/use-cases/buyer-pickup-address.use-case';
import type { RebookCarrierPickupRead } from '../application/use-cases/rebook-carrier-pickup.use-case';
import type { OperatingZones } from '../application/use-cases/operating-zones.use-case';
import type { PickupPostcodes } from '../application/use-cases/pickup-postcodes.use-case';
import type { PickupPostcodesSystem } from '../application/use-cases/pickup-postcodes-system.use-case';
import type { OperatingZonesSystem } from '../application/use-cases/operating-zones-system.use-case';
import type { StoreBreaks } from '../application/use-cases/store-breaks.use-case';
import type { SellingSpansSystem } from '../application/use-cases/selling-spans-system.use-case';
import type { SellingSpans } from '../application/use-cases/selling-spans.use-case';
import type { StoreSchedulesSystem } from '../application/use-cases/store-schedules-system.use-case';
import type { StoreSchedules } from '../application/use-cases/store-schedules.use-case';
import type { PublishedStoreSellerId } from '../application/use-cases/published-store-seller-id.use-case';
import type { PublishedStoreCards } from '../application/use-cases/published-store-cards.use-case';
import type { PublishedStoreDirectory } from '../application/use-cases/published-store-directory.use-case';
import type { PublishedStoreSlugs } from '../application/use-cases/published-store-slugs.use-case';
import type { PublishedStoreSlugsSystem } from '../application/use-cases/published-store-slugs-system.use-case';
import type { ReviewerBusinessDetailsRead } from '../application/use-cases/reviewer-business-details.use-case';
import type { SellingEligibilitySystem } from '../application/use-cases/selling-eligibility-system.use-case';
import type { CultureApprovedMembers } from '../application/use-cases/culture-approved-members.use-case';
import type { ApplySignupCultures } from '../application/use-cases/apply-signup-cultures.use-case';
import type { SellerApprovedCultures } from '../application/use-cases/seller-approved-cultures.use-case';
import type { SellerApprovedCulturesSystem } from '../application/use-cases/seller-approved-cultures-system.use-case';
import type { SellingEligibility } from '../application/use-cases/selling-eligibility.use-case';
import type { SellerSummariesSystem } from '../application/use-cases/seller-summaries-system.use-case';
import type { OpenedSellerMapPostcode, SellerMapSellersAnswer } from '../domain/seller-map';
import type { OpenSellerMapPostcode } from '../application/use-cases/open-seller-map-postcode.use-case';
import type { MapSellerExport } from '../application/use-cases/map-seller-export.use-case';
import type {
  MapSellerList,
  MapSellerListInput,
  SellerSuperListFailure,
  SellerSuperListPage,
} from '../application/use-cases/map-seller-list.use-case';
import type { ExportFile } from '../../../platform/list-export';
import type { SellerMapSellers } from '../application/use-cases/seller-map-sellers.use-case';
import type { AdminSellerNames } from '../application/use-cases/admin-seller-names.use-case';
import type { ListApprovedStoreNames } from '../application/use-cases/list-approved-store-names.use-case';
import type { SearchStoreNames } from '../application/use-cases/search-store-names.use-case';
import type { PhoneNotificationsOnSystem } from '../application/use-cases/phone-notifications-on-system.use-case';
import type { PhoneNotificationsOn } from '../application/use-cases/phone-notifications-on.use-case';
import type { HandledAllergens } from '../application/use-cases/handled-allergens.use-case';
import type { HandledAllergensSystem } from '../application/use-cases/handled-allergens-system.use-case';
import type { SellerSummaries } from '../application/use-cases/seller-summaries.use-case';
import type {
  AllowedProductTypesOf,
  BuyerPickupAddress,
  CarrierPickup,
  InvoiceIdentity,
  OfferReviewFlagsOf,
  ReviewerBusinessDetails,
  SellerBusinessActivitiesMap,
  SellerActivityUsageMap,
  SellerActivityMoveOf,
  SellerDetailsNotFound,
  SellerFileNotFound,
  SellersFacade,
  SignupCulturesAttached,
  SellingEligibilityMap,
  StoreBreaksMap,
  SellingSpansMap,
  StoreSchedulesMap,
  SellersUnavailable,
  SellersValidationFailed,
} from '../contracts/sellers.facade';
import type { AdminSellerName, SellerSummary } from '../domain/seller-summary';
import type {
  PublishedStore,
  PublishedStoreCard,
  PublishedStoreDirectoryEntry,
} from '../domain/published-store';
import type { DraftingEligibility } from '../domain/drafting';
import type { DraftingEligibilityOwn } from '../application/use-cases/drafting-eligibility.use-case';
import type { RequestedBusinessActivitiesOwn } from '../application/use-cases/requested-business-activities-own.use-case';
import type { PublishedStoreRead } from '../application/use-cases/published-store-read.use-case';

/** The use cases behind the facade, a pair per method. */
export interface SellersFacadeUseCases {
  readonly sellerSummaries: SellerSummaries;
  readonly sellerSummariesSystem: SellerSummariesSystem;
  readonly searchStoreNames: SearchStoreNames;
  readonly approvedStoreNames: ListApprovedStoreNames;
  readonly adminSellerNames: AdminSellerNames;
  readonly sellerMapSellers: SellerMapSellers;
  readonly openSellerMapPostcode: OpenSellerMapPostcode;
  readonly mapSellerList: MapSellerList;
  readonly mapSellerExport: MapSellerExport;
  readonly sellingEligibility: SellingEligibility;
  readonly sellingEligibilitySystem: SellingEligibilitySystem;
  readonly draftingEligibility: DraftingEligibilityOwn;
  readonly requestedBusinessActivities: RequestedBusinessActivitiesOwn;
  readonly allowedProductTypes: AllowedProductTypes;
  readonly allowedProductTypesSystem: AllowedProductTypesSystem;
  readonly sellerBusinessActivities: SellerBusinessActivities;
  readonly sellerBusinessActivitiesSystem: SellerBusinessActivitiesSystem;
  readonly sellerBusinessActivitiesReview: SellerBusinessActivitiesReview;
  readonly sellerActivityUsage: SellerActivityUsage;
  readonly sellerActivityMove: SellerActivityMove;
  readonly blogAccess: BlogAccess;
  readonly blogAccessSystem: BlogAccessSystem;
  readonly mayProposeCategories: MayProposeCategories;
  readonly mayProposeCategoriesSystem: MayProposeCategoriesSystem;
  readonly aiAccess: AiAccess;
  readonly aiAccessSystem: AiAccessSystem;
  readonly offerReviewFlags: OfferReviewFlags;
  readonly offerReviewFlagsSystem: OfferReviewFlagsSystem;
  readonly offerReviewStoppedSellers: OfferReviewStoppedSellers;
  readonly activeSince: ActiveSince;
  readonly activeSinceSystem: ActiveSinceSystem;
  readonly handledAllergens: HandledAllergens;
  readonly handledAllergensSystem: HandledAllergensSystem;
  readonly phoneNotificationsOn: PhoneNotificationsOn;
  readonly phoneNotificationsOnSystem: PhoneNotificationsOnSystem;
  readonly reviewerBusinessDetails: ReviewerBusinessDetailsRead;
  readonly publishedStoreSellerId: PublishedStoreSellerId;
  readonly publishedStoreSlugs: PublishedStoreSlugs;
  readonly publishedStoreSlugsSystem: PublishedStoreSlugsSystem;
  readonly publishedStoreCards: PublishedStoreCards;
  readonly publishedStoreDirectory: PublishedStoreDirectory;
  readonly publishedStoreRead: PublishedStoreRead;
  readonly carrierPickup: CarrierPickupRead;
  readonly invoiceIdentity: InvoiceIdentityRead;
  readonly payoutAccountReviewOpen: PayoutAccountReviewOpen;
  readonly rebookCarrierPickup: RebookCarrierPickupRead;
  readonly buyerPickupAddress: BuyerPickupAddressRead;
  readonly pickupPostcodes: PickupPostcodes;
  readonly pickupPostcodesSystem: PickupPostcodesSystem;
  readonly operatingZones: OperatingZones;
  readonly operatingZonesSystem: OperatingZonesSystem;
  readonly sellingSpans: SellingSpans;
  readonly sellingSpansSystem: SellingSpansSystem;
  readonly storeSchedules: StoreSchedules;
  readonly storeSchedulesSystem: StoreSchedulesSystem;
  readonly storeBreaks: StoreBreaks;
  readonly applySignupCultures: ApplySignupCultures;
  readonly cultureApprovedMembers: CultureApprovedMembers;
  readonly sellerApprovedCultures: SellerApprovedCultures;
  readonly sellerApprovedCulturesSystem: SellerApprovedCulturesSystem;
}

/**
 * The implementation of {@link SellersFacade} (sellers design 7.1): each method passes the
 * caller's `CallContext` unchanged to one use case through `execute`, so the gate runs, and
 * returns ids, flags and codes only.
 */
export class SellersFacadeImplementation implements SellersFacade {
  constructor(private readonly useCases: SellersFacadeUseCases) {}

  sellerSummaries(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<readonly SellerSummary[], AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    // The one decision of the facade: which of the pair. The gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellerSummariesSystem
        : this.useCases.sellerSummaries;
    return useCase.execute(context, { sellerIds });
  }

  sellerMapSellers(
    context: CallContext,
    query: { readonly activityId: string | null },
  ): Promise<
    Result<SellerMapSellersAnswer, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    return this.useCases.sellerMapSellers.execute(context, query);
  }

  openSellerMapPostcode(
    context: CallContext,
    query: { readonly postcode: string; readonly activityId: string | null; readonly page: number },
  ): Promise<
    Result<OpenedSellerMapPostcode, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    return this.useCases.openSellerMapPostcode.execute(context, query);
  }

  mapSellerList(
    context: CallContext,
    query: MapSellerListInput,
  ): Promise<Result<SellerSuperListPage, AccessDenied | SellerSuperListFailure>> {
    return this.useCases.mapSellerList.execute(context, query);
  }

  mapSellerExport(
    context: CallContext,
    query: MapSellerListInput,
  ): Promise<Result<ExportFile, AccessDenied | SellerSuperListFailure>> {
    return this.useCases.mapSellerExport.execute(context, query);
  }

  adminSellerNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<readonly AdminSellerName[], AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    return this.useCases.adminSellerNames.execute(context, { sellerIds });
  }

  searchStoreNames(
    context: CallContext,
    term: string,
  ): Promise<
    Result<
      { readonly sellerIds: readonly Id<'Seller'>[]; readonly capped: boolean },
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  > {
    return this.useCases.searchStoreNames.execute(context, { term });
  }

  approvedStoreNames(
    context: CallContext,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, string>, AccessDenied | SellersUnavailable>> {
    // Under the `anonymous` rule the use case no longer sees who asks, so it is decided here.
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return this.useCases.approvedStoreNames.execute(context, {});
  }

  sellingEligibility(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    only?: 'approved',
  ): Promise<
    Result<SellingEligibilityMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellingEligibilitySystem
        : this.useCases.sellingEligibility;
    return useCase.execute(context, { sellerIds, ...(only && { only }) });
  }

  async draftingEligibility(context: CallContext): Promise<DraftingEligibility> {
    const answer = await this.useCases.draftingEligibility.execute(context, {});
    return answer.ok ? answer.value : 'closed';
  }

  requestedBusinessActivities(
    context: CallContext,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], AccessDenied | SellersUnavailable>> {
    return this.useCases.requestedBusinessActivities.execute(context, {});
  }

  allowedProductTypesOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<AllowedProductTypesOf, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.allowedProductTypesSystem
        : this.useCases.allowedProductTypes;
    return useCase.execute(context, { sellerId });
  }

  sellerBusinessActivities(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<SellerBusinessActivitiesMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellerBusinessActivitiesSystem
        : this.useCases.sellerBusinessActivities;
    return useCase.execute(context, { sellerIds });
  }

  sellerBusinessActivitiesForReview(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<SellerBusinessActivitiesMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    return this.useCases.sellerBusinessActivitiesReview.execute(context, { sellerId });
  }

  activityUsage(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<SellerActivityUsageMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    return this.useCases.sellerActivityUsage.execute(context, { activityIds });
  }

  moveSellersOffActivity(
    context: CallContext,
    input: {
      readonly fromActivityId: Id<'BusinessActivity'>;
      readonly replacementActivityId: Id<'BusinessActivity'> | null;
      readonly reason: string;
    },
  ): Promise<
    Result<SellerActivityMoveOf, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    return this.useCases.sellerActivityMove.execute(context, input);
  }

  blogAccessOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    const useCase =
      context.actor.kind === 'system' ? this.useCases.blogAccessSystem : this.useCases.blogAccess;
    return useCase.execute(context, { sellerId });
  }

  mayProposeCategories(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.mayProposeCategoriesSystem
        : this.useCases.mayProposeCategories;
    return useCase.execute(context, { sellerId });
  }

  aiAccessOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    const useCase =
      context.actor.kind === 'system' ? this.useCases.aiAccessSystem : this.useCases.aiAccess;
    return useCase.execute(context, { sellerId });
  }

  offerReviewFlagsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<OfferReviewFlagsOf, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.offerReviewFlagsSystem
        : this.useCases.offerReviewFlags;
    return useCase.execute(context, { sellerId });
  }

  phoneNotificationsOn(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlySet<Id<'Seller'>>, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.phoneNotificationsOnSystem
        : this.useCases.phoneNotificationsOn;
    return useCase.execute(context, { sellerIds });
  }

  offerReviewStoppedSellerCount(
    context: CallContext,
  ): Promise<Result<number, AccessDenied | SellersUnavailable>> {
    return this.useCases.offerReviewStoppedSellers.execute(context, {});
  }

  activeSinceOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<Temporal.Instant | null, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system' ? this.useCases.activeSinceSystem : this.useCases.activeSince;
    return useCase.execute(context, { sellerId });
  }

  handledAllergensOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, readonly string[]>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.handledAllergensSystem
        : this.useCases.handledAllergens;
    return useCase.execute(context, { sellerIds });
  }

  publishedStoreSellerId(
    context: CallContext,
    slug: string,
  ): Promise<Result<Id<'Seller'> | null, AccessDenied | SellersUnavailable>> {
    return this.useCases.publishedStoreSellerId.execute(context, { slug });
  }

  publishedStoreSlugs(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, string>, AccessDenied | SellersUnavailable>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.publishedStoreSlugsSystem
        : this.useCases.publishedStoreSlugs;
    return useCase.execute(context, { sellerIds });
  }

  publishedStoreCards(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, PublishedStoreCard>, AccessDenied | SellersUnavailable>
  > {
    return this.useCases.publishedStoreCards.execute(context, { sellerIds });
  }

  publishedStoreDirectory(
    context: CallContext,
  ): Promise<Result<readonly PublishedStoreDirectoryEntry[], AccessDenied | SellersUnavailable>> {
    return this.useCases.publishedStoreDirectory.execute(context, {});
  }

  publishedStore(
    context: CallContext,
    slug: string,
  ): Promise<
    Result<
      PublishedStore,
      AccessDenied | SellersUnavailable | { readonly code: 'sellers.store-not-found' }
    >
  > {
    return this.useCases.publishedStoreRead.execute(context, { slug });
  }

  reviewerBusinessDetails(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<
      ReviewerBusinessDetails,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  > {
    return this.useCases.reviewerBusinessDetails.execute(context, { sellerId });
  }

  carrierPickup(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      CarrierPickup,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  > {
    return this.useCases.carrierPickup.execute(context, {
      sellerId: request?.sellerId,
      sellerOrderId: request?.sellerOrderId,
    });
  }

  payoutAccountReviewOpen(
    context: CallContext,
    request: { readonly sellerId: string; readonly caseId: string },
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    return this.useCases.payoutAccountReviewOpen.execute(context, request);
  }

  invoiceIdentity(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      InvoiceIdentity,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  > {
    return this.useCases.invoiceIdentity.execute(context, {
      sellerId: request?.sellerId,
      sellerOrderId: request?.sellerOrderId,
    });
  }

  rebookCarrierPickup(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      CarrierPickup,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  > {
    return this.useCases.rebookCarrierPickup.execute(context, {
      sellerId: request?.sellerId,
      sellerOrderId: request?.sellerOrderId,
    });
  }

  buyerPickupAddress(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: string },
  ): Promise<
    Result<
      BuyerPickupAddress,
      AccessDenied | SellersValidationFailed | SellerDetailsNotFound | SellersUnavailable
    >
  > {
    return this.useCases.buyerPickupAddress.execute(context, {
      sellerId: request?.sellerId,
      sellerOrderId: request?.sellerOrderId,
    });
  }

  pickupPostcodes(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, string>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.pickupPostcodesSystem
        : this.useCases.pickupPostcodes;
    return useCase.execute(context, { sellerIds });
  }

  operatingZones(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, string>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.operatingZonesSystem
        : this.useCases.operatingZones;
    return useCase.execute(context, { sellerIds });
  }

  storeSchedulesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<StoreSchedulesMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.storeSchedulesSystem
        : this.useCases.storeSchedules;
    return useCase.execute(context, { sellerIds });
  }

  sellingSpansOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ): Promise<Result<SellingSpansMap, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellingSpansSystem
        : this.useCases.sellingSpans;
    return useCase.execute(context, { sellerIds, from });
  }

  storeBreaksOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<StoreBreaksMap, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    return this.useCases.storeBreaks.execute(context, { sellerIds });
  }

  applySignupCultures(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly cultures?: unknown },
  ): Promise<
    Result<
      SignupCulturesAttached,
      AccessDenied | SellersValidationFailed | SellerFileNotFound | SellersUnavailable
    >
  > {
    return this.useCases.applySignupCultures.execute(context, request);
  }

  cultureHasApprovedMembers(
    context: CallContext,
    cultureId: Id<'Culture'>,
  ): Promise<Result<boolean, AccessDenied | SellersValidationFailed | SellersUnavailable>> {
    return this.useCases.cultureApprovedMembers.execute(context, { cultureId });
  }

  approvedCulturesOfSellers(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, readonly Id<'Culture'>[]>,
      AccessDenied | SellersValidationFailed | SellersUnavailable
    >
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellerApprovedCulturesSystem
        : this.useCases.sellerApprovedCultures;
    return useCase.execute(context, { sellerIds });
  }
}
