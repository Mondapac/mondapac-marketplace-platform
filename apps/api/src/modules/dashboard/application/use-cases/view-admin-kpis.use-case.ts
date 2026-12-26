import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { CommissionPayoutsWorkQueueFacade } from '../../../commission-payouts';
import type { CertificationWorkQueueFacade } from '../../../certification';
import type { SearchSupplyFacade } from '../../../search';
import { ORDERING_ORDER_VIEW, type OrderingWorkQueueFacade } from '../../../ordering';
import type { Id } from '@mondapac/shared-kernel';
import type { CatalogIndexFacade, CatalogWorkQueueFacade } from '../../../catalog';
import {
  readAdminStoreNames,
  type SellersFacade,
  type SellersWorkQueueFacade,
} from '../../../sellers';
import type {
  CampaignLinkSalesAnswer,
  CouponsAnswer,
  DeliveryCostsAnswer,
  DiscountCostAnswer,
  FinanceAnswer,
  FriendReferralsAnswer,
  GuestSignUpsAnswer,
  KpiFailure,
  MarketplaceCommissionAnswer,
  MonthlyTargetAnswer,
  NetRevenueBreakdownAnswer,
  NewBuyersAnswer,
  OperationsAnswer,
  OrderStatusAnswer,
  MarketplaceReviewsAnswer,
  OrdersByStateAnswer,
  PeriodId,
  PeriodRefused,
  PeriodRequest,
  ReportingKpiFacade,
  RunningDiscountsAnswer,
  SellerSignUpsAnswer,
  PointsProgramAnswer,
  ShopReferralsAnswer,
  ShoppingFunnelAnswer,
  ZeroResultSearchesAnswer,
  AbandonedCartsAnswer,
  TopCategoriesAnswer,
  TopSellersAnswer,
} from '../../../reporting';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../../platform/work-queue/work-queue-count';
import {
  ADMIN_KPI_SECTION_KEYS,
  isReadOnlyByName,
  type AdminKpiSectionName,
} from '../admin-kpi-sections';
import {
  readAnalyticsHighlights,
  readCategoryNames,
  type AnalyticsHighlights,
} from '../analytics-highlights';
import { nameOf, rateBp, section, sectionWithSignal, type KpiSection } from '../kpi-section';
import type { ViewerPermissions } from '../ports/viewer-permissions';

export { ADMIN_KPI_SECTIONS, parseSectionsQuery } from '../admin-kpi-sections';
export type { AnalyticsHighlights } from '../analytics-highlights';
export { rateBp, type KpiSection } from '../kpi-section';

/** How long one KPI read may take before its section answers `error` (design section 6). */
export const KPI_TIMEOUT_MS = 1_500;

/** One row of the top-sellers table, with the seller's public store name (null: not known). */
export interface NamedTopSeller {
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly gmvWithTax: bigint;
  readonly ordersPaid: number;
  readonly onTimeRateBp: number | null;
  readonly refundRateBp: number | null;
}

export interface NamedTopSellers {
  readonly period: TopSellersAnswer['period'];
  readonly currency: string;
  readonly rows: readonly NamedTopSeller[];
}

/** One row of the top-categories list, with the category's name (null: not known). */
export interface NamedTopCategory {
  readonly categoryId: string;
  readonly name: string | null;
  readonly salesWithTax: bigint;
  readonly previousSalesWithTax: bigint;
  readonly orders: number;
}

export interface NamedTopCategories {
  readonly period: TopCategoriesAnswer['period'];
  readonly currency: string;
  readonly rows: readonly NamedTopCategory[];
  readonly other: TopCategoriesAnswer['other'];
}

/** A count the health card shows: its number, or `error` when its owner failed or was slow. */
export type HealthCount =
  { readonly status: 'ok'; readonly count: number } | { readonly status: 'error' };

/** A number of the supply and health card: its values, or `error` when its owner failed or was slow. */
export type HealthMetric<T> = ({ readonly status: 'ok' } & T) | { readonly status: 'error' };

/**
 * The live listings (search's read model: published, listed, the seller may sell) and how many of
 * them have no sell unit in stock. `outOfStockRateBp` is out of stock ÷ active, basis points; null
 * with no active listing.
 */
export type ListingsHealth = HealthMetric<{
  readonly active: number;
  readonly outOfStock: number;
  readonly outOfStockRateBp: number | null;
}>;

/**
 * The active payout holds. `amount` is what the holds keep from sellers: no module records it per
 * hold today (`not-recorded`), so it is never shown as 0.
 */
