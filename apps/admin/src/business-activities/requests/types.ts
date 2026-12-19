// The Requests queue of business activity changes (business activities v2 phase 3): answers of
// `sellers/admin/activity-requests` (apps/api activity-change-requests.controller.ts) and the
// limits of their fields. The seller's note and the admin's reason are typed text: plain text only.

export const REQUESTS_VIEW_PERMISSION = 'sellers.business-activity.view';
export const REQUESTS_MANAGE_PERMISSION = 'sellers.business-activity.manage';
export const REQUESTS_PATH = '/catalog/business-activities/requests';
export const API_ACTIVITY_REQUESTS = 'sellers/admin/activity-requests';
export const REQUESTS_SAVED_KEY = 'admin.sellers.activity-requests';
export const REASON_MAX = 300;

export const REQUEST_VIEWS = ['open', 'approved', 'turned-down', 'withdrawn', 'all'] as const;
export type RequestView = (typeof REQUEST_VIEWS)[number];
export type RequestStatus = Exclude<RequestView, 'all'>;
export type RequestDecision = 'approve' | 'turn-down';

export interface ActivitySet {
  readonly mainActivityId: string | null;
  readonly extraActivityIds: readonly string[];
}

export interface ActivityRequestRow {
  readonly id: string;
  readonly version: number;
  readonly status: RequestStatus;
  readonly sellerId: string;
  readonly storeName: string | null;
  /** What the store carried when the seller asked. */
  readonly before: ActivitySet;
  readonly requested: {
    readonly mainActivityId: string;
    readonly extraActivityIds: readonly string[];
  };
  /** What the store carries now. */
  readonly current: ActivitySet;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly mainChanged: boolean;
  readonly note: string;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly decidedBy: {
    readonly kind: 'staff' | 'seller' | 'person';
    readonly name: string | null;
  } | null;
  readonly reason: string | null;
  /** What this admin may do on the row: `approve` and `turn-down` on an open request. */
  readonly actions: readonly string[];
}

/** The answer of POST `:id/approve` and `:id/turn-down`. */
export interface DecisionAnswer {
  readonly id: string;
  readonly status: 'approved' | 'turned-down';
  readonly version: number;
  /** False when nothing the seller carries changed. */
  readonly changed: boolean;
}

/** An activity of the Market, named in its default language. */
export interface ActivityName {
  readonly id: string;
  readonly name: string;
}

/** The columns an admin may hide (the store is always shown). */
export const REQUEST_COLUMNS = {
  fixed: ['store'],
  optional: ['change', 'note', 'current', 'requested', 'decided', 'reason', 'decided-by', 'status'],
  defaults: ['change', 'note', 'current', 'requested', 'status'],
} as const;

/**
 * How a refused decision is told: the message key under `business-activities.requests.error`,
 * and whether the request turned stale so the list is read again.
 */
export const DECISION_ERRORS: Readonly<Record<string, { key: string; reload: boolean }>> = {
  'validation.failed': { key: 'invalid', reload: false },
  'activity-request.not-found': { key: 'stale', reload: true },
  'activity-request.not-open': { key: 'stale', reload: true },
  'conflict.stale': { key: 'stale', reload: true },
  'file.not-found': { key: 'stale', reload: true },
  'access.denied': { key: 'denied', reload: false },
  'request.throttled': { key: 'throttled', reload: false },
  'request.csrf': { key: 'csrf', reload: false },
};

/** The error key of a refused approval whose activities are no longer all active. */
export function decisionErrorOf(
  code: string,
  status: number,
  fields: readonly { readonly code: string }[] | undefined,
): { key: string; reload: boolean } {
  if (code === 'validation.failed' && fields?.some((field) => field.code === 'not-active')) {
    return { key: 'not-active', reload: false };
  }
  return (
    DECISION_ERRORS[code] ?? {
      key: status === 0 || status >= 500 ? 'unavailable' : 'unknown',
      reload: false,
    }
  );
}
