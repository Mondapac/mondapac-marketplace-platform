import {
  Inject,
  Module,
  type FactoryProvider,
  type InjectionToken,
  type OnModuleInit,
} from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_TRAIL_READER } from '../../platform/audit/audit-trail-reader';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { CHANGE_ACTOR_SOURCE } from '../../platform/audit/change-trail';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { CatalogModule } from '../catalog';
import { CertificationModule } from '../certification';
import { CommissionPayoutsModule } from '../commission-payouts';
import { changeActorSourceOf, IDENTITY_FACADE, IdentityModule } from '../identity';
import { InventoryModule } from '../inventory';
import { PricingModule } from '../pricing';
import { SellersModule } from '../sellers';
import { TaxModule } from '../tax';
import { WALLET_FACADE, WalletModule } from '../wallet';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { BATCH_CODE_CRYPTO } from './application/ports/batch-code-crypto';
import { CREDIT_REPOSITORY, REFERRAL_REPOSITORY } from './application/ports/credit.repository';
import {
  CREDIT_REPORT_READER,
  type CreditReportReader,
} from './application/ports/credit-report.reader';
import { CashbackOfOrdersQuery } from './application/use-cases/cashback-of-orders.use-case';
import { ReferralCreditsGivenQuery } from './application/use-cases/referral-credits-given.use-case';
import { ReferralCreditsQuery } from './application/use-cases/referral-credits.use-case';
import { PROMOTIONS_EVENTS } from './domain/events';
import {
  ACCOUNT_SOURCE_REGISTRY,
  CUSTOMER_GROUP_USAGE_REGISTRY,
  CustomersModule,
  type CustomerGroupUsageRegistry,
} from '../customers';
import { LoyaltyModule } from '../loyalty';
import { EngagementModule } from '../engagement';
import { CountGroupSegmentUses } from './application/use-cases/count-group-segment-uses.use-case';
import {
  CUSTOMER_GROUP_MEMBERSHIP,
  EXCLUSIVE_CUSTOMERS,
  CUSTOMER_ORDER_HISTORY,
  STORE_FOLLOWS,
} from './application/ports/customer-facts';
import { DELIVERED_ORDER_FACTS } from './application/ports/order-facts';
import { SELLER_CASHBACK_LEDGER } from './application/ports/seller-cashback-ledger';
import { PAYOUT_ANCHORS } from './application/ports/payout-anchors';
import { APOLOGY_ORDERS } from './application/ports/apology-orders';
import { SETTLED_ADMINS } from './application/ports/settled-admins';
import { APOLOGY_REPOSITORY } from './application/ports/apology.repository';
import { GIFT_COUPON_REPOSITORY } from './application/ports/gift-coupon.repository';
import { COUPON_FIGURES_READER } from './application/ports/coupon-figures.reader';
import { REFERRAL_FIGURES_READER } from './application/ports/referral-figures.reader';
import type { ReferralFiguresDependencies } from './application/referral-figures-flow';
import { ViewReferralFigures } from './application/use-cases/view-referral-figures.use-case';
import { COUPON_LIST_READER } from './application/ports/coupon-list.reader';
import { COUPON_REPOSITORY } from './application/ports/coupon.repository';
import { CODE_TRY_COUNTERS } from './application/ports/code-try-limits';
import { SAVED_CODE_REPOSITORY } from './application/ports/saved-code.repository';
import { CUSTOMER_ACCOUNTS } from './application/ports/customer-accounts';
import { REFERRAL_SIGNALS } from './application/ports/referral-signals';
import { REWARD_HISTORY_READER } from './application/ports/reward-history.reader';
import type { RewardHistoryDependencies } from './application/reward-history-flow';
import { ViewRewardHistory } from './application/use-cases/view-reward-history.use-case';
import { RewardHistoryController } from './presentation/reward-history.controller';
import { WALLET_CREDIT } from './application/ports/wallet-credit';
import { BATCH_CODE_REPOSITORY } from './application/ports/batch-code.repository';
import { FLASH_SALES } from './application/ports/flash-sales';
import { MARKET_SETTING_REPOSITORY } from './application/ports/market-setting.repository';
import { OPT_IN_REPOSITORY } from './application/ports/opt-in.repository';
import { PRICE_HISTORY } from './application/ports/price-history';
import { PROMOTION_REPOSITORY } from './application/ports/promotion.repository';
import {
  PROMOTION_LIMIT_ADMIN,
  type PromotionLimitDependencies,
} from './application/ports/promotion-limit-admin';
import { ApprovePromotionLimit } from './application/use-cases/approve-promotion-limit.use-case';
import { CancelPromotionLimit } from './application/use-cases/cancel-promotion-limit.use-case';
import { ChangePromotionLimit } from './application/use-cases/change-promotion-limit.use-case';
import { ReadOrderPaymentFees } from './application/use-cases/read-order-payment-fees.use-case';
import { ViewPromotionLimitHistory } from './application/use-cases/view-promotion-limit-history.use-case';
import { ViewPromotionLimits } from './application/use-cases/view-promotion-limits.use-case';
import { PromotionLimitsController } from './presentation/promotion-limits.controller';
import { PROMOTIONS_POLICY } from './application/ports/promotions-policy';
import { REDEMPTION_REPOSITORY } from './application/ports/redemption.repository';
import { PROMOTION_APPROVAL_REPOSITORY } from './application/ports/promotion-approval.repository';
import { REVIEW_QUEUE_REPOSITORY } from './application/ports/review-queue.repository';
import { SELLER_ACTIVITY } from './application/ports/seller-activity';
import { GOODS_GROUPS } from './application/ports/goods-groups';
import { NAME_CLAIM_CHECK } from './application/ports/name-claim-check';
import { SELLER_CATALOGUE } from './application/ports/seller-catalogue';
import { GENERAL_COMMISSION } from './application/ports/general-commission';
import { SELLER_COMMISSION } from './application/ports/seller-commission';
import {
  FIRST_ORDER_SETTINGS_REPOSITORY,
  SHIPPING_THRESHOLD_REPOSITORY,
  FREE_SHIPPING_MODE_REPOSITORY,
} from './application/ports/settings.repository';
import type {
  CouponListDependencies,
  ReferralListDependencies,
  PromotionListDependencies,
  PromotionsDependencies,
} from './application/promotions-dependencies';
import { ApplyReferralCode } from './application/use-cases/apply-referral-code.use-case';
import { CashbackOnDelivery } from './application/use-cases/cashback-on-delivery.use-case';
import { ClawBackOnRefund } from './application/use-cases/claw-back-on-refund.use-case';
import { RecordCreditTakeBack } from './application/use-cases/record-credit-take-back.use-case';
import { DecideDueReferrals } from './application/use-cases/decide-due-referrals.use-case';
import { GrantDueCredits } from './application/use-cases/grant-due-credits.use-case';
import { decideDueReferralsJob } from './presentation/jobs/decide-due-referrals.job';
import { grantDueCreditsJob } from './presentation/jobs/grant-due-credits.job';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { ListCustomerPromotionCredits } from './application/use-cases/list-customer-promotion-credits.use-case';
import { ListCustomerPromotionUsages } from './application/use-cases/list-customer-promotion-usages.use-case';
import { ListPromotionCredits } from './application/use-cases/list-promotion-credits.use-case';
import { QualifyReferralOnDelivery } from './application/use-cases/qualify-referral-on-delivery.use-case';
import { ReadOwnReferral } from './application/use-cases/read-own-referral.use-case';
import { ListReferredCustomers } from './application/use-cases/list-referred-customers.use-case';
import { ViewMyReferral } from './application/use-cases/view-my-referral.use-case';
import { ViewReceivedInvite } from './application/use-cases/view-received-invite.use-case';
import { ViewReferralOffer } from './application/use-cases/view-referral-offer.use-case';
import { ViewMyUpcomingCashback } from './application/use-cases/view-my-upcoming-cashback.use-case';
import { ViewStoreFollowGift } from './application/use-cases/view-store-follow-gift.use-case';
import { GenerateBatchCodes } from './application/use-cases/generate-batch-codes.use-case';
import { ViewBatchCodeSummary } from './application/use-cases/view-batch-code-summary.use-case';
import { CheckWasPrice } from './application/use-cases/check-was-price.use-case';
import { CampaignPlatformSpendQuery } from './application/use-cases/campaign-platform-spend.use-case';
import { StopCampaignOffers } from './application/use-cases/stop-campaign-offers.use-case';
import { DescribeCampaignOffers } from './application/use-cases/describe-campaign-offers.use-case';
import { DescribeOffer } from './application/use-cases/describe-offer.use-case';
import { DescribeSiteOffers } from './application/use-cases/describe-site-offers.use-case';
import { ListAdvertisableOffers } from './application/use-cases/list-advertisable-offers.use-case';
import { ListStoreOffers } from './application/use-cases/list-store-offers.use-case';
import { ListSaleScopes } from './application/use-cases/list-sale-scopes.use-case';
import { ListSalePrices } from './application/use-cases/list-sale-prices.use-case';
import { ViewAutomaticDiscount } from './application/use-cases/view-automatic-discount.use-case';
import { ListPublicOffers } from './application/use-cases/list-public-offers.use-case';
import { ViewFreeShippingThreshold } from './application/use-cases/view-free-shipping-threshold.use-case';
import { CreateOwnPromotion } from './application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from './application/use-cases/create-promotion.use-case';
import { DecidePromotionReview } from './application/use-cases/decide-promotion-review.use-case';
import { EditOwnPromotion } from './application/use-cases/edit-own-promotion.use-case';
import { EditPromotion } from './application/use-cases/edit-promotion.use-case';
import { ListOwnPromotions } from './application/use-cases/list-own-promotions.use-case';
import { ListOwnPromotionPage } from './application/use-cases/list-own-promotion-page.use-case';
import { CountOwnPromotions } from './application/use-cases/count-own-promotions.use-case';
import { ExportOwnPromotions } from './application/use-cases/export-own-promotions.use-case';
import { ViewOwnPromotion } from './application/use-cases/view-own-promotion.use-case';
import { ViewOwnPromotionFormOptions } from './application/use-cases/view-own-promotion-form-options.use-case';
import { PreviewOwnPromotion } from './application/use-cases/preview-own-promotion.use-case';
import { CountPromotionReviews } from './application/use-cases/count-promotion-reviews.use-case';
import { ViewCampaignMembers } from './application/use-cases/view-campaign-members.use-case';
import { ViewPromotionActivity } from './application/use-cases/view-promotion-activity.use-case';
import { ListPromotionReviews } from './application/use-cases/list-promotion-reviews.use-case';
import { ListPromotionsFull } from './application/use-cases/list-promotions-full.use-case';
import { ListAdminPromotions } from './application/use-cases/list-admin-promotions.use-case';
import { CountAdminPromotions } from './application/use-cases/count-admin-promotions.use-case';
import { ExportAdminPromotions } from './application/use-cases/export-admin-promotions.use-case';
import { ListReviewQueue } from './application/use-cases/list-review-queue.use-case';
import { CountReviewQueue } from './application/use-cases/count-review-queue.use-case';
import { ExportReviewQueue } from './application/use-cases/export-review-queue.use-case';
import { ViewPromotionReview } from './application/use-cases/view-promotion-review.use-case';
import { PromotionManageProbe } from './application/use-cases/promotion-manage-probe.use-case';
import { PROMOTIONS_LISTS } from './application/saved-filters/list-definitions';
import { PRODUCT_NAMES } from './application/ports/product-names';
import type { MyRewardsDependencies } from './application/my-rewards-flow';
import { PUBLIC_STORES } from './application/ports/public-stores';
import { SELLER_NAMES } from './application/ports/seller-names';
import { SHEET_WRITER } from '../../platform/list-export';
import { ListsModule, registerLists } from '../lists';
import { ListPromotions } from './application/use-cases/list-promotions.use-case';
import { PauseOwnPromotion } from './application/use-cases/pause-own-promotion.use-case';
import { PausePromotion } from './application/use-cases/pause-promotion.use-case';
import { PreviewQuote } from './application/use-cases/preview-quote.use-case';
import { QuoteDiscounts } from './application/use-cases/quote-discounts.use-case';
import { RedeemDiscounts } from './application/use-cases/redeem-discounts.use-case';
import { QuoteOwnDiscounts } from './application/use-cases/quote-own-discounts.use-case';
import { RedeemOwnDiscounts } from './application/use-cases/redeem-own-discounts.use-case';
import { ListStaleRedemptions } from './application/use-cases/list-stale-redemptions.use-case';
import type { CouponFiguresDependencies } from './application/coupon-figures-flow';
import type { DiscountUseDependencies } from './application/discount-use-flow';
import { DISCOUNT_USE_READER } from './application/ports/discount-use.reader';
import { CountBudgetsNearLimit } from './application/use-cases/count-budgets-near-limit.use-case';
import { ListPromotionsAhead } from './application/use-cases/list-promotions-ahead.use-case';
import { CountReferralsToReview } from './application/use-cases/count-referrals-to-review.use-case';
import { CountReviewsToDecide } from './application/use-cases/count-reviews-to-decide.use-case';
import { DiscountedOrdersQuery } from './application/use-cases/discounted-orders.use-case';
import { DiscountUsesOfOrdersQuery } from './application/use-cases/discount-uses-of-orders.use-case';
import { ListCodePromotions } from './application/use-cases/list-code-promotions.use-case';
import { ListRunningDiscounts } from './application/use-cases/list-running-discounts.use-case';
import { SumDiscountCost } from './application/use-cases/sum-discount-cost.use-case';
import { SettleRedemptions } from './application/use-cases/settle-redemptions.use-case';
import { ConfirmRedemptions } from './application/use-cases/confirm-redemptions.use-case';
import { ReleaseCancelledRedemptions } from './application/use-cases/release-cancelled-redemptions.use-case';
import { ResumeOwnPromotion } from './application/use-cases/resume-own-promotion.use-case';
import { ResumePromotion } from './application/use-cases/resume-promotion.use-case';
import { ListSellerCampaigns } from './application/use-cases/list-seller-campaigns.use-case';
import { PreviewSellerPayout } from './application/use-cases/preview-seller-payout.use-case';
import { SetCoFundingOptIn } from './application/use-cases/set-co-funding-opt-in.use-case';
import { SetFirstOrderSettings } from './application/use-cases/set-first-order-settings.use-case';
import { ApproveApologyCoupon } from './application/use-cases/approve-apology-coupon.use-case';
import { ApprovePromotion } from './application/use-cases/approve-promotion.use-case';
import { DeclinePromotion } from './application/use-cases/decline-promotion.use-case';
import { ApproveGiftCoupon } from './application/use-cases/approve-gift-coupon.use-case';
import { CountAdminCoupons } from './application/use-cases/count-admin-coupons.use-case';
import { PromotionViewProbe } from './application/use-cases/promotion-view-probe.use-case';
import { ViewCouponFigures } from './application/use-cases/view-coupon-figures.use-case';
import { CustomerDataProbe } from './application/use-cases/customer-data-probe.use-case';
import { DeclineApologyCoupon } from './application/use-cases/decline-apology-coupon.use-case';
import { DeclineGiftCoupon } from './application/use-cases/decline-gift-coupon.use-case';
import { ExportAdminCoupons } from './application/use-cases/export-admin-coupons.use-case';
import { GiveApologyCoupon } from './application/use-cases/give-apology-coupon.use-case';
import { ListAdminCoupons } from './application/use-cases/list-admin-coupons.use-case';
import { ListPendingApologyCoupons } from './application/use-cases/list-pending-apology-coupons.use-case';
import { ListPendingGiftCoupons } from './application/use-cases/list-pending-gift-coupons.use-case';
import { ViewApologyCouponOptions } from './application/use-cases/view-apology-coupon-options.use-case';
import { ViewCouponOptions } from './application/use-cases/view-coupon-options.use-case';
import { ViewReferralProgram } from './application/use-cases/view-referral-program.use-case';
import { ListReferralVersions } from './application/use-cases/list-referral-versions.use-case';
import { ViewReferralOptions } from './application/use-cases/view-referral-options.use-case';
import { PreviewReferralProgram } from './application/use-cases/preview-referral-program.use-case';
import { PublishReferralProgram } from './application/use-cases/publish-referral-program.use-case';
import { TurnOffReferralProgram } from './application/use-cases/turn-off-referral-program.use-case';
import { CompareReferralAgain } from './application/use-cases/compare-referral-again.use-case';
import { ReleaseReferral } from './application/use-cases/release-referral.use-case';
import { RefuseReferral } from './application/use-cases/refuse-referral.use-case';
import { ReopenReferral } from './application/use-cases/reopen-referral.use-case';
import { CheckHeldReferral } from './application/use-cases/check-held-referral.use-case';
import { ListReferrals } from './application/use-cases/list-referrals.use-case';
import { CountReferrals } from './application/use-cases/count-referrals.use-case';
import { ExportReferrals } from './application/use-cases/export-referrals.use-case';
import { REFERRAL_LIST_READER } from './application/ports/referral-list.reader';
import { INVITE_POINTS } from './application/ports/invite-points';
import { REFERRAL_POINTS_REPOSITORY } from './application/ports/referral-points.repository';
import { REFERRAL_TERMS_REPOSITORY } from './application/ports/referral-terms.repository';
import { CancelCoupon } from './application/use-cases/cancel-coupon.use-case';
import { CountEndingCoupons } from './application/use-cases/count-ending-coupons.use-case';
import { ListEndingCouponOwners } from './application/use-cases/list-ending-coupon-owners.use-case';
import { ViewFirstOrderOfferOf } from './application/use-cases/view-first-order-offer-of.use-case';
import { CheckPointsCoupons } from './application/use-cases/check-points-coupons.use-case';
import { MakePointsCoupon } from './application/use-cases/make-points-coupon.use-case';
import { ForgetCouponOwner } from './application/use-cases/forget-coupon-owner.use-case';
import { GrantCoupon } from './application/use-cases/grant-coupon.use-case';
import { ListCustomerCoupons } from './application/use-cases/list-customer-coupons.use-case';
import { ListCouponOffers } from './application/use-cases/list-coupon-offers.use-case';
import { ListMyCoupons } from './application/use-cases/list-my-coupons.use-case';
import { SaveCode } from './application/use-cases/save-code.use-case';
import { SetPromotionBudget } from './application/use-cases/set-promotion-budget.use-case';
import type { FreeDeliveryDependencies } from './application/free-delivery-flow';
import type { OwnAmountDependencies } from './application/own-amount-list-flow';
import { ChangeOwnAmounts } from './application/use-cases/change-own-amounts.use-case';
import { CountOwnAmounts } from './application/use-cases/count-own-amounts.use-case';
import { ExportOwnAmounts } from './application/use-cases/export-own-amounts.use-case';
import { ListOwnAmounts } from './application/use-cases/list-own-amounts.use-case';
import { FREE_DELIVERY_TARGETS } from './application/ports/free-delivery-targets';
import { SetFreeDeliverySettings } from './application/use-cases/set-free-delivery-settings.use-case';
import { ViewFreeDeliverySettings } from './application/use-cases/view-free-delivery-settings.use-case';
import { SetPromotionsStatus } from './application/use-cases/set-promotions-status.use-case';
import { ViewFirstOrderSettings } from './application/use-cases/view-first-order-settings.use-case';
import { ViewPromotion } from './application/use-cases/view-promotion.use-case';
import { ViewPromotionFormOptions } from './application/use-cases/view-promotion-form-options.use-case';
import { ViewPromotionsSettings } from './application/use-cases/view-promotions-settings.use-case';
import {
  PROMOTIONS_AUDIT_ACTIONS,
  PROMOTIONS_CAMPAIGN_FACADE,
  PROMOTIONS_REFERRAL_FACADE,
  type PromotionsReferralFacade,
  PROMOTIONS_FACADE,
  type PromotionsFacade,
  PROMOTIONS_MESSAGES_FACADE,
  type PromotionsMessagesFacade,
  PROMOTIONS_POINTS_FACADE,
  type PromotionsPointsFacade,
  PROMOTIONS_PRIVACY_FACADE,
  type PromotionsPrivacyFacade,
  PROMOTIONS_REPORTING_FACADE,
  PROMOTIONS_PERMISSIONS,
  PROMOTIONS_STEP_UP_ACTIONS,
} from './contracts';
import { promotionsProviders } from './infrastructure/promotions-providers';
import { AdminApologyCouponsController } from './presentation/admin-apology-coupons.controller';
import { AdminPromotionApprovalsController } from './presentation/admin-promotion-approvals.controller';
import { AdminGiftCouponsController } from './presentation/admin-gift-coupons.controller';
import { AdminOwnAmountListController } from './presentation/admin-own-amount-list.controller';
import { AdminReferralListController } from './presentation/admin-referral-list.controller';
import { AdminReferralProgramController } from './presentation/admin-referral-program.controller';
import { AdminCouponListController } from './presentation/admin-coupon-list.controller';
import {
  AdminCouponsController,
  CustomerCouponsController,
} from './presentation/coupons.controller';
import {
  AdminPromotionsController,
  CustomerReferralController,
  ReferralOfferController,
  CustomerCashbackController,
  StoreFollowGiftController,
  SellerPromotionsController,
} from './presentation/promotions.controller';
import { SettingsModule } from '../settings';
import { WAS_PRICE_RULES } from './application/ports/was-price-rules';
import {
  POPUP_OFFERS,
  SITE_OFFERS,
  StorefrontModule,
  type PopupOffersRegistry,
  type SiteOffersRegistry,
} from '../storefront';
import { StorefrontSiteOffers } from './infrastructure/site-offers';
import { StorefrontPopupOffers } from './infrastructure/popup-offers';
import { AdminPromotionListController } from './presentation/admin-promotion-list.controller';
import { AdminPromotionReviewListController } from './presentation/admin-promotion-review-list.controller';
import { SellerPromotionListController } from './presentation/seller-promotion-list.controller';
import { PromotionsFacadeImplementation } from './presentation/promotions.facade';
import { PromotionsCampaignFacadeImplementation } from './presentation/promotions-campaign.facade';
import { PromotionsReportingFacadeImplementation } from './presentation/promotions-reporting.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: PromotionsDependencies) => U;

