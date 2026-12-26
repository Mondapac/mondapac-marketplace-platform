import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/** The assignment could not be read: the caller allows no category (fail closed). */
export interface SellerActivityUnavailable {
  readonly code: 'access.unavailable';
}

/**
 * The catalog's question to `sellers` about a seller's business activities (ADR-0040 decision 4:
 * `sellers` owns the assignment, `catalog` owns the activities and their category links). The
 * adapter asks `sellers.sellerBusinessActivities` with the caller's context unchanged and opens
 * no unit here: the facade opens its own read-only unit, so the caller holds none open while
 * asking. A seller with no activity answers an empty list; any refusal, missing entry or fault is
 * `access.unavailable`, never "every category".
 */
export interface SellerActivityReader {
  activityIdsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], SellerActivityUnavailable>>;

  /**
   * The activities the acting seller asked for at sign-up, for its drafts before approval (ADR-0071
   * decision 2, point 6). Never an answer to what it may submit or sell. Any refusal or fault is
   * `access.unavailable`.
   */
  requestedActivityIds(
    context: CallContext,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], SellerActivityUnavailable>>;

  /**
   * How many sellers carry each of these activities (admin callers: the facade answers an admin
   * holding `sellers.business-activity.view`). Any refusal or fault is `access.unavailable`: the
   * caller shows no count rather than a wrong one.
   */
  /**
   * Takes every seller off the activity (sellers' `moveSellersOffActivity`): main sellers get the
   * replacement. The caller has checked the admin's step-up code. A refusal keeps its code.
   */
  moveOff(
    context: CallContext,
    input: {
      readonly fromActivityId: Id<'BusinessActivity'>;
      readonly replacementActivityId: Id<'BusinessActivity'> | null;
      readonly reason: string;
    },
  ): Promise<Result<ActivityMoveResult, ActivityMoveFailure>>;

  usageOf(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'BusinessActivity'>, ActivitySellerUsage>, SellerActivityUnavailable>
  >;
}

/** How many sellers carry an activity and how many have it as their main one. */
export interface ActivitySellerUsage {
  readonly sellerCount: number;
  readonly mainSellerCount: number;
}

/** What moving the sellers off an activity did. */
export interface ActivityMoveResult {
  readonly moved: number;
  readonly mainMoved: number;
}

/** Why the sellers could not be moved: the caller maps these to its own refusals. */
export type ActivityMoveFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export const SELLER_ACTIVITY_READER = Symbol('SELLER_ACTIVITY_READER');
