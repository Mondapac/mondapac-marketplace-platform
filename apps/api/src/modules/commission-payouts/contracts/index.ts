// Public contracts of the commission-payouts module (ADR-0008): the facade interface, the
// permission keys and the pure commission rule of a line (`lineCommission`, `lineTaxBps`). Other
// modules may import only what this file exports, through ../index.ts.
export { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
// The one rule for a line's commission base and the seller's share (pure, no I/O).
export { lineCommission, lineTaxBps, type LineCommission } from '../domain/commission';
// The one rule for what a commission reward takes off a shop's lines (pure, no I/O).
export {
  applyRewards,
  rewardByLine,
  type RewardCloseReason,
  type RewardLine,
  type RewardPart,
  type UsableReward,
} from '../domain/commission-reward';
export {
  COMMISSION_PAYOUTS_REWARDS_FACADE,
  type CommissionPayoutsRewardsFacade,
  type CommissionRewardGrant,
  type CommissionRewardSource,
  type CommissionRewardsFailure,
  type CommissionRewardsRequest,
  type HeldCommissionRewards,
  type RewardedSellerOrder,
} from './commission-payouts-rewards.facade';
export {
  COMMISSION_PAYOUTS_DISPUTE_ATTRIBUTE,
  COMMISSION_PAYOUTS_DISPUTE_EVIDENCE,
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE,
  COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW,
  COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_HOLD_PLACE,
  COMMISSION_PAYOUTS_PAYOUT_APPROVE,
  COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE,
  COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT,
  COMMISSION_PAYOUTS_PAYOUT_TERMS_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_PERMISSIONS,
  COMMISSION_PAYOUTS_RATE_EDIT,
  COMMISSION_PAYOUTS_SAVED_FILTER_SHARE,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from './permissions';
export { COMMISSION_PAYOUTS_STEP_UP_ACTIONS } from './step-up';
export {
  COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
  type CommissionPayoutsGeneralRateFacade,
} from './commission-payouts-general-rate.facade';
export {
  COMMISSION_PAYOUTS_OWN_RATES_FACADE,
  type CommissionPayoutsOwnRatesFacade,
  type OwnRatesFailure,
} from './commission-payouts-own-rates.facade';
export {
  COMMISSION_ANNOUNCEMENTS_FACADE,
  type AnnouncedChange,
  type CommissionAnnouncement,
  type CommissionAnnouncementsFacade,
  type CommissionAnnouncementsFailure,
  type MarketCommissionSetting,
  type MarketCommissionValue,
} from './commission-announcements.facade';
export {
  COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
  type CommissionPayoutsWorkQueueFacade,
  type DisputesOpened,
  type DisputesOpenedQuery,
  type MoneyToSellers,
  type MoneyToSellersQuery,
  PAID_WITHIN_DAYS,
} from './commission-payouts-work-queue.facade';
export {
  COMMISSION_PAYOUTS_RELEASED_SALES_FACADE,
  type CommissionPayoutsReleasedSalesFacade,
  type ReleasedSales,
  type ReleasedSalesFailure,
  type ReleasedSalesQuery,
} from './commission-payouts-released-sales.facade';
export {
  COMMISSION_PAYOUTS_REPORTING_FACADE,
  LEDGER_NET_REVENUE_KINDS,
  LEDGER_REPORT_KINDS,
  MAX_LEDGER_REPORT_PAGE,
  MAX_LEDGER_REPORT_SELLER_ORDERS,
  type CommissionPayoutsReportingFacade,
  type DeliveryCredit,
  type LedgerNetRevenueEntry,
  type LedgerNetRevenueKind,
  type LedgerReportEntry,
  type LedgerReportFailure,
  type LedgerReportKind,
  type LedgerReportPage,
  type LedgerReportWindow,
} from './commission-payouts-reporting.facade';
export {
  COMMISSION_PAYOUTS_FACADE,
  type CommissionPayoutsFacade,
  type CommissionPayoutsFailure,
  type CommissionRate,
  type CommissionRateMap,
  type CommissionRateReason,
  type ExclusiveBuyer,
  type OfferCommissionRate,
  type SellerOffers,
  type OwnCommissionPreview,
  type DeliverySource,
  type PaidLine,
  type PaidSellerOrder,
  type RefundedLine,
  type RefundedSellerOrder,
  type RefundedShipping,
  type RefundLossBearer,
  type SellerLostDisputeCount,
  type SellerLostDisputesFailure,
  type SellerCashback,
  type SellerCashbackReturn,
  type SellerOrderPayoutAnchor,
  type SellerOrderRelease,
  type SellerOrderReleaseFailure,
  type SellerOrderDelivered,
  type SellerPointsEntry,
} from './commission-payouts.facade';
export {
  COMMISSION_PAYOUTS_EVENTS,
  PayoutTermsChanged,
  LedgerRecorded,
  LEDGER_POSTING_CAUSES,
  MARKET_COMMISSION_DECISIONS,
  MarketCommissionDecided,
  CategoryDifferenceDecided,
  SellerSettingDecided,
  SellerOrderDisputed,
  SellerOrderDisputeReminded,
  SellerOrderDisputeDecided,
  SellerReinstatedHoldRemains,
} from '../domain/events';
export { SELLER_RATE_SETTING } from '../domain/seller-setting';
export {
  COMMISSION_PAYOUTS_MONTH_END_FACADE,
  type CommissionPayoutsMonthEndFacade,
  type MonthEndFailure,
  type MonthEndSellerBooks,
  type MonthEndChecks,
} from './month-end.contract';
