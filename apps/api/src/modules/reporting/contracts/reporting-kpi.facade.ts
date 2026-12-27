import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { FinanceAnswer } from '../application/use-cases/view-marketplace-finance-kpis.use-case';
import type { TopCategoriesAnswer } from '../application/use-cases/view-marketplace-top-categories.use-case';
import type { TopSellersAnswer } from '../application/use-cases/view-marketplace-top-sellers.use-case';
import type { OperationsAnswer } from '../application/use-cases/view-marketplace-operations-kpis.use-case';
import type {
  PeriodFieldRefusal,
  PeriodId,
  PeriodRefused,
  PeriodRequest,
  ResolvedPeriod,
} from '../domain/period';
import type { NetRevenueBreakdownAnswer } from '../application/use-cases/view-marketplace-net-revenue-breakdown.use-case';
import type { MarketplaceCommissionAnswer } from '../application/use-cases/view-marketplace-commission.use-case';
import type {
  NetFiguresFailure,
  NetFiguresInput,
  SellerNetEarningsAnswer,
} from '../application/use-cases/view-seller-net-earnings.use-case';
import type { OrdersByStateAnswer } from '../application/use-cases/view-marketplace-orders-by-state.use-case';
import type { ShoppingFunnelAnswer } from '../application/use-cases/view-marketplace-shopping-funnel.use-case';
import type { GuestSignUpsAnswer } from '../application/use-cases/view-marketplace-guest-sign-ups.use-case';
import type { MarketplaceReviewsAnswer } from '../application/use-cases/view-marketplace-reviews.use-case';
import type { ZeroResultSearchesAnswer } from '../application/use-cases/view-marketplace-zero-result-searches.use-case';
import type { DiscountCostAnswer } from '../application/use-cases/view-marketplace-discount-cost.use-case';
import type { CampaignLinkSalesAnswer } from '../application/use-cases/view-marketplace-campaign-link-sales.use-case';
import type { FriendReferralsAnswer } from '../application/use-cases/view-marketplace-friend-referrals.use-case';
import type { PointsProgramAnswer } from '../application/use-cases/view-marketplace-points-program.use-case';
import type { ShopReferralsAnswer } from '../application/use-cases/view-marketplace-shop-referrals.use-case';
import type { CouponsAnswer } from '../application/use-cases/view-marketplace-coupons.use-case';
import type { NewBuyersAnswer } from '../application/use-cases/view-marketplace-new-buyers.use-case';
import type { RunningDiscountsAnswer } from '../application/use-cases/view-marketplace-running-discounts.use-case';
import type { DeliveryCostsAnswer } from '../application/use-cases/view-marketplace-delivery-costs.use-case';
import type { AbandonedCartsAnswer } from '../application/use-cases/view-marketplace-abandoned-carts.use-case';
import type { OrderStatusAnswer } from '../application/use-cases/view-marketplace-order-status.use-case';
import type { MonthlyTargetAnswer } from '../application/use-cases/view-marketplace-monthly-target.use-case';
import type { OnTimeRateAnswer } from '../application/use-cases/view-marketplace-on-time-rate.use-case';
import type { SellerOrdersAnswer } from '../application/use-cases/view-marketplace-seller-orders.use-case';
import type { SellerSalesAnswer } from '../application/use-cases/view-marketplace-seller-sales.use-case';
import type { SellerSignUpsAnswer } from '../application/use-cases/view-marketplace-seller-sign-ups.use-case';
import type { ActiveSellersAnswer } from '../application/use-cases/view-marketplace-active-sellers.use-case';
import type { ViewersWhoPaidAnswer } from '../application/use-cases/view-marketplace-viewers-who-paid.use-case';
import type { TopCategoryAnswer } from '../application/use-cases/view-marketplace-top-category.use-case';
import type { OwnTaxAnswer } from '../application/use-cases/view-marketplace-own-tax.use-case';
import type { DeliveryResultAnswer } from '../application/use-cases/view-marketplace-delivery-result.use-case';
import type { PaidOrdersAnswer } from '../application/use-cases/view-marketplace-paid-orders.use-case';
import type { TodayOrdersAnswer } from '../application/use-cases/view-marketplace-today-orders.use-case';
import type { TodaySalesAnswer } from '../application/use-cases/view-marketplace-today-sales.use-case';

