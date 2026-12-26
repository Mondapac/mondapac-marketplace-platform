// What the admin dashboard reads beside its KPI figures. Every widget needs the permission its API
// use case needs; the loader asks for a widget only when the session holds that key, so a smaller
// role gets a smaller dashboard and never a refused call.

import type { DashboardAhead, DashboardNow } from './added-types.ts';
import type { SellerCounts } from './seller-states.tsx';
import type { WorkQueueAnswer } from '../work-queue/queues.ts';

export type Widget<T> =
  | { readonly kind: 'ok'; readonly value: T }
  /** The read failed: the widget says so in place and the rest of the page shows. */
  | { readonly kind: 'error' };

export interface AdminDashboardData {
  /** A widget is null when the session does not hold the permission its read needs. */
  readonly workQueue: Widget<WorkQueueAnswer> | null;
  /** For the "Of N approved now" of the highlights; no seller's name is in it. */
  readonly sellerCounts: Widget<SellerCounts> | null;
  /** Today so far and Orders in progress. */
  readonly now: Widget<DashboardNow> | null;
  /** Money to sellers and Next 7 days. */
  readonly ahead: Widget<DashboardAhead> | null;
}

/**
 * The dashboard's reads as the page passes them: a widget the session has no key for is null at
 * once, any other is the promise of its answer (null when the API refuses after all), so each
 * card streams in on its own. Tests pass the answers themselves.
 */
export type AdminDashboardSources = {
  readonly [K in keyof AdminDashboardData]: AdminDashboardData[K] | Promise<AdminDashboardData[K]>;
};