const PORTS: readonly [keyof PromotionsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['promotions', PROMOTION_REPOSITORY],
  ['optIns', OPT_IN_REPOSITORY],
  ['reviews', REVIEW_QUEUE_REPOSITORY],
  ['settings', MARKET_SETTING_REPOSITORY],
  ['firstOrder', FIRST_ORDER_SETTINGS_REPOSITORY],
  ['thresholds', SHIPPING_THRESHOLD_REPOSITORY],
  ['freeShipping', FREE_SHIPPING_MODE_REPOSITORY],
  ['policy', PROMOTIONS_POLICY],
  ['batchCodes', BATCH_CODE_REPOSITORY],
  ['codeCrypto', BATCH_CODE_CRYPTO],
  ['coupons', COUPON_REPOSITORY],
  ['customerAccounts', CUSTOMER_ACCOUNTS],
  ['settledAdmins', SETTLED_ADMINS],
  ['savedCodes', SAVED_CODE_REPOSITORY],
  ['codeTries', CODE_TRY_COUNTERS],
  ['apologies', APOLOGY_REPOSITORY],
  ['apologyOrders', APOLOGY_ORDERS],
  ['gifts', GIFT_COUPON_REPOSITORY],
  ['promotionApprovals', PROMOTION_APPROVAL_REPOSITORY],
  ['flashSales', FLASH_SALES],
  ['redemptions', REDEMPTION_REPOSITORY],
  ['sellerActivity', SELLER_ACTIVITY],
  ['priceHistory', PRICE_HISTORY],
  ['wasPriceRules', WAS_PRICE_RULES],
  ['sellerCommission', SELLER_COMMISSION],
  ['generalCommission', GENERAL_COMMISSION],
  ['sellerCatalogue', SELLER_CATALOGUE],
  ['goodsGroups', GOODS_GROUPS],
  ['nameClaims', NAME_CLAIM_CHECK],
  ['productNames', PRODUCT_NAMES],
  ['orderHistory', CUSTOMER_ORDER_HISTORY],
  ['storeFollows', STORE_FOLLOWS],
  ['groupMembership', CUSTOMER_GROUP_MEMBERSHIP],
  ['exclusiveCustomers', EXCLUSIVE_CUSTOMERS],
  ['orderFacts', DELIVERED_ORDER_FACTS],
  ['sellerCashbackLedger', SELLER_CASHBACK_LEDGER],
  ['payoutAnchors', PAYOUT_ANCHORS],
  ['accountSources', ACCOUNT_SOURCE_REGISTRY],
  ['referralSignals', REFERRAL_SIGNALS],
  ['walletCredit', WALLET_CREDIT],
  ['credits', CREDIT_REPOSITORY],
  ['referrals', REFERRAL_REPOSITORY],
  ['referralTerms', REFERRAL_TERMS_REPOSITORY],
  ['referralPoints', REFERRAL_POINTS_REPOSITORY],
  ['invitePoints', INVITE_POINTS],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['auditTrail', AUDIT_TRAIL_READER],
  ['actors', CHANGE_ACTOR_SOURCE],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Every promotions use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies,
      ),
  };
}

