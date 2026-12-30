// Answer of POST sellers/admin/list (apps/api seller-list.dto.ts). Clear fields only.

export const LIST_PERMISSION = 'sellers.seller.view';
/** Tabs read from the seller files: search and filters work here. */
export const FILE_TABS = ['awaiting-review', 'changes-needed', 'incomplete', 'all'] as const;
/** Tabs paged through identity's state (slice 6b): shown only when `stateCounts` comes back. */
export const STATE_TABS = ['not-approved', 'approved', 'suspended'] as const;
export const TABS = [...FILE_TABS, ...STATE_TABS] as const;
export type Tab = (typeof TABS)[number];
export type StateTab = (typeof STATE_TABS)[number];
export const isStateTab = (tab: Tab): tab is StateTab =>
  (STATE_TABS as readonly string[]).includes(tab);
export const KINDS = ['onboarding', 'identity-change'] as const;

export const PAGE_SIZE = 25;
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 100;

export interface SellerRow {
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly slug: string | null;
  readonly status: string | null;
  /** Whether a rejected seller may apply again; null for any other seller and when hidden. */
  readonly mayApplyAgain?: boolean | null;
  /** Personal data: escaped text only, never logged. Null when hidden or not known. */
  readonly owner: { readonly displayName: string | null; readonly email: string } | null;
  readonly origin: 'self' | 'invitation';
  readonly kind: string | null;
  readonly submittedAt: string | null;
  /** By when the seller was promised an answer; null when none was. Absent from an older API. */
  readonly reviewDueAt?: string | null;
  /** The promised day is over in the zone of the store. */
  readonly answerLate?: boolean;
  readonly serviceAreaCode: string | null;
  /** English display name of the area from Market configuration; null when none. */
  readonly serviceAreaName?: string | null;
  readonly timezone: string | null;
  readonly createdAt: string;
  readonly lastChangedAt: string;
  /** The latest stored health: band and score only. Null before any night measured the seller. */
  readonly health?: SellerRowHealth | null;
}

export const HEALTH_BANDS = ['healthy', 'at-risk', 'unhealthy'] as const;
export interface SellerRowHealth {
  readonly day: string;
  readonly kind: 'scored' | 'new' | 'no-data';
  readonly band: (typeof HEALTH_BANDS)[number] | null;
  readonly score: number | null;
  readonly lowestMetric?: string | null;
}

export interface SellerListCounts {
  readonly awaitingReview: { readonly onboarding: number; readonly identityChange: number };
  readonly incomplete: number;
  readonly all: number;
  /** Sellers a reviewer asked for changes (ADR-0071 decision 1.8); left out by an older API. */
  readonly changesNeeded?: number;
}

export interface SellerListStateCounts {
  /** Left out once the count is one of the seller files (`SellerListCounts.changesNeeded`). */
  readonly changesNeeded?: number;
  readonly notApproved: number;
  readonly approved: number;
  readonly suspended: number;
}

/** The answer of the older cursor list (`sellers/admin/list`), still read by the dashboard. */
export interface SellerListPage {
  readonly tab: Tab;
  readonly items: readonly SellerRow[];
  readonly next: string | null;
  readonly counts: SellerListCounts;
  /** Every service area of the Market, for the area filter. */
  readonly areas: readonly { readonly code: string; readonly name: string }[];
  /** Null when the admin may not see identity's state: the state tabs are then not shown. */
  readonly stateCounts: SellerListStateCounts | null;
  /** True when the health of this page could not be read: every row's `health` is then null. */
  readonly healthUnavailable?: boolean;
}

/** The values of the tax check filter: any open check, or one kind of it. */
export const TAX_CHECK_FILTERS = ['open', 'reported', 'differs', 'not-active'] as const;

/** What the business register and the seller disagree on, for an admin who may see tax details. */
export interface SellerTaxCheck {
  readonly problem: string;
  /** The seller's own answer; null when it gave none. */
  readonly registered: boolean | null;
  /** The register's answer; null when it gave none. */
  readonly registerSays: boolean | null;
  readonly since: string;
  /** Null when no day is set. */
  readonly settleBy: string | null;
  readonly overdue: boolean;
}

/** One row of the super list: the row of the older list plus what the caller may do with it. */
export interface SellerSuperRow extends SellerRow {
  readonly actions: readonly string[];
  /** The seller's main business activity (null: none), and how many it carries in all. */
  readonly mainActivityId?: string | null;
  readonly activityCount?: number;
  /** Its own commission rate in basis points; null on the general rate, or when not shown. */
  readonly ownRateBps?: number | null;
  /** Null: nothing is open, or the admin may not see tax details. An older API leaves it out. */
  readonly taxCheck?: SellerTaxCheck | null;
}

/** The answer of POST `sellers/admin/sellers/list` (super list 15). */
export interface SellerSuperPage {
  readonly tab: Tab;
  readonly items: readonly SellerSuperRow[];
  /** Null with Previous and next. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
  readonly counts: SellerListCounts;
  /** Null when the admin may not see identity's state: the state tabs are then not shown. */
  readonly stateCounts: SellerListStateCounts | null;
  /** Every service area of the Market, for the area filter. */
  readonly areas: readonly { readonly code: string; readonly name: string }[];
  readonly healthUnavailable: boolean;
  /** Whether the rows carry the own commission rates: `hidden` without the permission. */
  readonly ownRates?: 'shown' | 'hidden' | 'unavailable';
  /**
   * Only with a filter of the seller map, null unless it asks who sells. `before-first-order`: the
   * Market never had a paid order, so nobody is listed.
   */
  readonly selling?: 'known' | 'before-first-order' | null;
}

export const SELLER_LIST_PATH = 'sellers/admin/sellers/list';
export const SELLER_EXPORT_PATH = 'sellers/admin/sellers/export';

export const STATUSES = [
  'details-incomplete',
  'outside-service-area',
  'ready-to-submit',
  'awaiting-review',
  'changes-needed',
  'not-approved',
  'approved',
  'suspended',
  'file-check-needed',
  'hidden',
] as const;
