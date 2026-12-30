// Public contracts of the sellers module (ADR-0008): event types and the facade interface.
// Other modules may import only what this file exports, through ../index.ts. Event
// definitions are declared in domain/events/ and re-exported here (ADR-0006 decision 6).
export { SELLERS_AUDIT_ACTIONS } from '../domain/audit';
// BusinessFileSubmitted: consumed by notifications' admin review notice (package 3).
export {
  BusinessFileSubmitted,
  SELLERS_EVENTS,
  SellerBlogAccessChanged,
  // Consumed by notifications: the seller's notice of a decided business activity request.
  SellerActivityChangeRequestDecided,
  SellerCategoryProposalsGranted,
  SellerCategoryProposalsRevoked,
  SellerFileCreated,
  // Consumed by search: a membership change re-indexes the seller's Offers (multi-culture 3a).
  SellerCultureStatusChanged,
  // Consumed by search: the shop-level "may contain" changed, re-index the seller's Offers (DA2).
  HandledAllergensChangedEvent,
  // Consumed by search: a seller closed for buying or opened again (tax section PR 0.6).
  SellerBuyingGateChanged,
  // Consumed by commission-payouts: the review of a seller without a payout account holds its payouts.
  SellerPayoutAccountNoticeDue,
  // Consumed by catalog and pricing: the application was purged, its drafts and prices go too (0.6b).
  SellerFilePurged,
} from '../domain/events';
export {
  MAP_STATUSES,
  SELLER_MAP_PAGE_SIZE,
  mapStatusOf,
  type MapStanding,
  type MapStatus,
  type NamedSellerMapSeller,
  type OpenedSellerMapPostcode,
  type SellerMapSeller,
  type SellerMapSellersAnswer,
} from '../domain/seller-map';
export type {
  MapSellerListInput,
  SellerSuperListFailure,
  SellerSuperListPage,
} from '../application/use-cases/map-seller-list.use-case';
export type { AdminSellerName, ApprovedSellerZone, SellerSummary } from '../domain/seller-summary';
export {
  SELLERS_BUSINESS_MATCH_FACADE,
  type BusinessMatch,
  type BusinessMatchFailure,
  type SellersBusinessMatchFacade,
} from './sellers-business-match.facade';
export { SELLER_PURGE_MARK, type SellerPurgeMark } from './seller-purge-mark.contract';
export { readAdminStoreNames } from './admin-store-names';
export type {
  PublishedStore,
  PublishedStoreCard,
  PublishedStoreDirectoryEntry,
} from '../domain/published-store';
export {
  SELLERS_BLOG_ACCESS_EDIT,
  SELLERS_BUSINESS_ACTIVITY_MANAGE,
  SELLERS_BUSINESS_ACTIVITY_VIEW,
  SELLERS_BUSINESS_DETAILS_VIEW,
  SELLERS_SAVED_FILTER_SHARE,
  SELLERS_BUSINESS_IDENTITY_EDIT,
  SELLERS_PERMISSIONS,
  SELLERS_SELLER_FILE_REVIEW,
  SELLERS_SELLER_SETTINGS_EDIT,
  SELLERS_SELLER_VIEW,
  SELLERS_STORE_HOURS_MANAGE,
  SELLERS_STORE_HOURS_VIEW,
  SELLERS_STORE_STATUS_MANAGE,
  SELLERS_TAX_REGISTRATION_VIEW,
} from './permissions';
// The approved-seller-zones contract file (reader interface and token) is deliberately not
// exported: only certification's application layer imports it by path (dependency-cruiser).
export type { ApprovedSellerZonesMap } from './approved-seller-zones.contract';
// ADR-0064: when a store is open. Readers get schedules from the facade and ask these functions;
// no module copies the rules.
export {
  addOpenMinutes,
  isStoreOpenAt,
  nextOpeningAt,
  openSpans,
  storeStateAt,
  weekOfBusinessHours,
  type OpenPeriod,
  type OpenSpan,
  type SpecialDay,
  type StoreBreak,
  type StoreSchedule,
  type StoreState,
  type StoreStatus,
  type WeeklyPeriod,
} from '../domain/store-schedule';
export { deliverySpans, isWeekKeptBetween, nextWorkingDayEnd } from '../domain/store-order-times';
export type { StoreBreakAnswer, StoreScheduleAnswer } from '../domain/store-schedule-answer';
export {
  MAX_BULK_SELLER_IDS,
  MAX_SELLING_SPANS_SELLERS,
  SELLERS_FACADE,
  type AllowedProductTypesOf,
  type BuyerPickupAddress,
  type CarrierPickup,
  type InvoiceIdentity,
  type DraftingEligibility,
  type OfferReviewFlagOf,
  type OfferReviewFlagsOf,
  type ReviewerBusinessDetails,
  type SellerBusinessActivitiesMap,
  type SellerActivityUsageMap,
  type SellerActivityMoveOf,
  type SellerActivityUsageOf,
  type SellerBusinessActivitiesOf,
  type SellerDetailsNotFound,
  type SellersFacade,
  type SellersUnavailable,
  type SellersValidationFailed,
  type SellingEligibilityMap,
  type StoreBreaksMap,
  type SellingSpansMap,
  type StoreSchedulesMap,
} from './sellers.facade';
export {
  SELLERS_WORK_QUEUE_FACADE,
  type SellersWorkQueueFacade,
} from './sellers-work-queue.facade';
// Agents phase 2 B1, part 3b: the Market's business-identifier check for the agent join.
export {
  SELLERS_BUSINESS_IDENTIFIER_CHECK,
  type BusinessIdentifierCheck,
  type BusinessIdentifierRefusal,
  type CheckedBusinessIdentifier,
} from './business-identifier-check';
// Seller sign-up 4.2: when sellers did each part of the setup, for reporting's funnel.
export {
  MAX_SETUP_PROGRESS_IDS,
  SELLER_SETUP_PROGRESS,
  type SellerSetupProgress,
  type SellerSetupProgressReader,
} from './seller-setup-progress.contract';
// Commission settings PR 2: every approved seller, page by page, for a message to all of them.
export {
  APPROVED_SELLERS,
  MAX_APPROVED_SELLERS_PAGE,
  type ApprovedSellersPage,
  type ApprovedSellersReader,
} from './approved-sellers.contract';