export type PayoutHoldsHealth = HealthMetric<{
  readonly count: number;
  readonly amount: { readonly status: 'not-available'; readonly reason: 'not-recorded' };
}>;

/**
 * The dispute rate of the period: chargebacks opened in the period's Market days (Stripe
 * inquiries left out) ÷ seller orders paid in the same days, basis points; null with none paid.
 */
export type DisputeRateHealth = HealthMetric<{
  readonly disputes: number;
  readonly paidSellerOrders: number;
  readonly rateBp: number | null;
}>;

/**
 * The marketplace health numbers: the owners' counts, each under its owner's key. A metric the
 * viewer holds no key for is null; the others still answer.
 */
export interface MarketHealth {
  /** Offer certification tags still active after their certificate lapsed (an incident). */
  readonly uncertifiedListings: HealthCount | null;
  /** Sellers in the health queue. */
  readonly sellersAtRisk: HealthCount | null;
  /** Key `catalog.product.view` (search's `count-live-listings`). */
  readonly listings: ListingsHealth | null;
  /** Approved seller certificates expiring in the next 30 Market days; key `certification.seller-certificate.view`. */
  readonly certificatesExpiring: HealthMetric<{
    readonly count: number;
    readonly withinDays: number;
  }> | null;
  /** Key `commission-payouts.settlement.view`. */
  readonly payoutsOnHold: PayoutHoldsHealth | null;
  /** Keys `commission-payouts.dispute.view` and `ordering.order.view` (its denominator). */
  readonly disputeRate: DisputeRateHealth | null;
}

export interface AdminKpisInput {
  readonly period: PeriodRequest;
  /**
   * Only these sections are read, the others answer null; absent or null: every section but the
   * highlights, the net revenue, the commission and the guest and seller sign-ups, read only by
   * name.
   */
  readonly sections?: ReadonlySet<AdminKpiSectionName> | null;
}

