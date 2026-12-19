import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/** The directory could not answer: no partial answer, and the assignment is refused (fail closed). */
export interface BusinessActivityDirectoryUnavailable {
  readonly code: 'business-activity-directory.unavailable';
}

/**
 * Which activity ids exist in the context's Market and are ACTIVE (ADR-0040: `catalog` owns the
 * activities). Bound to catalog's `activeBusinessActivityIds` by `SellerStoreProfileModule`
 * (catalog imports sellers, so sellers cannot import catalog's module). The adapter opens a
 * read-only unit of its own, so the caller holds no unit open while asking.
 */
export interface BusinessActivityDirectory {
  activeIds(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<Result<ReadonlySet<Id<'BusinessActivity'>>, BusinessActivityDirectoryUnavailable>>;
}

export const BUSINESS_ACTIVITY_DIRECTORY = Symbol('BUSINESS_ACTIVITY_DIRECTORY');

/** The code and the default-locale name of an activity, and whether it is active. */
export interface ActivityLabel {
  readonly code: string;
  readonly name: string;
  readonly active: boolean;
}

/**
 * The code and name of activities in any status (business activities v2 phase 3: the Requests file
 * and the request mails), over catalog's `businessActivityLabels`. The same late-bound object as
 * {@link BusinessActivityDirectory}. Unavailable answers no partial map; an unknown id is absent.
 */
export interface BusinessActivityLabels {
  labelsOf(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'BusinessActivity'>, ActivityLabel>, BusinessActivityDirectoryUnavailable>
  >;
}

export const BUSINESS_ACTIVITY_LABELS = Symbol('BUSINESS_ACTIVITY_LABELS');