/** The admin super list's use cases: the shared ports, the store names, the manage key, the file. */
function listUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: PromotionListDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      SELLER_NAMES,
      PromotionManageProbe,
      SHEET_WRITER,
      ...PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      sellerNames: PromotionListDependencies['sellerNames'],
      manageProbe: PromotionManageProbe,
      sheetWriter: PromotionListDependencies['sheetWriter'],
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        sellerNames,
        manageProbe,
        sheetWriter,
      }),
  };
}

/** The free-delivery settings: the shared ports, the service areas and the sellers. */
function freeDeliveryProvider<U>(
  type: new (gate: UseCaseGate, deps: FreeDeliveryDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, FREE_DELIVERY_TARGETS, ...PORTS.map(([, token]) => token)],
    useFactory: (
      gate: UseCaseGate,
      freeDeliveryTargets: FreeDeliveryDependencies['freeDeliveryTargets'],
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        freeDeliveryTargets,
      }),
  };
}

/** "Free delivery by area" and "by seller": the free-delivery ports and the file. */
function ownAmountProvider<U>(
  type: new (gate: UseCaseGate, deps: OwnAmountDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      FREE_DELIVERY_TARGETS,
      SHEET_WRITER,
      ...PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      freeDeliveryTargets: OwnAmountDependencies['freeDeliveryTargets'],
      sheetWriter: OwnAmountDependencies['sheetWriter'],
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        freeDeliveryTargets,
        sheetWriter,
      }),
  };
}

