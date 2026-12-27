import { err } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import { marketDayOf } from '../domain/facts';
import { resolvePeriodRequest, type PeriodRefused, type ResolvedPeriod } from '../domain/period';
import type { ViewMarketplaceFinanceKpis } from '../application/use-cases/view-marketplace-finance-kpis.use-case';
import type { ViewMarketplaceTopCategories } from '../application/use-cases/view-marketplace-top-categories.use-case';
import type { ViewMarketplaceTopSellers } from '../application/use-cases/view-marketplace-top-sellers.use-case';
import type { ViewMarketplaceOperationsKpis } from '../application/use-cases/view-marketplace-operations-kpis.use-case';
import type { NetFiguresInput } from '../application/use-cases/view-seller-net-earnings.use-case';
import type { ViewMarketplaceNetRevenueBreakdown } from '../application/use-cases/view-marketplace-net-revenue-breakdown.use-case';
import type { ViewMarketplaceCommission } from '../application/use-cases/view-marketplace-commission.use-case';
import type { ViewSellerNetEarnings } from '../application/use-cases/view-seller-net-earnings.use-case';
import type { ViewMarketplaceOrderStatus } from '../application/use-cases/view-marketplace-order-status.use-case';
import type { ViewMarketplaceOrdersByState } from '../application/use-cases/view-marketplace-orders-by-state.use-case';
import type { ViewMarketplaceGuestSignUps } from '../application/use-cases/view-marketplace-guest-sign-ups.use-case';
import type { ViewMarketplaceReviews } from '../application/use-cases/view-marketplace-reviews.use-case';
import type { ViewMarketplaceMonthlyTarget } from '../application/use-cases/view-marketplace-monthly-target.use-case';
import type { ViewMarketplaceOnTimeRate } from '../application/use-cases/view-marketplace-on-time-rate.use-case';
import type { ViewMarketplaceActiveSellers } from '../application/use-cases/view-marketplace-active-sellers.use-case';
import type { ViewMarketplaceViewersWhoPaid } from '../application/use-cases/view-marketplace-viewers-who-paid.use-case';
import type { ViewMarketplaceTopCategory } from '../application/use-cases/view-marketplace-top-category.use-case';
import type { ViewMarketplaceDeliveryResult } from '../application/use-cases/view-marketplace-delivery-result.use-case';
import type { ViewMarketplacePaidOrders } from '../application/use-cases/view-marketplace-paid-orders.use-case';
import type { ViewMarketplaceShoppingFunnel } from '../application/use-cases/view-marketplace-shopping-funnel.use-case';
import type { ViewMarketplaceZeroResultSearches } from '../application/use-cases/view-marketplace-zero-result-searches.use-case';
import type { ViewMarketplaceCampaignLinkSales } from '../application/use-cases/view-marketplace-campaign-link-sales.use-case';
import type { ViewMarketplaceFriendReferrals } from '../application/use-cases/view-marketplace-friend-referrals.use-case';
import type { ViewMarketplacePointsProgram } from '../application/use-cases/view-marketplace-points-program.use-case';
import type { ViewMarketplaceShopReferrals } from '../application/use-cases/view-marketplace-shop-referrals.use-case';
import type { ViewMarketplaceCoupons } from '../application/use-cases/view-marketplace-coupons.use-case';
import type { ViewMarketplaceNewBuyers } from '../application/use-cases/view-marketplace-new-buyers.use-case';
import type { ViewMarketplaceRunningDiscounts } from '../application/use-cases/view-marketplace-running-discounts.use-case';
import type { ViewMarketplaceDiscountCost } from '../application/use-cases/view-marketplace-discount-cost.use-case';
import type { ViewMarketplaceAbandonedCarts } from '../application/use-cases/view-marketplace-abandoned-carts.use-case';
import type { ViewMarketplaceDeliveryCosts } from '../application/use-cases/view-marketplace-delivery-costs.use-case';
import type { ViewMarketplaceSellerOrders } from '../application/use-cases/view-marketplace-seller-orders.use-case';
import type { ViewMarketplaceSellerSales } from '../application/use-cases/view-marketplace-seller-sales.use-case';
import type { ViewMarketplaceSellerSignUps } from '../application/use-cases/view-marketplace-seller-sign-ups.use-case';
import type { ViewMarketplaceTodayOrders } from '../application/use-cases/view-marketplace-today-orders.use-case';
import type { ViewMarketplaceOwnTax } from '../application/use-cases/view-marketplace-own-tax.use-case';
import type { ViewMarketplaceTodaySales } from '../application/use-cases/view-marketplace-today-sales.use-case';
import type { KpiPeriodInput, PeriodRequest, ReportingKpiFacade } from '../contracts';

