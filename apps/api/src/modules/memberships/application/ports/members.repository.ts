import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { EndReason, SourceKind } from '../../domain/evaluation/decide-membership';

/** A buyer's account or a seller, by the audience of the program. */
export type MemberId = Id<'Account'> | Id<'Seller'>;

export interface MemberPause {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
  readonly reason: string;
}

/** A buyer's purchases of the last `days` days, in minor units of the Market's currency. */
export interface MemberActivity {
  readonly days: number;
  readonly spendMinor: bigint;
  readonly orders: number;
}

/** The plan of a member as the last evaluation found it. */
export interface MemberRecord {
  readonly memberId: MemberId;
  readonly programId: Id<'MembershipProgram'>;
  /** Null when the member is on no plan of the program. */
  readonly plan: {
    readonly id: Id<'MembershipPlan'>;
    readonly kind: SourceKind | 'default';
    readonly since: Temporal.Instant;
    readonly until: Temporal.Instant | null;
  } | null;
  /** Set while an admin has stopped the program for this buyer; `plan` is then null. */
  readonly pause: MemberPause | null;
  /** What the last evaluation that could read it found; null before the first. */
  readonly activity: MemberActivity | null;
  readonly reviewAt: Temporal.Instant | null;
  readonly evaluatedAt: Temporal.Instant;
  readonly version: number;
}

/** A way in that has not been ended. */
export interface SourceRecord {
  readonly id: Id<'MembershipSource'>;
  readonly memberId: MemberId;
  readonly programId: Id<'MembershipProgram'>;
  readonly planId: Id<'MembershipPlan'>;
  /** Null: always the live version of the plan. */
  readonly planVersionId: Id<'MembershipPlanVersion'> | null;
  readonly kind: SourceKind;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  /** An admin's reason. */
  readonly reason: string | null;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'> | null;
  /** Of a way in of the kind `points`, and only of that one. */
  readonly points?: PointsGrant;
}

/** What months of a plan that were taken with points keep (marketing PR 6.3). */
export interface PointsGrant {
  /** The redemption in loyalty; one redemption gives one way in. */
  readonly redemptionId: Id<'LoyaltyRedemption'>;
  /** Takes the place of the plan's own number of free deliveries a month (R18); null: the plan's. */
  readonly freeDeliveriesPerMonth: number | null;
}

export interface PlanChangeRecord {
  readonly id: Id<'MembershipChange'>;
  readonly memberId: MemberId;
  readonly programId: Id<'MembershipProgram'>;
  readonly from: Id<'MembershipPlan'> | null;
  readonly to: Id<'MembershipPlan'> | null;
  readonly kind: SourceKind | 'default' | null;
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'> | null;
}

export interface MemberState {
  readonly memberId: MemberId;
  readonly member: MemberRecord | null;
  /** The open ways in, oldest first. */
  readonly sources: readonly SourceRecord[];
}

export interface MemberKey {
  readonly programId: Id<'MembershipProgram'>;
  readonly memberId: MemberId;
}

/** `memberships.members`, `.member_sources`, `.member_changes`. Every call runs inside a unit. */
export interface MembersRepository {
  state(market: MarketContext, key: MemberKey): Promise<MemberState>;
  /** {@link state} of several members of one program, each answered, in the order asked. */
  states(
    market: MarketContext,
    programId: Id<'MembershipProgram'>,
    memberIds: readonly MemberId[],
  ): Promise<readonly MemberState[]>;
  /** The ways in that began at or before `at`, ended ones too, with when they ended. */
  sourcesBegunBy(
    market: MarketContext,
    key: MemberKey,
    at: Temporal.Instant,
  ): Promise<readonly (SourceRecord & { readonly endedAt: Temporal.Instant | null })[]>;
  /** Ways in by id, ended ones too. */
  sourcesById(
    market: MarketContext,
    ids: readonly Id<'MembershipSource'>[],
  ): Promise<readonly SourceRecord[]>;
  /** The way in a redemption of points made, an ended one too; null when it made none. */
  sourceOfRedemption(
    market: MarketContext,
    redemptionId: Id<'LoyaltyRedemption'>,
  ): Promise<SourceRecord | null>;
  /** The newest plan changes of the member in every program. */
  changesOf(
    market: MarketContext,
    memberId: MemberId,
    limit: number,
  ): Promise<readonly PlanChangeRecord[]>;
  /**
   * Writes the member's row, at version 1 when `expected` is null. False when another unit wrote it
   * meanwhile: the caller must write nothing. Call it before any other write of the member, so it
   * is the lock that orders them.
   */
  save(market: MarketContext, record: MemberRecord, expected: number | null): Promise<boolean>;
  addSource(market: MarketContext, record: SourceRecord): Promise<void>;
  /** False when it is ended already. */
  endSource(
    market: MarketContext,
    id: Id<'MembershipSource'>,
    at: Temporal.Instant,
    reason: EndReason,
  ): Promise<boolean>;
  addChange(market: MarketContext, record: PlanChangeRecord): Promise<void>;
  /** The member's newest change of plan in the program; null when there was none. */
  lastChange(market: MarketContext, key: MemberKey): Promise<PlanChangeRecord | null>;
  /**
   * The members to look at again, in key order after `after`: their review time has come, or their
   * program is on and nobody looked since `staleBefore`.
   */
  due(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
    after: MemberKey | null,
    limit: number,
  ): Promise<readonly MemberKey[]>;
  /**
   * How many members have the plan now, and the versions that open ways in to it hold (a way in that
   * follows the live version is not among them).
   */
  onPlan(
    market: MarketContext,
    planId: Id<'MembershipPlan'>,
  ): Promise<{
    readonly members: number;
    readonly versionIds: readonly Id<'MembershipPlanVersion'>[];
  }>;
  /** Every row of the member: sources, plans, history and places in bulk moves (account erasure). */
  removeAllOf(market: MarketContext, memberId: MemberId): Promise<number>;
}

export const MEMBERS_REPOSITORY = Symbol('MEMBERS_REPOSITORY');