export type {
  FinanceKpis,
  OperationsKpis,
  OtherCategories,
  TopCategoryRow,
  TopSellerRow,
} from '../domain/admin-kpi';
export type {
  FinanceAnswer,
  OperationsAnswer,
  PeriodFieldRefusal,
  PeriodId,
  PeriodRefused,
  PeriodRequest,
  ResolvedPeriod,
  TopCategoriesAnswer,
  TopSellersAnswer,
};
export {
  MAX_RANGE_DAYS,
  MAX_RANGE_MONTHS,
  PERIOD_IDS,
  isPeriodId,
  parsePeriodQuery,
} from '../domain/period';

/** Why a KPI read refused: access, or a custom range that ends after the Market's today. */
export type KpiFailure = AccessDenied | PeriodRefused;

/** The input of every marketplace KPI read: a preset or a custom range (`parsePeriodQuery`). */
export interface KpiPeriodInput {
  readonly period: PeriodRequest;
}
export type { DayRange } from '../domain/period';
export type {
  LedgerBackfillState,
  LedgerMatchDay,
  LedgerReadiness,
  LedgerReadinessReason,
  SellerNetEarnings,
} from '../domain/ledger';
export { READINESS_DAYS, READINESS_MIN_MATCHED_SELLER_ORDERS } from '../domain/ledger';
export type { NetFiguresFailure, NetFiguresInput, SellerNetEarningsAnswer };
export type {
  MarketplaceReviewsAnswer,
  MonthlyTargetAnswer,
  OrderStatusAnswer,
  OrdersByStateAnswer,
  ShoppingFunnelAnswer,
};
export type { GuestSignUpsAnswer };
export type { GuestSignUpResult, SignUpResultGroup } from '../domain/guest-sign-ups';
export type { MarketReviews } from '../domain/reviews';
export type { ZeroResultSearchesAnswer };
export type { ZeroResultQuery, ZeroResultSearches } from '../domain/zero-result-searches';
export type { FunnelStep, ShoppingFunnel } from '../domain/engagement';
export type { NetRevenueBreakdownAnswer, MarketplaceCommissionAnswer };
export type { RangeNetRevenue } from '../application/use-cases/view-marketplace-net-revenue-breakdown.use-case';
export type { NetRevenuePart, RangeCommission } from '../domain/net-revenue-figure';
export { NET_REVENUE_PARTS } from '../domain/net-revenue-figure';
export type { DiscountCostAnswer };
export type { CampaignLinkSalesAnswer, CouponsAnswer, NewBuyersAnswer, RunningDiscountsAnswer };
export type { FriendReferralsAnswer, PointsProgramAnswer, ShopReferralsAnswer };
export type { AbandonedCartsAnswer };
export type { DeliveryCostsAnswer };
export type { SellerSignUpsAnswer };
export { SELLER_SIGN_UP_STAGES } from '../domain/seller-sign-ups';
export type {
  SellerSignUpFunnel,
  SellerSignUpStage,
  SellerSignUpStageFigures,
} from '../domain/seller-sign-ups';
export type {
  OnTimeRateAnswer,
  ActiveSellersAnswer,
  ViewersWhoPaidAnswer,
  TopCategoryAnswer,
  DeliveryResultAnswer,
  OwnTaxAnswer,
  PaidOrdersAnswer,
  SellerOrdersAnswer,
  SellerSalesAnswer,
  TodayOrdersAnswer,
  TodaySalesAnswer,
};
export { MIN_COUNT_BASE, rateDelta } from '../domain/admin-kpi';
export type { Delta } from '../domain/period';
export type { AbandonedCarts } from '../domain/abandoned-carts';
export type { BoughtAgain, FirstOrderEffect, NewBuyers } from '../domain/new-buyers';
export type { RunningFigures } from '../domain/running-discounts';
export type { CampaignLinkSales, LinkSalesRow } from '../domain/campaign-link-sales';
export type { FriendReferrals, RewardsGiven, ShopReferrals } from '../domain/referrals';
export type { PointsProgram } from '../domain/points-program';
export type { CouponUse } from '../domain/coupons';
export type {
  CostKind,
  DiscountCost,
  DiscountKind,
  DiscountKindCost,
} from '../domain/discount-cost';
export type { CalendarMonth, MonthEndForecast, MonthForecast } from '../domain/month-forecast';
export { MIN_FORECAST_DAYS } from '../domain/month-forecast';
export type { OrdersByState, StateShare } from '../domain/orders-by-state';
export type { OrderStatusCounts, SameDayShare } from '../domain/admin-health';
export type { InstantWindow } from '../domain/period';
export type { TodayFigure, TodayWindow } from '../domain/today-so-far';

