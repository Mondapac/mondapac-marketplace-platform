import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { NetRevenueHistory, NetRevenueSums } from '../../domain/net-revenue-figure';
import type { DayRange } from '../../domain/period';

/** The reads of the net revenue figure, from reporting's own rows. In a read-only unit. */
export interface NetRevenueKpiReader {
  /** The orders paid on the range's days and the credits given on them, in `currency`. */
  rangeSums(
    market: MarketContext,
    currency: string,
    range: DayRange,
  ): Promise<{
    readonly sums: NetRevenueSums;
    /** When the newest order row behind the sums was written; null with none. */
    readonly refreshedAt: Temporal.Instant | null;
  }>;
  /** The courier deliveries of the range's counted orders whose cost is still an estimate. */
  estimatedDeliveries(market: MarketContext, currency: string, range: DayRange): Promise<number>;
  /** Where the three histories stand (`net-revenue`, `referral-credits`, `admin-credits`). */
  history(market: MarketContext): Promise<NetRevenueHistory>;
}

export const NET_REVENUE_KPI_READER = Symbol('reporting.NetRevenueKpiReader');
