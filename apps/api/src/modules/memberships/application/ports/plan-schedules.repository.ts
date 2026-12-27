import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ScheduleOutcome, ScheduleState } from '../../domain/plan-schedule';

/** A version set to go live at a time (`memberships.plan_schedules`). */
export interface ScheduleRecord {
  readonly id: Id<'MembershipPlanSchedule'>;
  readonly planId: Id<'MembershipPlan'>;
  /** The frozen version; it is state `scheduled` until the start. */
  readonly planVersionId: Id<'MembershipPlanVersion'>;
  /** The live number the admin compared with, and the one it returns to. */
  readonly baseNumber: number | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly reason: string;
  readonly appliesToMembers: boolean;
  /** The days of notice when it was decided: a later change of the rule does not reach it. */
  readonly noticeDays: number;
  readonly state: ScheduleState;
  /** Null while open. */
  readonly outcome: ScheduleOutcome | null;
  readonly publishedNumber: number | null;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly updatedAt: Temporal.Instant;
  /** Null when the worker did it. */
  readonly updatedBy: Id<'Account'> | null;
}

/** Always scoped by the Market; writes run in the caller's unit, which holds the plan's lock. */
export interface PlanSchedulesRepository {
  /** The open schedule of each plan that has one. */
  openOf(
    market: MarketContext,
    planIds: readonly Id<'MembershipPlan'>[],
  ): Promise<readonly ScheduleRecord[]>;
  /** The open schedules whose start or return has come, earliest first. */
  due(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly ScheduleRecord[]>;
  find(market: MarketContext, id: Id<'MembershipPlanSchedule'>): Promise<ScheduleRecord | null>;
  /** False when the plan has an open schedule. */
  add(market: MarketContext, record: ScheduleRecord): Promise<boolean>;
  /** Writes state, outcome and published number; false when `expected` is no longer the version. */
  move(market: MarketContext, record: ScheduleRecord, expected: number): Promise<boolean>;
}

export const PLAN_SCHEDULES_REPOSITORY = Symbol('PLAN_SCHEDULES_REPOSITORY');