/**
 * The marketplace KPIs of the admin dashboard (dashboards upgrade, phase 5). Each method runs one
 * use case with the caller's `CallContext` unchanged, so its owner checks its own key: the
 * operations read needs `ordering.order.view`, the finance read `commission-payouts.settlement.view`.
 * Not exposed over HTTP; the dashboard module composes them. A custom range that ends after the
 * Market's today is `validation.failed` (dashboards v2, PR 5).
 */
export interface ReportingKpiFacade {
  /**
   * The Market days of a period on the Market's today (no data is read, so no key): what the
   * dashboard checks before it asks any section, so a range that ends in the future is one 400.
   */
  resolvePeriod(context: CallContext, period: PeriodRequest): Result<ResolvedPeriod, PeriodRefused>;

  marketplaceOperations(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<OperationsAnswer, KpiFailure>>;

  marketplaceFinance(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<FinanceAnswer, KpiFailure>>;

  /**
   * The seller orders paid in the period, by where they stand now (one bucket each), and the
   * same-day share (paid with the `same_day` method ÷ paid; `not-enough-data` below 5 paid,
   * `not-available` while a paid one has no method recorded yet). Counts only: key
   * `ordering.order.view`, platform admin only.
   */
  marketplaceOrderStatus(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<OrderStatusAnswer, KpiFailure>>;

  /**
   * The seller orders paid in the period by the state they were delivered to (a pickup counts in
   * the store's state), with `unknown` for those with no state recorded and `other` beyond the
   * eight biggest; `not-enough-data` below five paid orders. Counts only: key
   * `ordering.order.view`, platform admin only.
   */
  marketplaceOrdersByState(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<OrdersByStateAnswer, KpiFailure>>;

  /**
   * The current calendar month of the Market against its monthly revenue target: GMV with tax to
   * date, the whole month before, the month-end forecast (an estimate; `not-enough-data` on the
   * first three days) and the pace. Not tied to the dashboard period. Keys
   * `commission-payouts.settlement.view` and `settings.monthly-revenue-target.view`, platform
   * admin only.
   */
  marketplaceMonthlyTarget(
    context: CallContext,
  ): Promise<Result<MonthlyTargetAnswer, AccessDenied>>;

  /**
   * The shopping funnel of the period against the period before (dashboards v2, phase 2), from the
   * nightly daily counts: signed-in customers with personalization on who viewed a product, added
   * to the cart, placed an order and paid, each within the step before, summed over the days
   * (customer-days). `not-enough-data` below 20 viewers; a step under five is hidden. Counts only:
   * key `ordering.order.view`, platform admin only.
   */
  marketplaceShoppingFunnel(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<ShoppingFunnelAnswer, KpiFailure>>;

  /**
   * The seller sign-up funnel (seller sign-up 4.2): the sign-ups with an emailed code started in the
   * period's Market days, as they stand now, from the first code to the first sale, each stage within
   * the one before, with the median time between them. A share or a median of fewer than five is null.
   * Counts only: keys `sellers.seller.view` and `identity.seller-access.view`, platform admin only.
   */
  marketplaceSellerSignUps(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<SellerSignUpsAnswer, KpiFailure>>;

  /**
   * The reviews the Market published in the last 30 Market days against the 30 before (dashboards
   * v2, phase 2), counted live by the reviews module: how many, the average, how many of each
   * rating and the share of 1 and 2 stars. Always 30 days, whatever period the page shows. `off`
   * while reviews are off in the Market; `not-enough-data` below 5 reviews. Counts only: key
   * `reviews.settings.view`, platform admin only.
   */
  marketplaceReviews(context: CallContext): Promise<Result<MarketplaceReviewsAnswer, KpiFailure>>;

  /**
   * The guest sign-up form's comparison test over the last 12 full weeks that are counted (guest
   * sign-up PR 3.1b): of the guests shown the form and of those not shown it, how many made an
   * account and how many of them paid a first order within 30 days. A group under five is hidden.
   * Never a winner. Keys `ordering.order.view` and `storefront.popup.read`, platform admin only.
   */
  marketplaceGuestSignUps(context: CallContext): Promise<Result<GuestSignUpsAnswer, AccessDenied>>;

  /**
   * The top ten texts the storefront search found nothing for in the period (dashboards v2, phase
   * 2), from the nightly rows: each a text at least ten distinct signed-in customers searched on a
   * day it found nothing, with its searches summed over those days. `not-enough-data` when none
   * qualifies. Texts and counts only, never a person: key `catalog.product.view`, platform admin
   * only.
   */
  marketplaceZeroResultSearches(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<ZeroResultSearchesAnswer, KpiFailure>>;

  /**
   * The discount cost of the period against the period before (dashboards v2, phase 2): the
   * discounts of the orders paid in its Market days that still stand, Mondapac's and the sellers'
   * shares, by kind, and what those orders gave back since; with the commission not taken for shop
   * referrals and the store credit given for points. `not-enough-data` below five discounted orders;
   * without any, below five such commission orders, or without those too below five credits. Keys
   * `commission-payouts.settlement.view` and `promotions.promotion.manage`, platform admin only.
   */
  marketplaceDiscountCost(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<DiscountCostAnswer, KpiFailure>>;

  /**
   * The buyers whose first order was paid in the period (marketing plan PR 0.8): first against
   * repeat seller orders, how many of an earlier group bought again within 30 days, and what the
   * Market's first-order discount did. The keys of {@link marketplaceDiscountCost}, platform admin
   * only.
   */
  marketplaceNewBuyers(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<NewBuyersAnswer, KpiFailure>>;

  /**
   * How many discounts run now, and the five of them that sold the most in the period, with their
   * budget and end (marketing plan PR 0.8). The same keys.
   */
  marketplaceRunningDiscounts(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<RunningDiscountsAnswer, KpiFailure>>;

  /**
   * How codes and coupons did in the period, what of them can be used now, and what apology coupons
   * took (marketing plan PR 1.6). The same keys; the apologies also need
   * `promotions.promotion.view`. `off` when there is nothing to show.
   */
  marketplaceCoupons(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<CouponsAnswer, KpiFailure>>;

  /**
   * What campaign links, partner codes and friends' invites brought in the period, each order once
   * (marketing plan PR 4.5). The same keys and `marketing.campaign.view`. `off` in a Market without
   * marketing.
   */
  marketplaceCampaignLinkSales(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<CampaignLinkSalesAnswer, KpiFailure>>;

  /**
   * How friends invited by buyers did (marketing plan PR 3.10). The same keys as the coupons and
   * `promotions.referral.view`.
   */
  marketplaceFriendReferrals(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<FriendReferralsAnswer, KpiFailure>>;

  /** How shops referred by shops did. The same two keys and `marketing.seller-referral.view`. */
  marketplaceShopReferrals(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<ShopReferralsAnswer, KpiFailure>>;

  /**
   * How the points program did (marketing plan PR 6.9). The same two keys and `loyalty.program.view`.
   */
  marketplacePointsProgram(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<PointsProgramAnswer, KpiFailure>>;

  /**
   * The delivery costs of the period against the period before (delivery cost report, PR 1.4): the
   * totals of the courier deliveries of the orders paid in its Market days whose cost can be told,
   * how many are not in them yet, and whether the older deliveries are all in. Key
   * `reporting.delivery-report.view` (protected), platform admin only.
   */
  marketplaceDeliveryCosts(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<DeliveryCostsAnswer, KpiFailure>>;

  /**
   * Abandoned carts (dashboards v2, phase 2) on the period's latest nightly snapshot day against
   * the latest day of the period before: active carts with lines, no order mark and no change for
   * 24 hours at the day's end, and their approximate value (prices when added). `not-enough-data`
   * below five carts. Counts only: key `ordering.order.view`, platform admin only.
   */
  marketplaceAbandonedCarts(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<AbandonedCartsAnswer, KpiFailure>>;

  /** The five sellers with the most goods sold in the period (money: the finance key). */
  marketplaceTopSellers(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<TopSellersAnswer, KpiFailure>>;

  /**
   * The five categories with the most goods sold in the period, each beside its own sales in the
   * period before, and every other category together (money: the finance key).
   */
  marketplaceTopCategories(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<TopCategoriesAnswer, KpiFailure>>;

  // The dashboard's "Analytics highlights" (analytics section, PR 1): one figure and the one
  // before it, equal to its full card, platform admin only.

  /** The on-time shipping rate alone, for the Orders highlight. Key `ordering.order.view`. */
  marketplaceOnTimeRate(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<OnTimeRateAnswer, KpiFailure>>;

  /** How many sellers had a paid order, now and before. Key `ordering.order.view`. */
  marketplaceActiveSellers(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<ActiveSellersAnswer, KpiFailure>>;

  /** The share of the viewers who paid, with the funnel's minimums. Key `ordering.order.view`. */
  marketplaceViewersWhoPaid(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<ViewersWhoPaidAnswer, KpiFailure>>;

  /** The best-selling category and its share of sales. Key `commission-payouts.settlement.view`. */
  marketplaceTopCategory(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<TopCategoryAnswer, KpiFailure>>;

  /** The delivery result alone. Key `reporting.delivery-report.view` (protected). */
  marketplaceDeliveryResult(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<DeliveryResultAnswer, KpiFailure>>;

  /** The paid seller orders, now and before, with their instants. Key `ordering.order.view`. */
  marketplacePaidOrders(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<PaidOrdersAnswer, KpiFailure>>;

  /** Mondapac's own tax, as Analytics > Tax says it. Key `reporting.tax-report.view` (protected). */
  marketplaceOwnTax(
    context: CallContext,
    input: KpiPeriodInput & { readonly signal?: AbortSignal },
  ): Promise<Result<OwnTaxAnswer, KpiFailure>>;

  // The dashboard's "Today so far" (dashboard v3, PR 2): the Market's day up to now against the same
  // weekday last week up to the same local time; no percentage below five paid seller orders on
  // either side. Not `period=today`, which compares with the whole of yesterday.

  /** Goods sold today, the amount of the GMV card. Key `commission-payouts.settlement.view`. */
  marketplaceTodaySales(context: CallContext): Promise<Result<TodaySalesAnswer, AccessDenied>>;

  /** Seller orders paid today and first-time buyers. Key `ordering.order.view`. */
  marketplaceTodayOrders(context: CallContext): Promise<Result<TodayOrdersAnswer, AccessDenied>>;

  /**
   * Mondapac's net revenue of the orders paid in the period and of the period before (net revenue,
   * PR 3.1), before GST on Mondapac's own fees and costs: the seven parts, their total, the take rate
   * over the GMV of the counted orders, how many orders count and why the others do not, the credits
   * given without an order, and how many delivery costs are estimates. `withheld`, with its reason
   * and no amount, until all histories of the Market are loaded and its ledger is ready, and while
   * under 80% of the orders or of their GMV counts. Keys `commission-payouts.settlement.view`,
   * `reporting.delivery-report.view` and `promotions.promotion.manage`, all three: without one
   * nothing is answered. Platform admin only.
   */
  marketplaceNetRevenueBreakdown(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<NetRevenueBreakdownAnswer, KpiFailure>>;

  /**
   * The commission alone of the same periods, after what refunds gave back, withheld for the same
   * reasons; what a viewer without all three keys above may see. Of every order whose commission is
   * known, so it can differ from the breakdown's row. Key `commission-payouts.settlement.view`,
   * platform admin only.
   */
  marketplaceCommission(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<MarketplaceCommissionAnswer, KpiFailure>>;

  /**
   * The paid orders of every seller in the period (seller map, ADR-0074 decision 6), without a
   * limit. Key `ordering.order.view`, platform admin only.
   */
  marketplaceSellerOrders(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<SellerOrdersAnswer, KpiFailure>>;

  /**
   * The GMV of every seller in the period, without a limit; the caller answers no seller's own
   * figure and keeps the small-group rule of ADR-0074 decision 7. Key
   * `commission-payouts.settlement.view`, platform admin only.
   */
  marketplaceSellerSales(
    context: CallContext,
    input: KpiPeriodInput,
  ): Promise<Result<SellerSalesAnswer, KpiFailure>>;

  /**
   * The session seller's own net earnings of a range of Market days, without GST; null until the
   * Market's ledger is ready. Key `commission-payouts.earnings.view`, the session's seller only.
   */
  sellerNetEarnings(
    context: CallContext,
    input: NetFiguresInput,
  ): Promise<Result<SellerNetEarningsAnswer, NetFiguresFailure>>;
}

/** Nest token of the {@link ReportingKpiFacade}, provided and exported by `ReportingModule`. */
export const REPORTING_KPI_FACADE = Symbol('REPORTING_KPI_FACADE');