/** Marketing plan PR 0.8: the shared ports, the reader of the uses and the store names. */
function discountUseProvider<U>(
  type: new (gate: UseCaseGate, deps: DiscountUseDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, DISCOUNT_USE_READER, SELLER_NAMES, ...PORTS.map(([, token]) => token)],
    useFactory: (
      gate: UseCaseGate,
      discountUses: DiscountUseDependencies['discountUses'],
      sellerNames: DiscountUseDependencies['sellerNames'],
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        discountUses,
        sellerNames,
      }),
  };
}

/** The figures of friends' invites (marketing plan PR 3.10): the shared ports and one reader. */
const REFERRAL_FIGURES_PROVIDER: FactoryProvider<ViewReferralFigures> = {
  provide: ViewReferralFigures,
  inject: [USE_CASE_GATE, REFERRAL_FIGURES_READER, ...PORTS.map(([, token]) => token)],
  useFactory: (
    gate: UseCaseGate,
    reader: ReferralFiguresDependencies['referralFigures'],
    ...values: unknown[]
  ) =>
    new ViewReferralFigures(gate, {
      ...(Object.fromEntries(
        PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as PromotionsDependencies),
      referralFigures: reader,
    }),
};

/** The figures of the coupons (marketing plan PR 1.6): the shared ports, two readers, one probe. */
function couponFiguresProvider<U>(
  type: new (gate: UseCaseGate, deps: CouponFiguresDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      COUPON_FIGURES_READER,
      COUPON_LIST_READER,
      PromotionViewProbe,
      ...PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      couponFigures: CouponFiguresDependencies['couponFigures'],
      couponList: CouponFiguresDependencies['couponList'],
      viewProbe: PromotionViewProbe,
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        couponFigures,
        couponList,
        viewProbe,
      }),
  };
}

