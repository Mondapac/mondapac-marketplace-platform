import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CatalogIndexFacade } from '../../catalog';
import type { CommissionPayoutsWorkQueueFacade } from '../../commission-payouts';
import {
  MIN_COUNT_BASE,
  rateDelta,
  type ActiveSellersAnswer,
  type DeliveryResultAnswer,
  type Delta,
  type DiscountCostAnswer,
  type KpiFailure,
  type KpiPeriodInput,
  type OnTimeRateAnswer,
  type OwnTaxAnswer,
  type ReportingKpiFacade,
  type ResolvedPeriod,
  type TopCategoryAnswer,
  type ViewersWhoPaidAnswer,
} from '../../reporting';
import type { SearchSupplyFacade } from '../../search';
import {
  ADMIN_KPI_SECTIONS,
  isHighlightSection,
  type AdminKpiSectionName,
} from './admin-kpi-sections';
import { nameOf, rateBp, sectionWithSignal, type KpiSection } from './kpi-section';

/** The best-selling category with its name from the live category tree (null: not known). */
export interface SalesHighlight extends TopCategoryAnswer {
  readonly categoryName: string | null;
}

/** The live listings out of stock, now: there is no figure of an earlier period. */
export interface CatalogueHighlight {
  readonly active: number;
  readonly outOfStock: number;
  /** Out of stock ÷ active, basis points; null with no active listing. */
  readonly outOfStockRateBp: number | null;
}

/** The dispute rate of the period and of the one before, as the finance card divides it. */
export interface FinanceHighlight {
  readonly period: ResolvedPeriod;
  readonly disputes: number;
  readonly paidSellerOrders: number;
  /** Basis points; null with none paid. */
  readonly rateBp: number | null;
  readonly previousRateBp: number | null;
  /** Basis points of difference; `na` below five paid in the period before. */
  readonly change: Delta;
}

/**
 * The dashboard's "Analytics highlights" (analytics section, PR 1): one figure of each Analytics
 * page. Each is its own read under its own time limit, so one that fails fails alone; null when it
 * was not asked for or the viewer lacks a key of its figure.
 */
export interface AnalyticsHighlights {
  readonly sales: KpiSection<SalesHighlight> | null;
  readonly orders: KpiSection<OnTimeRateAnswer> | null;
  readonly deliveryCosts: KpiSection<DeliveryResultAnswer> | null;
  readonly sellers: KpiSection<ActiveSellersAnswer> | null;
  readonly catalogue: KpiSection<CatalogueHighlight> | null;
  readonly customers: KpiSection<ViewersWhoPaidAnswer> | null;
  /** Marketing cost: what discounts, codes and coupons cost, whether or not coupons are on. */
  readonly marketing: KpiSection<DiscountCostAnswer> | null;
  readonly finance: KpiSection<FinanceHighlight> | null;
  readonly tax: KpiSection<OwnTaxAnswer> | null;
}

export interface AnalyticsHighlightsDependencies {
  readonly reporting: ReportingKpiFacade;
  readonly catalog: Pick<CatalogIndexFacade, 'categoryTree'>;
  readonly queues: {
    readonly commissionPayouts: Pick<CommissionPayoutsWorkQueueFacade, 'disputesOpened'>;
    readonly search: Pick<SearchSupplyFacade, 'liveListings'>;
  };
  readonly timeoutMs: number;
}

const logger = new Logger('AdminKpis');

/** The names of the live category tree by id; empty (and logged) when it cannot be read. */
export async function readCategoryNames(
  catalog: AnalyticsHighlightsDependencies['catalog'],
  context: CallContext,
): Promise<ReadonlyMap<string, string>> {
  try {
    const tree = await catalog.categoryTree(context);
    if (tree.ok) return new Map(tree.value.map((category) => [category.id, category.name]));
    logger.warn({ msg: 'dashboard.admin-kpis.category-names', outcome: tree.error.code });
  } catch (error) {
    logger.warn({
      msg: 'dashboard.admin-kpis.category-names',
      outcome: 'threw',
      error: nameOf(error),
    });
  }
  return new Map();
}