/** A section is null when the viewer lacks one of its keys, or when `sections` left it out. */
export interface AdminKpisAnswer {
  readonly generatedAt: Temporal.Instant;
  /** The preset asked for, or `custom` for a range of the admin's choice. */
  readonly period: PeriodId | 'custom';
  /** Null when the viewer does not hold `ordering.order.view` (the section is left out). */
  readonly operations: KpiSection<OperationsAnswer> | null;
  /** Null when the viewer does not hold `commission-payouts.settlement.view`. */
  readonly finance: KpiSection<FinanceAnswer> | null;
  /** Seller orders paid in the period by where they stand now; null without `ordering.order.view`. */
  readonly ordersByStatus: KpiSection<OrderStatusAnswer> | null;
  /** Seller orders paid in the period by delivery state; null without `ordering.order.view`. */
  readonly ordersByState: KpiSection<OrdersByStateAnswer> | null;
  /**
   * The current month against the Market's monthly revenue target, with the month-end forecast;
   * not tied to the period. Null without `commission-payouts.settlement.view` and
   * `settings.monthly-revenue-target.view`.
   */
  readonly marketTarget: KpiSection<MonthlyTargetAnswer> | null;
  /**
   * The shopping funnel of the period (signed-in customers with personalization on, daily counts
   * summed); null without `ordering.order.view`.
   */
  readonly shoppingFunnel: KpiSection<ShoppingFunnelAnswer> | null;
  /**
   * The reviews published in the last 30 Market days (always 30, whatever the period) against the
   * 30 before; null without `reviews.settings.view`.
   */
  readonly reviews: KpiSection<MarketplaceReviewsAnswer> | null;
  /**
   * The comparison test of the guest sign-up form over its own 12 weeks; null unless asked for by
   * name and without both `ordering.order.view` and `storefront.popup.read`.
   */
  readonly guestSignUps: KpiSection<GuestSignUpsAnswer> | null;
  /**
   * The top texts the storefront search found nothing for in the period (each searched by at least
   * ten distinct signed-in customers on a day); null without `catalog.product.view`.
   */
  readonly zeroResultSearches: KpiSection<ZeroResultSearchesAnswer> | null;
  /**
   * Abandoned carts on the period's latest nightly snapshot (a count and an approximate value);
   * null without `ordering.order.view`.
   */
  readonly abandonedCarts: KpiSection<AbandonedCartsAnswer> | null;
  /**
   * The discount cost of the period (Mondapac's and the sellers' shares, by kind); null without
   * both `commission-payouts.settlement.view` and `promotions.promotion.manage` (promotion spend).
   */
  readonly discountCost: KpiSection<DiscountCostAnswer> | null;
  /**
   * The new buyers of the period and how many of an earlier group bought again; null without both
   * keys of {@link discountCost}, for it tells what the first-order discount cost.
   */
  readonly newBuyers: KpiSection<NewBuyersAnswer> | null;
  /** The discounts running now, by their sales of the period; null without the same two keys. */
  readonly runningDiscounts: KpiSection<RunningDiscountsAnswer> | null;
  /** How codes and coupons did (marketing plan PR 1.6); null without the same two keys. */
  readonly coupons: KpiSection<CouponsAnswer> | null;
  /**
   * What campaign links, partner codes and friends' invites brought (marketing plan PR 4.5); null
   * without the same two keys and `marketing.campaign.view`.
   */
  readonly campaignLinkSales: KpiSection<CampaignLinkSalesAnswer> | null;
  /**
   * How friends invited by buyers did (marketing plan PR 3.10); null without the same two keys and
   * `promotions.referral.view`.
   */
  readonly friendReferrals: KpiSection<FriendReferralsAnswer> | null;
  /** How shops referred by shops did; null without the two and `marketing.seller-referral.view`. */
  readonly shopReferrals: KpiSection<ShopReferralsAnswer> | null;
  /**
   * How the points program did (marketing plan PR 6.9); null unless asked for by name and without the
   * two keys and `loyalty.program.view`.
   */
  readonly pointsProgram: KpiSection<PointsProgramAnswer> | null;
  /**
   * What the period's courier deliveries brought in and cost (the delivery cost report's totals);
   * null without `reporting.delivery-report.view`, which the Viewer role does not hold.
   */
  readonly deliveryCosts: KpiSection<DeliveryCostsAnswer> | null;
  /**
   * Mondapac's net revenue of the period with its seven parts; null unless asked for by name and
   * without all three of `commission-payouts.settlement.view`, `reporting.delivery-report.view` and
   * `promotions.promotion.manage`.
   */
  readonly netRevenue: KpiSection<NetRevenueBreakdownAnswer> | null;
  /**
   * The commission of the period alone; null unless asked for by name and without
   * `commission-payouts.settlement.view`.
   */
  readonly commission: KpiSection<MarketplaceCommissionAnswer> | null;
  /**
   * The open deliveries whose replacement courier costs more than the cap, now, whatever the
   * period. Null without the delivery costs or `ordering.order.view`.
   */
  readonly deliveryCostsToCheck: HealthCount | null;
  /**
   * How far the sellers got who signed up in the period; null unless asked for by name and without
   * `sellers.seller.view` and `identity.seller-access.view`.
   */
  readonly sellerSignUps: KpiSection<SellerSignUpsAnswer> | null;
  /** Null without `commission-payouts.settlement.view` (it shows each seller's money). */
  readonly topSellers: KpiSection<NamedTopSellers> | null;
  /** Null without `commission-payouts.settlement.view` (it shows money). */
  readonly topCategories: KpiSection<NamedTopCategories> | null;
  /** Null when the viewer holds none of the keys of its numbers ({@link MarketHealth}). */
  readonly health: MarketHealth | null;
  /** Null unless a highlight was asked for by name and the viewer holds the keys of its figure. */
  readonly highlights: AnalyticsHighlights | null;
}

export interface AdminKpisDependencies {
  readonly viewer: ViewerPermissions;
  readonly reporting: ReportingKpiFacade;
  readonly sellers: Pick<SellersFacade, 'adminSellerNames' | 'sellerSummaries'>;
  readonly catalog: Pick<CatalogIndexFacade, 'categoryTree'>;
  readonly queues: {
    readonly catalog: Pick<CatalogWorkQueueFacade, 'claimsWithoutCertificate'>;
    readonly sellers: Pick<SellersWorkQueueFacade, 'unhealthySellers'>;
    readonly certification: Pick<CertificationWorkQueueFacade, 'expiringCertificates'>;
    readonly commissionPayouts: Pick<
      CommissionPayoutsWorkQueueFacade,
      'payoutHolds' | 'disputesOpened'
    >;
    readonly search: Pick<SearchSupplyFacade, 'liveListings'>;
    readonly ordering: Pick<OrderingWorkQueueFacade, 'costOverCap'>;
  };
  readonly clock: Clock;
  /** {@link KPI_TIMEOUT_MS} outside tests. */
  readonly timeoutMs: number;
}

const logger = new Logger('AdminKpis');