/** The one-figure reads of the "Analytics highlights" (analytics section, PR 1). */
export interface HighlightReads {
  readonly onTimeRate: ViewMarketplaceOnTimeRate;
  readonly activeSellers: ViewMarketplaceActiveSellers;
  readonly viewersWhoPaid: ViewMarketplaceViewersWhoPaid;
  readonly topCategory: ViewMarketplaceTopCategory;
  readonly deliveryResult: ViewMarketplaceDeliveryResult;
  readonly paidOrders: ViewMarketplacePaidOrders;
  readonly ownTax: ViewMarketplaceOwnTax;
}

/** The two reads of "Today so far" (dashboard v3, PR 2). */
export interface TodayReads {
  readonly sales: ViewMarketplaceTodaySales;
  readonly orders: ViewMarketplaceTodayOrders;
}

/** The bulk reads per seller of the seller map (ADR-0074). */
export interface PerSellerReads {
  readonly orders: ViewMarketplaceSellerOrders;
  readonly sales: ViewMarketplaceSellerSales;
}

/** The two reads of the net revenue figure (net revenue, PR 3.1). */
export interface NetRevenueReads {
  readonly breakdown: ViewMarketplaceNetRevenueBreakdown;
  readonly commission: ViewMarketplaceCommission;
}

/** The sections of Analytics > Marketing beside the discount cost (marketing plan PR 0.8). */
export interface MarketingSections {
  readonly newBuyers: ViewMarketplaceNewBuyers;
  readonly runningDiscounts: ViewMarketplaceRunningDiscounts;
  readonly coupons: ViewMarketplaceCoupons;
  readonly campaignLinkSales: ViewMarketplaceCampaignLinkSales;
  readonly friendReferrals: ViewMarketplaceFriendReferrals;
  readonly shopReferrals: ViewMarketplaceShopReferrals;
  readonly pointsProgram: ViewMarketplacePointsProgram;
}

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class ReportingKpiFacadeImplementation implements ReportingKpiFacade {
  constructor(
    private readonly operations: ViewMarketplaceOperationsKpis,
    private readonly finance: ViewMarketplaceFinanceKpis,
    private readonly topSellers: ViewMarketplaceTopSellers,
    private readonly topCategories: ViewMarketplaceTopCategories,
    private readonly netEarnings: ViewSellerNetEarnings,
    private readonly orderStatus: ViewMarketplaceOrderStatus,
    private readonly ordersByState: ViewMarketplaceOrdersByState,
    private readonly monthlyTarget: ViewMarketplaceMonthlyTarget,
    private readonly shoppingFunnel: ViewMarketplaceShoppingFunnel,
    private readonly reviews: ViewMarketplaceReviews,
    private readonly guestSignUps: ViewMarketplaceGuestSignUps,
    private readonly zeroResultSearches: ViewMarketplaceZeroResultSearches,
    private readonly discountCost: ViewMarketplaceDiscountCost,
    private readonly abandonedCarts: ViewMarketplaceAbandonedCarts,
    private readonly deliveryCosts: ViewMarketplaceDeliveryCosts,
    private readonly highlights: HighlightReads,
    private readonly netRevenueReads: NetRevenueReads,
    private readonly today: TodayReads,
    private readonly marketing: MarketingSections,
    private readonly perSeller: PerSellerReads,
    private readonly sellerSignUps: ViewMarketplaceSellerSignUps,
    private readonly days: {
      readonly zone: { zoneOf(market: MarketContext): string };
      readonly clock: Clock;
    },
  ) {}

  /** The period on the Market's today (zone from Market configuration); no data is read. */
  resolvePeriod(
    context: CallContext,
    period: PeriodRequest,
  ): Result<ResolvedPeriod, PeriodRefused> {
    const today = marketDayOf(this.days.clock.now(), this.days.zone.zoneOf(context.market));
    const resolved = resolvePeriodRequest(period, today);
    return resolved.ok ? resolved : err({ code: 'validation.failed', fields: resolved.error });
  }

  marketplaceSellerOrders(context: CallContext, input: KpiPeriodInput) {
    return this.perSeller.orders.execute(context, input);
  }

  marketplaceSellerSales(context: CallContext, input: KpiPeriodInput) {
    return this.perSeller.sales.execute(context, input);
  }

  marketplaceSellerSignUps(context: CallContext, input: KpiPeriodInput) {
    return this.sellerSignUps.execute(context, input);
  }

  marketplaceOrderStatus(context: CallContext, input: KpiPeriodInput) {
    return this.orderStatus.execute(context, input);
  }

  marketplaceOrdersByState(context: CallContext, input: KpiPeriodInput) {
    return this.ordersByState.execute(context, input);
  }

  marketplaceMonthlyTarget(context: CallContext) {
    return this.monthlyTarget.execute(context, {});
  }

  marketplaceShoppingFunnel(context: CallContext, input: KpiPeriodInput) {
    return this.shoppingFunnel.execute(context, input);
  }

  marketplaceReviews(context: CallContext) {
    return this.reviews.execute(context, {});
  }

  marketplaceGuestSignUps(context: CallContext) {
    return this.guestSignUps.execute(context, {});
  }

  marketplaceZeroResultSearches(context: CallContext, input: KpiPeriodInput) {
    return this.zeroResultSearches.execute(context, input);
  }

  marketplaceAbandonedCarts(context: CallContext, input: KpiPeriodInput) {
    return this.abandonedCarts.execute(context, input);
  }

  marketplaceDiscountCost(context: CallContext, input: KpiPeriodInput) {
    return this.discountCost.execute(context, input);
  }

  marketplaceNewBuyers(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.newBuyers.execute(context, input);
  }

  marketplaceRunningDiscounts(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.runningDiscounts.execute(context, input);
  }

  marketplaceCoupons(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.coupons.execute(context, input);
  }

  marketplaceCampaignLinkSales(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.campaignLinkSales.execute(context, input);
  }

  marketplaceFriendReferrals(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.friendReferrals.execute(context, input);
  }

  marketplaceShopReferrals(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.shopReferrals.execute(context, input);
  }

  marketplacePointsProgram(context: CallContext, input: KpiPeriodInput) {
    return this.marketing.pointsProgram.execute(context, input);
  }

  marketplaceDeliveryCosts(context: CallContext, input: KpiPeriodInput) {
    return this.deliveryCosts.execute(context, input);
  }

  marketplaceOperations(context: CallContext, input: KpiPeriodInput) {
    return this.operations.execute(context, input);
  }

  marketplaceFinance(context: CallContext, input: KpiPeriodInput) {
    return this.finance.execute(context, input);
  }

  marketplaceTopSellers(context: CallContext, input: KpiPeriodInput) {
    return this.topSellers.execute(context, input);
  }

  marketplaceTopCategories(context: CallContext, input: KpiPeriodInput) {
    return this.topCategories.execute(context, input);
  }

  marketplaceOnTimeRate(context: CallContext, input: KpiPeriodInput) {
    return this.highlights.onTimeRate.execute(context, input);
  }

  marketplaceActiveSellers(context: CallContext, input: KpiPeriodInput) {
    return this.highlights.activeSellers.execute(context, input);
  }

  marketplaceViewersWhoPaid(context: CallContext, input: KpiPeriodInput) {
    return this.highlights.viewersWhoPaid.execute(context, input);
  }

  marketplaceTopCategory(context: CallContext, input: KpiPeriodInput) {
    return this.highlights.topCategory.execute(context, input);
  }

  marketplaceDeliveryResult(context: CallContext, input: KpiPeriodInput) {
    return this.highlights.deliveryResult.execute(context, input);
  }

  marketplaceTodaySales(context: CallContext) {
    return this.today.sales.execute(context, {});
  }

  marketplaceTodayOrders(context: CallContext) {
    return this.today.orders.execute(context, {});
  }

  marketplacePaidOrders(context: CallContext, input: KpiPeriodInput) {
    return this.highlights.paidOrders.execute(context, input);
  }

  marketplaceOwnTax(
    context: CallContext,
    input: KpiPeriodInput & { readonly signal?: AbortSignal },
  ) {
    return this.highlights.ownTax.execute(context, input);
  }

  marketplaceNetRevenueBreakdown(context: CallContext, input: KpiPeriodInput) {
    return this.netRevenueReads.breakdown.execute(context, input);
  }

  marketplaceCommission(context: CallContext, input: KpiPeriodInput) {
    return this.netRevenueReads.commission.execute(context, input);
  }

  sellerNetEarnings(context: CallContext, input: NetFiguresInput) {
    return this.netEarnings.execute(context, input);
  }
}
