// Public contracts of the promotions module (ADR-0008): the facade interface, the permission
// keys, the step-up action and the audit actions. Other modules may import only what this file
// exports, through ../index.ts.
export { PROMOTIONS_AUDIT_ACTIONS } from '../domain/audit';
export type {
  Allocation,
  AppliedPromotion,
  CalculationOutput,
  CalculationTotals,
  CodeOutcome,
  FreeDeliveryReason,
  Layer,
  LineResult,
  ShippingResult,
} from '../domain/calculation/types';
export { CreditChanged } from '../domain/events';
export { PROMOTIONS_STATUSES, type PromotionsStatus } from '../domain/market-status';
export { summaryOf as discountSummaryOf } from '../domain/redemption';
export {
  FUNDINGS,
  PROMOTION_STATUSES,
  type Funding,
  type PromotionStatus,
} from '../domain/promotion';
export {
  PROMOTIONS_OWN_PROMOTION_MANAGE,
  PROMOTIONS_PERMISSIONS,
  PROMOTIONS_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_VIEW,
  PROMOTIONS_SETTINGS_MANAGE,
  PROMOTIONS_SETTINGS_VIEW,
} from './permissions';
export {
  CODE_TRIES_PER_ACCOUNT,
  CODE_TRIES_PER_ORIGIN,
  openCodeTry,
  type CodeTry,
  type CodeTryCounters,
} from './code-tries';
export {
  BUYER_DISCOUNT_KINDS,
  CODE_REFUSAL_REASONS,
  MAX_SALE_UNITS,
  PROMOTIONS_FACADE,
  saleUnitKeyOf,
  type AutomaticDiscountLine,
  type BuyerDiscount,
  type BuyerDiscountKind,
  type CartQuote,
  type CodeRefusal,
  type CodeRefusalReason,
  type CouponOffer,
  type PromotionsFacade,
  type FreeDeliveryTerms,
  type OfferAudience,
  type OfferRef,
  type PublicOffer,
  type OfferHold,
  type SiteOfferPage,
  type SiteOfferStanding,
  type SalePrice,
  type SaleUnit,
  type StoreOffer,
  type PromotionsFacadeFailure,
  type DiscountSummary,
  type RedeemFacadeFailure,
  type WasPriceUnit,
  type RedeemRequest,
  type RedeemResult,
  type RedemptionSettlement,
  type RedemptionSweepFailure,
  type QuoteLine,
  type QuoteRequest,
  type QuoteResult,
  type QuoteShipping,
} from './promotions.facade';
export { PROMOTIONS_PLATFORM_FUNDING_STEP_UP, PROMOTIONS_STEP_UP_ACTIONS } from './step-up';
export {
  BUDGET_WARNING_PERCENT,
  DISCOUNT_COST_KINDS,
  MAX_CREDIT_REPORT_IDS,
  MAX_CREDIT_REPORT_PAGE,
  MAX_DISCOUNT_COST_WINDOW_DAYS,
  MAX_DISCOUNTED_ORDERS_PAGE,
  MAX_RANKED_DISCOUNTS,
  MAX_RUNNING_DISCOUNTS,
  PROMOTIONS_REPORTING_FACADE,
  REPORTED_CREDIT_KINDS,
  RUNNING_FIRST_ORDER,
  RUNNING_FREE_DELIVERY,
  type BudgetLevel,
  type CreditReportFailure,
  type CreditReportPage,
  type CreditReportRow,
  type CreditReportState,
  type CreditReportWindow,
  type DiscountCostAmounts,
  type DiscountCostByKind,
  type DiscountCostFailure,
  type DiscountCostKind,
  type DiscountCostRequest,
  type DiscountCostTotals,
  type DiscountedOrdersPage,
  type DiscountUseSeller,
  type OrderDiscountUse,
  type PromotionsReportingFacade,
  type ReportedCreditKind,
  type RunningBudget,
  type RunningDiscount,
  type RunningDiscounts,
} from './promotions-reporting.facade';
export {
  PROMOTIONS_PRIVACY_FACADE,
  type PromotionsPrivacyFacade,
} from './promotions-privacy.facade';
export {
  MAX_CAMPAIGN_OFFERS,
  PROMOTIONS_CAMPAIGN_FACADE,
  type CampaignOffer,
  type CampaignOffersFailure,
  type PromotionsCampaignFacade,
} from './promotions-campaign.facade';
export {
  PROMOTIONS_REFERRAL_FACADE,
  REFERRAL_PAGE_LIMIT,
  type PromotionsReferralFacade,
  type ReferralReadFailure,
  type ReferredCustomer,
} from './promotions-referral.facade';
