import {
  AbandonedCartsCard,
  DiscountCostCard,
  MarketTargetCard,
  OrdersByStateCard,
  ReviewsCard,
  ShoppingFunnelCard,
  ZeroResultSearchesCard,
} from '../src/dashboard/kpi-phase2.tsx';
import {
  KPI_SELLERS_PERMISSION,
  KPI_TARGET_MANAGE_PERMISSION,
  allowedOf,
  type AdminKpiSource,
  type KpiPeriodId,
} from '../src/dashboard/kpi-types.ts';
import {
  AovCard,
  GmvCard,
  InvalidRangeNote,
  OrdersByStatus,
  OrdersCard,
  RevenueChart,
  TopSellers,
} from '../src/dashboard/kpis.tsx';
import { NetCard } from '../src/dashboard/net-revenue.tsx';

/**
 * Every shared KPI card on one page, as a session with the given keys sees it. No page shows all of
 * them (the dashboard and the Analytics pages each take their own), so the cards' tests use this.
 */
export function KpiCards({
  source,
  period,
  permissionKeys,
  csrfToken,
}: {
  readonly source: AdminKpiSource;
  readonly period: KpiPeriodId;
  readonly permissionKeys: readonly string[];
  readonly csrfToken?: string;
}) {
  const props = { source, period, allowed: allowedOf(permissionKeys) };
  return (
    <>
      <InvalidRangeNote source={source} />
      <GmvCard {...props} />
      <OrdersCard {...props} />
      <NetCard {...props} />
      <AovCard {...props} />
      <RevenueChart {...props} />
      <MarketTargetCard
        {...props}
        editToken={permissionKeys.includes(KPI_TARGET_MANAGE_PERMISSION) ? csrfToken : undefined}
      />
      <ShoppingFunnelCard {...props} />
      <AbandonedCartsCard {...props} />
      <OrdersByStatus {...props} />
      <TopSellers {...props} canOpenSellers={permissionKeys.includes(KPI_SELLERS_PERMISSION)} />
      <ZeroResultSearchesCard {...props} />
      <OrdersByStateCard {...props} />
      <DiscountCostCard {...props} />
      <ReviewsCard {...props} />
    </>
  );
}