/**
 * `GET dashboard/admin/kpis` (dashboards upgrade, phase 5; dashboards v2 PR 6): the admin KPI
 * strip and trend, orders by status, net revenue, the supply and health numbers and the month against the
 * Market's monthly revenue target (dashboards v2 phase 2). Rule
 * `own-resources` and a platform admin acting as themselves, like the work queue. Each section is
 * read only when it is asked for (`sections`, analytics section PR 1; left out, every one but those
 * read only by name) and
 * the viewer holds its keys ({@link ADMIN_KPI_SECTION_KEYS}), and its owner checks the key again. Nothing is cached here.
 */
export class ViewAdminKpis extends UseCase<
  AdminKpisInput,
  AdminKpisAnswer,
  AccessDenied | PeriodRefused
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-admin-kpis',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminKpisDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { period, sections = null }: AdminKpisInput,
  ): Promise<Result<AdminKpisAnswer, AccessDenied | PeriodRefused>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const viewer = await this.deps.viewer.describe(context);
    if (!viewer.ok) return err(viewer.error);
    if (viewer.value.population !== 'admin') return err({ code: 'access.denied' });
    // A custom range that ends after the Market's today is one 400, not a section error each. A
    // range checked now stays valid for the sections: today only moves forward.
    const checked = this.deps.reporting.resolvePeriod(context, period);
    if (!checked.ok) return checked;
    const input = { period };
    const held = new Set<string>(viewer.value.permissionKeys);
    const may = (name: AdminKpiSectionName) =>
      (sections === null ? !isReadOnlyByName(name) : sections.has(name)) &&
      ADMIN_KPI_SECTION_KEYS[name].every((key) => held.has(key));
    const { reporting, timeoutMs } = this.deps;
    const ask = <T>(
      name: AdminKpiSectionName,
      read: () => Promise<Result<T, KpiFailure>>,
    ): Promise<KpiSection<T> | null> =>
      may(name) ? section(name, timeoutMs, read) : Promise.resolve(null);
    // Read once: the orders card shows it, and the dispute rate divides by its paid count. Read for
    // the rate alone, it stays out of the answer.
    const statusRead: Promise<KpiSection<OrderStatusAnswer> | null> =
      may('orders-by-status') || may('dispute-rate')
        ? section('orders-by-status', timeoutMs, () =>
            reporting.marketplaceOrderStatus(context, input),
          )
        : Promise.resolve(null);
    const [
      operations,
      finance,
      topSellers,
      topCategories,
      health,
      orders,
      ordersByState,
      marketTarget,
      shoppingFunnel,
      reviews,
      guestSignUps,
      zeroResultSearches,
      discountCost,
      newBuyers,
      runningDiscounts,
      coupons,
      campaignLinkSales,
      friendReferrals,
      shopReferrals,
      pointsProgram,
      abandonedCarts,
      deliveryCosts,
      deliveryCostsToCheck,
      netRevenue,
      commission,
      sellerSignUps,
      highlights,
    ] = await Promise.all([
      ask('operations', () => reporting.marketplaceOperations(context, input)),
      ask('finance', () => reporting.marketplaceFinance(context, input)),
      ask('top-sellers', () => this.namedTopSellers(context, input)),
      ask('top-categories', () => this.namedTopCategories(context, input)),
      this.marketHealth(context, may, statusRead),
      may('orders-by-status') ? statusRead : null,
      ask('orders-by-state', () => reporting.marketplaceOrdersByState(context, input)),
      ask('market-target', () => reporting.marketplaceMonthlyTarget(context)),
      ask('shopping-funnel', () => reporting.marketplaceShoppingFunnel(context, input)),
      ask('reviews', () => reporting.marketplaceReviews(context)),
      ask('guest-sign-ups', () => reporting.marketplaceGuestSignUps(context)),
      ask('zero-result-searches', () => reporting.marketplaceZeroResultSearches(context, input)),
      ask('discount-cost', () => reporting.marketplaceDiscountCost(context, input)),
      ask('new-buyers', () => reporting.marketplaceNewBuyers(context, input)),
      ask('running-discounts', () => reporting.marketplaceRunningDiscounts(context, input)),
      ask('coupons', () => reporting.marketplaceCoupons(context, input)),
      ask('campaign-link-sales', () => reporting.marketplaceCampaignLinkSales(context, input)),
      ask('friend-referrals', () => reporting.marketplaceFriendReferrals(context, input)),
      ask('shop-referrals', () => reporting.marketplaceShopReferrals(context, input)),
      ask('points-program', () => reporting.marketplacePointsProgram(context, input)),
      ask('abandoned-carts', () => reporting.marketplaceAbandonedCarts(context, input)),
      ask('delivery-costs', () => reporting.marketplaceDeliveryCosts(context, input)),
      may('delivery-costs') && held.has(ORDERING_ORDER_VIEW.key)
        ? this.healthCount('delivery-costs-to-check', (query) =>
            this.deps.queues.ordering.costOverCap(context, query),
          )
        : null,
      ask('net-revenue', () => reporting.marketplaceNetRevenueBreakdown(context, input)),
      ask('commission', () => reporting.marketplaceCommission(context, input)),
      ask('seller-sign-ups', () => reporting.marketplaceSellerSignUps(context, input)),
      readAnalyticsHighlights(this.deps, context, input, may),
    ]);
    return ok({
      generatedAt: this.deps.clock.now(),
      period: typeof period === 'string' ? period : 'custom',
      operations,
      finance,
      ordersByStatus: orders,
      ordersByState,
      marketTarget,
      shoppingFunnel,
      reviews,
      guestSignUps,
      zeroResultSearches,
      discountCost,
      newBuyers,
      runningDiscounts,
      coupons,
      campaignLinkSales,
      friendReferrals,
      shopReferrals,
      pointsProgram,
      abandonedCarts,
      deliveryCosts,
      deliveryCostsToCheck,
      netRevenue,
      commission,
      sellerSignUps,
      topSellers,
      topCategories,
      health,
      highlights,
    });
  }

  /** The health numbers asked for that the viewer may see; null when there are none. */
  private async marketHealth(
    context: CallContext,
    may: (name: AdminKpiSectionName) => boolean,
    ordersByStatus: Promise<KpiSection<OrderStatusAnswer> | null>,
  ): Promise<MarketHealth | null> {
    const canClaims = may('uncertified-listings');
    const canSellers = may('sellers-at-risk');
    const canListings = may('listings');
    const canCertificates = may('certificates-expiring');
    const canHolds = may('payouts-on-hold');
    const canDisputes = may('dispute-rate');
    if (
      !canClaims &&
      !canSellers &&
      !canListings &&
      !canCertificates &&
      !canHolds &&
      !canDisputes
    ) {
      return null;
    }
    const { queues } = this.deps;
    const [
      uncertifiedListings,
      sellersAtRisk,
      listings,
      certificatesExpiring,
      payoutsOnHold,
      disputeRate,
    ] = await Promise.all([
      canClaims
        ? this.healthCount('uncertified-listings', (query) =>
            queues.catalog.claimsWithoutCertificate(context, query),
          )
        : null,
      canSellers
        ? this.healthCount('sellers-at-risk', (query) =>
            queues.sellers.unhealthySellers(context, query),
          )
        : null,
      canListings ? this.listingsHealth(context) : null,
      canCertificates
        ? this.healthNumber('certificates-expiring', (signal, now) =>
            queues.certification.expiringCertificates(context, { now, signal }),
          ).then((answer) =>
            answer.status === 'ok'
              ? { status: 'ok' as const, count: answer.count, withinDays: answer.withinDays }
              : answer,
          )
        : null,
      canHolds
        ? this.healthCount('payouts-on-hold', (query) =>
            queues.commissionPayouts.payoutHolds(context, query),
          ).then((answer): PayoutHoldsHealth =>
            answer.status === 'ok'
              ? {
                  status: 'ok',
                  count: answer.count,
                  amount: { status: 'not-available', reason: 'not-recorded' },
                }
              : answer,
          )
        : null,
      canDisputes ? this.disputeRate(context, ordersByStatus) : null,
    ]);
    return {
      uncertifiedListings,
      sellersAtRisk,
      listings,
      certificatesExpiring,
      payoutsOnHold,
      disputeRate,
    };
  }

  private async listingsHealth(context: CallContext): Promise<ListingsHealth> {
    const answer = await this.healthNumber('listings', (signal) =>
      this.deps.queues.search.liveListings(context, { signal }),
    );
    if (answer.status !== 'ok') return answer;
    return {
      status: 'ok',
      active: answer.active,
      outOfStock: answer.outOfStock,
      outOfStockRateBp: rateBp(answer.outOfStock, answer.active),
    };
  }

  /**
   * Chargebacks opened in the period ÷ seller orders paid in it. The window of instants and the
   * paid count both come from the orders-by-status answer, so both sides cover the same Market
   * days; when that answer failed the rate is `error`.
   */
  private async disputeRate(
    context: CallContext,
    ordersByStatus: Promise<KpiSection<OrderStatusAnswer> | null>,
  ): Promise<DisputeRateHealth> {
    const orders = await ordersByStatus;
    if (orders === null || orders.status !== 'ok') return { status: 'error' };
    const { window, counts } = orders.value;
    const answer = await this.healthNumber('dispute-rate', (signal) =>
      this.deps.queues.commissionPayouts.disputesOpened(context, {
        from: window.from,
        to: window.to,
        signal,
      }),
    );
    if (answer.status !== 'ok') return answer;
    return {
      status: 'ok',
      disputes: answer.count,
      paidSellerOrders: counts.paid,
      rateBp: rateBp(answer.count, counts.paid),
    };
  }

  /**
   * One owner number under the time limit (like {@link healthCount}, for an owner's own shape). The
   * owner checks its own key again; a refusal, a failure, a slow answer or a throw is `error`.
   */
  private async healthNumber<T extends object>(
    name: string,
    read: (signal: AbortSignal, now: Temporal.Instant) => Promise<Result<T, AccessDenied>>,
  ): Promise<HealthMetric<T>> {
    const now = this.deps.clock.now();
    const result = await sectionWithSignal(name, this.deps.timeoutMs, (signal) =>
      read(signal, now),
    );
    if (result === null || result.status === 'error') return { status: 'error' };
    return { status: 'ok', ...result.value };
  }

  /**
   * One owner count under the time limit. The owner checks its own key again; a refusal, a
   * failure, a slow answer or a throw is `error` (never a zero).
   */
  private async healthCount(
    name: string,
    read: (query: WorkQueueCountQuery) => Promise<Result<WorkQueueCount, AccessDenied>>,
  ): Promise<HealthCount> {
    // The signal only stops an owner before it starts its next read; a query already running is
    // not cancelled. `sectionWithSignal` is what bounds the wait. `staleBefore` is `now` because
    // only `count` is used here, never the overdue figure.
    const now = this.deps.clock.now();
    const result = await sectionWithSignal(name, this.deps.timeoutMs, (signal) =>
      read({ now, staleBefore: now, signal }),
    );
    if (result === null || result.status === 'error') return { status: 'error' };
    return { status: 'ok', count: result.value.count };
  }

  /**
   * The top categories with their names from the live category tree. A category the tree does not
   * have (deleted, or the nil UUID of unreadable goods) keeps a null name; the sales still show.
   */
  private async namedTopCategories(
    context: CallContext,
    input: { readonly period: PeriodRequest },
  ): Promise<Result<NamedTopCategories, KpiFailure>> {
    const top = await this.deps.reporting.marketplaceTopCategories(context, input);
    if (!top.ok) return top;
    const names =
      top.value.rows.length > 0
        ? await readCategoryNames(this.deps.catalog, context)
        : new Map<string, string>();
    return ok({
      period: top.value.period,
      currency: top.value.currency,
      rows: top.value.rows.map((row) => ({ ...row, name: names.get(row.categoryId) ?? null })),
      other: top.value.other,
    });
  }

  /**
   * The top sellers with their store names (the public name; for an admin, the file's name of a
   * seller not approved yet). A name that cannot be read leaves the row
   * with a null name (the panel says "Unnamed store"); the money still shows.
   */
  private async namedTopSellers(
    context: CallContext,
    input: { readonly period: PeriodRequest },
  ): Promise<Result<NamedTopSellers, KpiFailure>> {
    const top = await this.deps.reporting.marketplaceTopSellers(context, input);
    if (!top.ok) return top;
    const ids = top.value.rows.map((row) => row.sellerId as Id<'Seller'>);
    const names = new Map<string, string | null>();
    if (ids.length > 0) {
      try {
        // A seller not approved yet shows its file's store name to an admin (BUG-043).
        const found = await readAdminStoreNames(this.deps.sellers, context, ids);
        if (found !== 'unavailable') {
          for (const [sellerId, storeName] of found) names.set(sellerId, storeName);
        } else {
          logger.warn({ msg: 'dashboard.admin-kpis.names', outcome: found });
        }
      } catch (error) {
        logger.warn({ msg: 'dashboard.admin-kpis.names', outcome: 'threw', error: nameOf(error) });
      }
    }
    return ok({
      period: top.value.period,
      currency: top.value.currency,
      rows: top.value.rows.map((row) => ({ ...row, storeName: names.get(row.sellerId) ?? null })),
    });
  }
}