/** The use cases of the admin list of coupons: the shared ports, its reader, two probes, the file. */
function couponListUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: CouponListDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      COUPON_LIST_READER,
      PromotionManageProbe,
      CustomerDataProbe,
      SHEET_WRITER,
      ...PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      couponList: CouponListDependencies['couponList'],
      manageProbe: PromotionManageProbe,
      customerDataProbe: CustomerDataProbe,
      sheetWriter: CouponListDependencies['sheetWriter'],
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        couponList,
        manageProbe,
        customerDataProbe,
        sheetWriter,
      }),
  };
}

/** The use cases of the admin list of referrals: the shared ports, its reader, a probe, the file. */
function referralListUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: ReferralListDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      REFERRAL_LIST_READER,
      CustomerDataProbe,
      SHEET_WRITER,
      ...PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      referralList: ReferralListDependencies['referralList'],
      customerDataProbe: CustomerDataProbe,
      sheetWriter: ReferralListDependencies['sheetWriter'],
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...(Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PromotionsDependencies),
        referralList,
        customerDataProbe,
        sheetWriter,
      }),
  };
}

/**
 * Promotions (package T1): the discount domain and the pure calculation, the admin and seller
 * use cases, the review queue and the per-Market switch (off by default), in the `promotions`
 * schema. Other modules reach it through `PROMOTIONS_FACADE` only. The seller's age and the
 * was-price history are read through the sellers and pricing facades. Package T2: checkout
 * redeems an order's discounts through the facade; payment confirms and cancellation releases them.
 */
/** Marks that promotions registered itself as the source of storefront's popup offers. */
const POPUP_OFFERS_REGISTRATION = Symbol('PROMOTIONS_POPUP_OFFERS_REGISTRATION');
const SITE_OFFERS_REGISTRATION = Symbol('PROMOTIONS_SITE_OFFERS_REGISTRATION');