async function salesHighlight(
  deps: AnalyticsHighlightsDependencies,
  context: CallContext,
  input: KpiPeriodInput,
): Promise<Result<SalesHighlight, KpiFailure>> {
  const top = await deps.reporting.marketplaceTopCategory(context, input);
  if (!top.ok) return top;
  const { highlight } = top.value;
  if (highlight.status !== 'available') return ok({ ...top.value, categoryName: null });
  const names = await readCategoryNames(deps.catalog, context);
  return ok({ ...top.value, categoryName: names.get(highlight.categoryId) ?? null });
}

/** Chargebacks opened in the days of each period ÷ the seller orders paid in the same days. */
async function financeHighlight(
  deps: AnalyticsHighlightsDependencies,
  context: CallContext,
  input: KpiPeriodInput,
  signal: AbortSignal,
): Promise<Result<FinanceHighlight, KpiFailure>> {
  const paid = await deps.reporting.marketplacePaidOrders(context, input);
  if (!paid.ok) return paid;
  // Past the time limit nobody waits for the answer any more.
  if (signal.aborted) return err({ code: 'access.unavailable' });
  const { current, previous } = paid.value.highlight;
  const opened = ({ window }: typeof current) =>
    deps.queues.commissionPayouts.disputesOpened(context, { ...window, signal });
  const [now, before] = await Promise.all([opened(current), opened(previous)]);
  if (!now.ok) return now;
  if (!before.ok) return before;
  const rate = rateBp(now.value.count, current.paid);
  const previousRate = rateBp(before.value.count, previous.paid);
  return ok({
    period: paid.value.period,
    disputes: now.value.count,
    paidSellerOrders: current.paid,
    rateBp: rate,
    previousRateBp: previousRate,
    change: rateDelta(rate, previousRate, previous.paid >= MIN_COUNT_BASE),
  });
}

/** The highlights `may` allows (asked for by name, and every key held); null when there are none. */
export async function readAnalyticsHighlights(
  deps: AnalyticsHighlightsDependencies,
  context: CallContext,
  input: KpiPeriodInput,
  may: (name: AdminKpiSectionName) => boolean,
): Promise<AnalyticsHighlights | null> {
  if (!ADMIN_KPI_SECTIONS.some((name) => isHighlightSection(name) && may(name))) return null;
  const { reporting, queues, timeoutMs } = deps;
  const ask = <T>(
    name: AdminKpiSectionName,
    read: (signal: AbortSignal) => Promise<Result<T, KpiFailure>>,
  ): Promise<KpiSection<T> | null> =>
    may(name) ? sectionWithSignal(name, timeoutMs, read) : Promise.resolve(null);
  const [sales, orders, deliveryCosts, sellers, catalogue, customers, marketing, finance, tax] =
    await Promise.all([
      ask('highlight-sales', () => salesHighlight(deps, context, input)),
      ask('highlight-orders', () => reporting.marketplaceOnTimeRate(context, input)),
      ask('highlight-delivery-costs', () => reporting.marketplaceDeliveryResult(context, input)),
      ask('highlight-sellers', () => reporting.marketplaceActiveSellers(context, input)),
      ask('highlight-catalogue', async (signal) => {
        const listings = await queues.search.liveListings(context, { signal });
        if (!listings.ok) return listings;
        const { active, outOfStock } = listings.value;
        return ok({ active, outOfStock, outOfStockRateBp: rateBp(outOfStock, active) });
      }),
      ask('highlight-customers', () => reporting.marketplaceViewersWhoPaid(context, input)),
      ask('highlight-marketing', () => reporting.marketplaceDiscountCost(context, input)),
      ask('highlight-finance', (signal) => financeHighlight(deps, context, input, signal)),
      ask('highlight-tax', (signal) => reporting.marketplaceOwnTax(context, { ...input, signal })),
    ]);
  return { sales, orders, deliveryCosts, sellers, catalogue, customers, marketing, finance, tax };
}
