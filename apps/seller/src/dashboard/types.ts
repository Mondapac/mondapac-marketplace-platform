// What the seller dashboard reads. Every widget needs the permission its API use case needs; the
// loader asks for a widget only when the session holds that key, so a staff member with a few
// keys gets a smaller dashboard and never a refused call.

import type { PayoutAccount } from '../payout/types.ts';
import type { OwnHealth } from '../performance/types.ts';
import type { CertificateList } from '../certificates/types.ts';
import type { SourcesView } from '../stock/types.ts';
import type { WorkQueueAnswer } from '../work-queue/queues.ts';
import type { GetReady } from './get-ready/types.ts';

/** Rows asked for to count a list; a full page means "this many or more". */
export const COUNT_LIMIT = 50;
/** Rows listed in a card that shows the first few of a list. */
export const LISTED = 5;

export type Widget<T> =
  | { readonly kind: 'ok'; readonly value: T }
  /** The read failed: the widget says so in place and the rest of the page shows. */
  | { readonly kind: 'error' };

/** One sell unit running low or out (GET inventory/seller/low-stock). The API sends no threshold. */
export interface LowStockItem {
  readonly offerId: string;
  readonly variantId: string;
  readonly status: string;
  /** Set for `low` only. */
  readonly onlyLeft: number | null;
  readonly changedAt: string;
  /** Null when unpublished or the name lookup failed. */
  readonly productName: string | null;
  readonly variantLabel: string | null;
}

export interface LowStockPage {
  readonly items: readonly LowStockItem[];
  readonly nextCursor: string | null;
}

export interface SellerDashboardData {
  /** A widget is null when the session does not hold the permission its read needs. */
  readonly tasks: Widget<WorkQueueAnswer> | null;
  readonly payout: Widget<PayoutAccount> | null;
  readonly sources: Widget<SourcesView> | null;
  /** Needs the same key as `sources` (inventory.stock.view). */
  readonly lowStock: Widget<LowStockPage> | null;
  /** The seller's certificates, for the alert card (certification.own-certificate.view). */
  readonly certificates: Widget<CertificateList> | null;
  /** The store's own health, only for the notice of a store at risk (no key). */
  readonly health: Widget<OwnHealth> | null;
  /**
   * "Get ready to sell": for the Seller Owner until the first product is live. Null for everyone
   * else, afterwards, and when it can't be told (the notices then show as always).
   */
  readonly getReady: GetReady | null;
}

/**
 * The dashboard's reads as the page passes them: a widget the session has no key for is null at
 * once, any other is the promise of its answer (null when the API refuses after all), so each
 * card streams in on its own. Tests pass the answers themselves.
 */
export type SellerDashboardSources = {
  readonly [K in keyof SellerDashboardData]:
    SellerDashboardData[K] | Promise<SellerDashboardData[K]>;
};
