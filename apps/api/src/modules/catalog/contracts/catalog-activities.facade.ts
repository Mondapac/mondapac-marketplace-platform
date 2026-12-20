import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CatalogValidationFailed } from './catalog.facade';

/** At most this many distinct activity ids per call (a seller carries at most ten). */
export const MAX_ACTIVITY_IDS = 20;

/** At most this many distinct activity ids per labels call (a page of the Requests file). */
export const MAX_ACTIVITY_LABEL_IDS = 200;

/** The code and the default-locale name of an activity, and whether it is active. */
export interface BusinessActivityLabel {
  readonly code: string;
  readonly name: string;
  readonly active: boolean;
}

/**
 * The review checklist of an activity (business activities v2, phase 5): what a reviewer ticks
 * when approving a seller in the activity. Admin-panel text; never shown to sellers or buyers.
 */
export interface BusinessActivityReviewChecklist {
  readonly code: string;
  readonly name: string;
  readonly active: boolean;
  /** In display order; empty when the activity has none. */
  readonly items: readonly { readonly id: Id<'ActivityChecklistItem'>; readonly text: string }[];
}

/**
 * The business-activity read `sellers` needs (ADR-0040 decision 4: `catalog` owns the activities,
 * `sellers` owns the assignment). Every method takes the caller's `CallContext` first, unchanged,
 * and is a thin call of one use case, so the gate runs.
 */
export interface CatalogActivitiesFacade {
  /**
   * Which of the requested activity ids exist in the context's Market and are ACTIVE. An unknown
   * id, another Market's id and an inactive activity are all absent from the answer,
   * byte-identical. Rule `anonymous` (ids only, no name or scope is returned). More than
   * {@link MAX_ACTIVITY_IDS} distinct ids, or a malformed one, is `validation.failed`, refused
   * whole before any read. In-process only; not exposed over HTTP.
   */
  activeBusinessActivityIds(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<Result<ReadonlySet<Id<'BusinessActivity'>>, AccessDenied | CatalogValidationFailed>>;

  /**
   * The code, the name in the Market's default locale and the status of the requested activities
   * (business activities v2 phase 3: the Requests file and the request mails). An unknown id is
   * absent. Rule `anonymous`. More than {@link MAX_ACTIVITY_LABEL_IDS} distinct ids, or a
   * malformed one, is `validation.failed`. In-process only; not exposed over HTTP.
   */
  businessActivityLabels(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityLabel>,
      AccessDenied | CatalogValidationFailed
    >
  >;

  /**
   * The review checklist of each requested activity, in any status (business activities v2,
   * phase 5: the seller review page and the approve rule). An unknown id is absent. Rule
   * `anonymous`. More than {@link MAX_ACTIVITY_IDS} distinct ids, or a malformed one, is
   * `validation.failed`. In-process only; not exposed over HTTP.
   */
  businessActivityReviewChecklists(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityReviewChecklist>,
      AccessDenied | CatalogValidationFailed
    >
  >;
}

/** Nest token of the {@link CatalogActivitiesFacade}, provided and exported by `CatalogModule`. */
export const CATALOG_ACTIVITIES_FACADE = Symbol('CATALOG_ACTIVITIES_FACADE');
