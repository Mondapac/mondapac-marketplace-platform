import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** Months of a plan of the buyers' club, paid with points. */
export interface PlanMonthsOrder {
  /** The one-time key: the same redemption gives the same months once, however often it is asked. */
  readonly redemptionId: Id<'LoyaltyRedemption'>;
  readonly accountId: Id<'Account'>;
  readonly planId: Id<'MembershipPlan'>;
  readonly months: number;
  /** Takes the place of the plan's own number of free deliveries a month (R18); null: the plan's. */
  readonly freeDeliveriesPerMonth: number | null;
  /** The months are counted from here, never from the moment of the call. */
  readonly requestedAt: Temporal.Instant;
}

export interface GivenPlanMonths {
  readonly sourceId: Id<'MembershipSource'>;
}

/**
 * `retry: false`: nothing was given for this redemption and nothing will be, so the points go back.
 * `retry: true`: not known; ask again with the same order.
 */
export interface PlanMonthsRefusal {
  readonly retry: boolean;
  readonly code: string;
}

/** A plan as the buyer's site shows it. */
export interface NamedPlan {
  readonly id: Id<'MembershipPlan'>;
  /** By language code; the site picks the buyer's. */
  readonly names: Readonly<Record<string, string>>;
  readonly tone: 'neutral' | 'bronze' | 'silver' | 'gold' | 'brand';
}

/**
 * What memberships does for the points program (marketing PR 6.3): months of a level taken with
 * points. Not exposed over HTTP.
 */
export interface MembershipsRewardsFacade {
  /**
   * For each plan, whether it would give the signed-in buyer anything now: it is in force and for this
   * buyer, who has neither it nor a higher one. False too for anything that is not known. Rule
   * `own-resources`.
   */
  ownPlanMonthsOffered(
    context: CallContext,
    planIds: readonly Id<'MembershipPlan'>[],
  ): Promise<readonly boolean[]>;
  /**
   * How to name these plans to the signed-in buyer. One that the buyer may not hear of (by invitation,
   * never published) or that cannot be read is absent. Rule `own-resources`.
   */
  ownPlanNames(
    context: CallContext,
    planIds: readonly Id<'MembershipPlan'>[],
  ): Promise<readonly NamedPlan[]>;
  /** Gives the months; the level a buyer earned goes on beside them. Rule `system`. */
  givePlanMonths(
    context: CallContext,
    order: PlanMonthsOrder,
  ): Promise<Result<GivenPlanMonths, PlanMonthsRefusal>>;
}

/** Nest token of the {@link MembershipsRewardsFacade}, provided and exported by `MembershipsModule`. */
export const MEMBERSHIPS_REWARDS_FACADE = Symbol('MEMBERSHIPS_REWARDS_FACADE');
