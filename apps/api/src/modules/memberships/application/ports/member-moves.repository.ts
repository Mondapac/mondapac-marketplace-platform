import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MemberId } from './members.repository';

export interface MoveItem {
  readonly memberId: MemberId;
  readonly sourceId: Id<'MembershipSource'>;
  /** The grant it took the place of; null when the member had none. */
  readonly replacedSourceId: Id<'MembershipSource'> | null;
}

/** Several buyers put on one plan at once. */
export interface MoveRecord {
  readonly id: Id<'MembershipMove'>;
  readonly programId: Id<'MembershipProgram'>;
  readonly planId: Id<'MembershipPlan'>;
  readonly endsAt: Temporal.Instant;
  readonly reason: string;
  readonly members: number;
  readonly movedAt: Temporal.Instant;
  readonly movedBy: Id<'Account'>;
  /** The System request whose approval made it. */
  readonly requestId: Id<'SystemRequest'> | null;
  readonly undone: { readonly at: Temporal.Instant; readonly by: Id<'Account'> } | null;
}

/** `memberships.member_moves`, `.member_move_items` and `.grant_days`. Runs inside a unit. */
export interface MemberMovesRepository {
  /** How many members the admin gave a plan on the day so far. */
  usedOn(market: MarketContext, admin: Id<'Account'>, day: Temporal.PlainDate): Promise<number>;
  /**
   * Adds `members` to the admin's day unless that passes `limit`; false, with nothing added, when it
   * would. The row stays locked to the end of the unit, so requests at once are counted one by one.
   */
  take(
    market: MarketContext,
    admin: Id<'Account'>,
    day: Temporal.PlainDate,
    members: number,
    limit: number,
  ): Promise<boolean>;
  add(market: MarketContext, move: MoveRecord, items: readonly MoveItem[]): Promise<void>;
  find(market: MarketContext, id: Id<'MembershipMove'>): Promise<MoveRecord | null>;
  items(market: MarketContext, id: Id<'MembershipMove'>): Promise<readonly MoveItem[]>;
  /** The newest moves of the Market. */
  recent(market: MarketContext, limit: number): Promise<readonly MoveRecord[]>;
  /** False when it is undone already. Call it first: it is the lock that orders two undos. */
  markUndone(
    market: MarketContext,
    id: Id<'MembershipMove'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
}

export const MEMBER_MOVES_REPOSITORY = Symbol('MEMBER_MOVES_REPOSITORY');
