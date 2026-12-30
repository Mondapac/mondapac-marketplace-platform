import type { CommissionRate } from '../../commission/types.ts';
import type { PayoutTerms } from '../../payouts/seller-types.ts';
import type { SellerHealthRead } from '../health-types.ts';

// Reads the Overview tab composes beyond the ones the seller page already has. Each is read for
// this tab only and fails alone: a panel whose read fails shows "Not available" and the rest stays.

/** GET reviews/sellers/:id/summary (public; 404 reviews.disabled while the switch is off). */
export interface SellerRatingSummary {
  readonly sellerId: string;
  readonly count: number;
  readonly minimumCount: number;
  readonly meetsMinimum: boolean;
  /** Hundredths of a star; null below the Market minimum. */
  readonly averageTimes100: number | null;
}

export const ratingPath = (sellerId: string): string => `reviews/sellers/${sellerId}/summary`;

/** The slice of GET commission-payouts/admin/sellers/:id/payout-holds the Overview needs. */
export interface HoldsCount {
  readonly counts: { readonly active: number };
}
export const holdsCountPath = (sellerId: string): string =>
  `commission-payouts/admin/sellers/${sellerId}/payout-holds?limit=1`;

/** The slice of GET ordering/admin/orders the Overview needs: the seller's order total. */
export interface OrdersTotal {
  readonly total: number | null;
}
export const ordersTotalPath = (sellerId: string): string =>
  `ordering/admin/orders?sellerId=${sellerId}&page=1&pageSize=1&paging=pages`;

/** Everything the Overview shows, each part null when the role may not read it or it failed. */
export interface OverviewData {
  readonly health: SellerHealthRead | null;
  readonly money: {
    readonly currency: string;
    readonly sales: string;
    readonly commission: string;
  } | null;
  readonly terms: PayoutTerms | null;
  readonly activeHolds: number | null;
  readonly rate: Pick<CommissionRate, 'sellerId' | 'rateBps' | 'source' | 'marketRateBps'> | null;
  readonly rating: SellerRatingSummary | null;
  readonly ordersTotal: number | null;
  readonly plan: string | null;
  readonly trusted: boolean | null;
  readonly aiOn: boolean | null;
  readonly blogOn: boolean | null;
}