@Module({
  imports: [
    CatalogModule,
    CertificationModule,
    CommissionPayoutsModule,
    CustomersModule,
    EngagementModule,
    IdentityModule,
    InventoryModule,
    ListsModule,
    LoyaltyModule,
    PricingModule,
    SellersModule,
    SettingsModule,
    StorefrontModule,
    TaxModule,
    WalletModule,
  ],
  controllers: [
    AdminPromotionListController,
    // Before AdminPromotionsController: `reviews/list` is not an id of its `reviews/:id`.
    AdminPromotionReviewListController,
    AdminPromotionsController,
    AdminCouponsController,
    AdminCouponListController,
    AdminApologyCouponsController,
    AdminGiftCouponsController,
    AdminPromotionApprovalsController,
    AdminReferralProgramController,
    AdminReferralListController,
    AdminOwnAmountListController,
    PromotionLimitsController,
    SellerPromotionListController,
    SellerPromotionsController,
    CustomerReferralController,
    ReferralOfferController,
    CustomerCashbackController,
    CustomerCouponsController,
    RewardHistoryController,
    StoreFollowGiftController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('promotions'),
    PersistenceModule.auditTrailReaderFor('promotions'),
    PersistenceModule.outboxWriterFor('promotions'),
    registerEvents('promotions', PROMOTIONS_EVENTS),
    {
      provide: CHANGE_ACTOR_SOURCE,
      inject: [IDENTITY_FACADE],
      useFactory: changeActorSourceOf,
    },
    registerAuditActions('promotions', PROMOTIONS_AUDIT_ACTIONS),
    registerPermissions('promotions', PROMOTIONS_PERMISSIONS),
    registerStepUpActions('promotions', PROMOTIONS_STEP_UP_ACTIONS),
    SubjectRateLimits,
    ...promotionsProviders,
    ...[
      ViewPromotionLimits,
      ViewPromotionLimitHistory,
      ChangePromotionLimit,
      ApprovePromotionLimit,
      CancelPromotionLimit,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, PROMOTION_LIMIT_ADMIN],
      useFactory: (gate: UseCaseGate, deps: PromotionLimitDependencies) => new type(gate, deps),
    })),
    useCaseProvider(ReadOrderPaymentFees),
    registerLists('promotions', PROMOTIONS_LISTS),
    {
      provide: PromotionManageProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new PromotionManageProbe(gate),
    },
    {
      provide: PromotionViewProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new PromotionViewProbe(gate),
    },
    {
      provide: CustomerDataProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new CustomerDataProbe(gate),
    },
    referralListUseCaseProvider(ListReferrals),
    referralListUseCaseProvider(CountReferrals),
    referralListUseCaseProvider(ExportReferrals),
    couponListUseCaseProvider(ListAdminCoupons),
    couponListUseCaseProvider(CountAdminCoupons),
    couponListUseCaseProvider(ExportAdminCoupons),
    couponListUseCaseProvider(ListPendingApologyCoupons),
    couponListUseCaseProvider(ListPendingGiftCoupons),
    couponListUseCaseProvider(ApproveGiftCoupon),
    listUseCaseProvider(ListAdminPromotions),
    listUseCaseProvider(CountAdminPromotions),
    listUseCaseProvider(ExportAdminPromotions),
    listUseCaseProvider(ExportOwnPromotions),
    listUseCaseProvider(ViewPromotion),
    listUseCaseProvider(ListReviewQueue),
    listUseCaseProvider(CountReviewQueue),
    listUseCaseProvider(ExportReviewQueue),
    listUseCaseProvider(ViewPromotionReview),
    {
      provide: ViewRewardHistory,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        PROMOTIONS_POLICY,
        REWARD_HISTORY_READER,
        WALLET_FACADE,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: RewardHistoryDependencies['unitOfWork'],
        policy: RewardHistoryDependencies['policy'],
        history: RewardHistoryDependencies['history'],
        wallet: RewardHistoryDependencies['wallet'],
      ) => new ViewRewardHistory(gate, { unitOfWork, policy, history, wallet }),
    },
    {
      provide: ListMyCoupons,
      inject: [USE_CASE_GATE, PUBLIC_STORES, ...PORTS.map(([, token]) => token)],
      useFactory: (
        gate: UseCaseGate,
        publicStores: MyRewardsDependencies['publicStores'],
        ...values: unknown[]
      ) =>
        new ListMyCoupons(gate, {
          ...(Object.fromEntries(
            PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as PromotionsDependencies),
          publicStores,
        }),
    },
    ...[
      ViewPromotionsSettings,
      SetPromotionsStatus,
      ListPromotions,
      ListPromotionsFull,
      CreatePromotion,
      EditPromotion,
      PausePromotion,
      ResumePromotion,
      SetPromotionBudget,
      GenerateBatchCodes,
      ViewBatchCodeSummary,
      GrantCoupon,
      CancelCoupon,
      ListCustomerCoupons,
      ListCouponOffers,
      ForgetCouponOwner,
      CheckPointsCoupons,
      MakePointsCoupon,
      ListEndingCouponOwners,
      CountEndingCoupons,
      ViewFirstOrderOfferOf,
      SaveCode,
      ViewCouponOptions,
      ViewApologyCouponOptions,
      GiveApologyCoupon,
      ApproveApologyCoupon,
      DeclineApologyCoupon,
      DeclineGiftCoupon,
      ApprovePromotion,
      DeclinePromotion,
      ListPromotionReviews,
      CountPromotionReviews,
      ViewCampaignMembers,
      ViewPromotionActivity,
      DecidePromotionReview,
      ViewFirstOrderSettings,
      SetFirstOrderSettings,
      PreviewQuote,
      ViewPromotionFormOptions,
      CreateOwnPromotion,
      EditOwnPromotion,
      PauseOwnPromotion,
      ResumeOwnPromotion,
      ListOwnPromotions,
      ListOwnPromotionPage,
      CountOwnPromotions,
      ViewOwnPromotion,
      ViewOwnPromotionFormOptions,
      PreviewOwnPromotion,
      SetCoFundingOptIn,
      ListSellerCampaigns,
      PreviewSellerPayout,
      QuoteDiscounts,
      RedeemDiscounts,
      QuoteOwnDiscounts,
      RedeemOwnDiscounts,
      ListStaleRedemptions,
      SettleRedemptions,
      ConfirmRedemptions,
      ReleaseCancelledRedemptions,
      CheckWasPrice,
      DescribeOffer,
      DescribeSiteOffers,
      ListAdvertisableOffers,
      ListPublicOffers,
      ListStoreOffers,
      ListSalePrices,
      ListSaleScopes,
      ViewAutomaticDiscount,
      ViewFreeShippingThreshold,
      ListPromotionCredits,
      ListCustomerPromotionCredits,
      ListCustomerPromotionUsages,
      ApplyReferralCode,
      ReadOwnReferral,
      ListReferredCustomers,
      ViewMyReferral,
      ViewReceivedInvite,
      ViewReferralOffer,
      ViewMyUpcomingCashback,
      ViewStoreFollowGift,
      CashbackOnDelivery,
      QualifyReferralOnDelivery,
      ViewReferralProgram,
      ListReferralVersions,
      ViewReferralOptions,
      PreviewReferralProgram,
      PublishReferralProgram,
      TurnOffReferralProgram,
      CompareReferralAgain,
      ReleaseReferral,
      RefuseReferral,
      ReopenReferral,
      CheckHeldReferral,
      DecideDueReferrals,
      GrantDueCredits,
      ClawBackOnRefund,
      RecordCreditTakeBack,
      CountGroupSegmentUses,
      SumDiscountCost,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    // Customers phase 4c: the cashback that waited for its seller order's payout release.
    registerJobsFrom('promotions', [GrantDueCredits], (grantDue: GrantDueCredits) => [
      grantDueCreditsJob(grantDue),
    ]),
    // The friend referrals whose order can no longer be returned.
    registerJobsFrom('promotions', [DecideDueReferrals], (decideDue: DecideDueReferrals) => [
      decideDueReferralsJob(decideDue),
    ]),
    {
      provide: PROMOTIONS_FACADE,
      inject: [
        QuoteDiscounts,
        RedeemDiscounts,
        CheckWasPrice,
        QuoteOwnDiscounts,
        RedeemOwnDiscounts,
        ListStaleRedemptions,
        SettleRedemptions,
        DescribeOffer,
        ViewFreeShippingThreshold,
        ListPublicOffers,
        ListStoreOffers,
        DescribeSiteOffers,
        ListAdvertisableOffers,
        ListSalePrices,
        ViewAutomaticDiscount,
        ListCouponOffers,
        ListSaleScopes,
      ],
      useFactory: (
        quote: QuoteDiscounts,
        redeem: RedeemDiscounts,
        wasPrice: CheckWasPrice,
        quoteOwn: QuoteOwnDiscounts,
        redeemOwn: RedeemOwnDiscounts,
        listStale: ListStaleRedemptions,
        settle: SettleRedemptions,
        describe: DescribeOffer,
        freeShipping: ViewFreeShippingThreshold,
        publicOffers: ListPublicOffers,
        storeOffers: ListStoreOffers,
        siteOffers: DescribeSiteOffers,
        advertisable: ListAdvertisableOffers,
        salePrices: ListSalePrices,
        automaticDiscount: ViewAutomaticDiscount,
        couponOffers: ListCouponOffers,
        saleScopes: ListSaleScopes,
      ) =>
        new PromotionsFacadeImplementation(
          quote,
          redeem,
          wasPrice,
          quoteOwn,
          redeemOwn,
          listStale,
          settle,
          describe,
          freeShipping,
          publicOffers,
          storeOffers,
          siteOffers,
          advertisable,
          salePrices,
          automaticDiscount,
          couponOffers,
          saleScopes,
        ),
    },
    // What a buyer's account erasure asks of promotions (marketing plan R22).
    {
      provide: PROMOTIONS_PRIVACY_FACADE,
      inject: [ForgetCouponOwner],
      useFactory: (forget: ForgetCouponOwner): PromotionsPrivacyFacade => ({
        forgetBuyer: (context, accountId) => forget.execute(context, { accountId }),
      }),
    },
    // The coupons loyalty makes from points (marketing plan PR 6.3).
    {
      provide: PROMOTIONS_POINTS_FACADE,
      inject: [CheckPointsCoupons, MakePointsCoupon],
      useFactory: (check: CheckPointsCoupons, make: MakePointsCoupon): PromotionsPointsFacade => ({
        canGive: (context, gifts) => check.execute(context, gifts),
        makeCoupon: (context, input) => make.execute(context, input),
      }),
    },
    // What the automatic emails to customers ask of promotions (marketing plan PR 5.4).
    {
      provide: PROMOTIONS_MESSAGES_FACADE,
      inject: [ListEndingCouponOwners, CountEndingCoupons, ViewFirstOrderOfferOf],
      useFactory: (
        owners: ListEndingCouponOwners,
        coupons: CountEndingCoupons,
        firstOrder: ViewFirstOrderOfferOf,
      ): PromotionsMessagesFacade => ({
        endingCouponOwners: (context, page) => owners.execute(context, page),
        endingCoupons: (context, input) => coupons.execute(context, input),
        firstOrderOffer: (context, accountId) => firstOrder.execute(context, { accountId }),
      }),
    },
    // What a storefront popup advertises: promotions answers storefront's offers port.
    {
      provide: POPUP_OFFERS_REGISTRATION,
      inject: [POPUP_OFFERS, PROMOTIONS_FACADE],
      useFactory: (registry: PopupOffersRegistry, facade: PromotionsFacade) => {
        registry.register(new StorefrontPopupOffers(facade));
        return true;
      },
    },
    // What an offer slide follows (slider PR 1.5): promotions answers the platform offers.
    {
      provide: SITE_OFFERS_REGISTRATION,
      inject: [SITE_OFFERS, PROMOTIONS_FACADE],
      useFactory: (registry: SiteOffersRegistry, facade: PromotionsFacade) => {
        registry.register(['promotion', 'first-order'], new StorefrontSiteOffers(facade));
        return true;
      },
    },
    // What marketing reads of the promotions in a campaign (marketing plan PR 4.1).
    useCaseProvider(DescribeCampaignOffers),
    useCaseProvider(CampaignPlatformSpendQuery),
    useCaseProvider(StopCampaignOffers),
    {
      provide: PROMOTIONS_CAMPAIGN_FACADE,
      inject: [
        DescribeCampaignOffers,
        CampaignPlatformSpendQuery,
        StopCampaignOffers,
        ReadOrderPaymentFees,
      ],
      useFactory: (
        describe: DescribeCampaignOffers,
        spend: CampaignPlatformSpendQuery,
        stop: StopCampaignOffers,
        fees: ReadOrderPaymentFees,
      ) => new PromotionsCampaignFacadeImplementation(describe, spend, stop, fees),
    },
    // The friend referrals marketing copies into its account sources (marketing plan PR 3.2).
    {
      provide: PROMOTIONS_REFERRAL_FACADE,
      inject: [ReadOwnReferral, ListReferredCustomers],
      useFactory: (
        own: ReadOwnReferral,
        list: ListReferredCustomers,
      ): PromotionsReferralFacade => ({
        ownReferral: (context) => own.execute(context, {}),
        referredAfter: (context, page) => list.execute(context, page),
      }),
    },
    // Net revenue PR 1.2: reporting's system reads of the wallet credits promotions owe.
    ...[CashbackOfOrdersQuery, ReferralCreditsQuery, ReferralCreditsGivenQuery].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CREDIT_REPORT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reader: CreditReportReader) =>
        new type(gate, { unitOfWork, reader }),
    })),
    // Marketing plan PR 0.8: the discount uses, the running discounts and the work-queue counts.
    freeDeliveryProvider(ViewFreeDeliverySettings),
    freeDeliveryProvider(SetFreeDeliverySettings),
    ownAmountProvider(ListOwnAmounts),
    ownAmountProvider(CountOwnAmounts),
    ownAmountProvider(ExportOwnAmounts),
    ownAmountProvider(ChangeOwnAmounts),
    discountUseProvider(DiscountedOrdersQuery),
    discountUseProvider(DiscountUsesOfOrdersQuery),
    discountUseProvider(ListRunningDiscounts),
    couponFiguresProvider(ListCodePromotions),
    couponFiguresProvider(ViewCouponFigures),
    REFERRAL_FIGURES_PROVIDER,
    discountUseProvider(CountReviewsToDecide),
    discountUseProvider(CountBudgetsNearLimit),
    discountUseProvider(CountReferralsToReview),
    discountUseProvider(ListPromotionsAhead),
    // What reporting reads: the discount cost of the admin dashboard (dashboards v2, phase 2) and
    // the credits of Net revenue, and Analytics > Marketing; the dashboard reads the three counts.
    {
      provide: PROMOTIONS_REPORTING_FACADE,
      inject: [
        SumDiscountCost,
        CashbackOfOrdersQuery,
        ReferralCreditsQuery,
        ReferralCreditsGivenQuery,
        DiscountedOrdersQuery,
        DiscountUsesOfOrdersQuery,
        ListRunningDiscounts,
        ListCodePromotions,
        ViewCouponFigures,
        ViewReferralFigures,
        CountReviewsToDecide,
        CountBudgetsNearLimit,
        CountReferralsToReview,
        ListPromotionsAhead,
      ],
      useFactory: (
        sumDiscountCost: SumDiscountCost,
        cashback: CashbackOfOrdersQuery,
        referrals: ReferralCreditsQuery,
        referralsGiven: ReferralCreditsGivenQuery,
        discountedOrders: DiscountedOrdersQuery,
        usesOfOrders: DiscountUsesOfOrdersQuery,
        running: ListRunningDiscounts,
        codePromotions: ListCodePromotions,
        coupons: ViewCouponFigures,
        invites: ViewReferralFigures,
        reviews: CountReviewsToDecide,
        budgets: CountBudgetsNearLimit,
        heldReferrals: CountReferralsToReview,
        ahead: ListPromotionsAhead,
      ) =>
        new PromotionsReportingFacadeImplementation(
          sumDiscountCost,
          cashback,
          referrals,
          referralsGiven,
          {
            discountedOrders,
            usesOfOrders,
            running,
            codePromotions,
            coupons,
            invites,
            reviews,
            budgets,
            heldReferrals,
            ahead,
          },
        ),
    },
  ],
  // The event handlers are exported for `PromotionsOrderEventsModule`, which subscribes them to
  // ordering's events (ordering imports promotions, so this module cannot).
  exports: [
    PROMOTIONS_FACADE,
    PROMOTIONS_MESSAGES_FACADE,
    PROMOTIONS_POINTS_FACADE,
    PROMOTIONS_PRIVACY_FACADE,
    PROMOTIONS_CAMPAIGN_FACADE,
    PROMOTIONS_REFERRAL_FACADE,
    PROMOTIONS_REPORTING_FACADE,
    DELIVERED_ORDER_FACTS,
    APOLOGY_ORDERS,
    REFERRAL_SIGNALS,
    CashbackOnDelivery,
    QualifyReferralOnDelivery,
    CheckHeldReferral,
    ClawBackOnRefund,
    RecordCreditTakeBack,
    ConfirmRedemptions,
    ReleaseCancelledRedemptions,
  ],
})
export class PromotionsModule implements OnModuleInit {
  constructor(
    @Inject(CUSTOMER_GROUP_USAGE_REGISTRY) private readonly groupUsage: CustomerGroupUsageRegistry,
    private readonly countGroupUses: CountGroupSegmentUses,
  ) {}

  /**
   * Tells customers which promotions still name a manual customer group (phase 2b): registered in
   * the registry customers owns, so customers never imports promotions.
   */
  onModuleInit(): void {
    this.groupUsage.register({
      liveUsesOf: async (context, groupId) => {
        const counted = await this.countGroupUses.execute(context, { groupId });
        return counted.ok ? { ok: true, value: counted.value.uses } : counted;
      },
    });
  }
}
