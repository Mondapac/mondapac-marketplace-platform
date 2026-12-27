import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PointCorrection } from '../../domain/corrections';
import type { EntryKind, InviteSide } from '../../domain/ledger';
import type { PointsMemberFilter, PointsMemberSort } from '../../domain/member-points';

export interface MemberPoints {
  readonly accountId: Id<'Account'>;
  readonly available: bigint;
  readonly pending: bigint;
  readonly joinedAt: Temporal.Instant;
  readonly closedAt: Temporal.Instant | null;
  /** The last entry of the ledger; null before the first. */
  readonly lastChange: { readonly kind: EntryKind; readonly at: Temporal.Instant } | null;
}

/** One entry of a buyer's ledger with where it comes from. */
export interface MemberEntry {
  readonly seq: bigint;
  readonly kind: EntryKind;
  readonly pendingDelta: bigint;
  readonly availableDelta: bigint;
  readonly availableAfter: bigint;
  readonly pendingAfter: bigint;
  readonly at: Temporal.Instant;
  readonly orderId: Id<'Order'> | null;
  /** Of points for an activity or mission: which. */
  readonly activity: string | null;
  /** The points of an invite: which side the buyer was. */
  readonly invite: InviteSide | null;
  /** Extra points a shop gave and pays for. */
  readonly shop: boolean;
  /** Of a SPEND: the kind of the reward. */
  readonly reward: string | null;
  readonly correction: PointCorrection | null;
}

/** The points of the Market's buyers; closed accounts are not in it. */
export interface PointsTotals {
  readonly usable: bigint;
  /** Below zero: what buyers owe after refunds, all together. */
  readonly short: bigint;
  readonly pending: bigint;
  /** Taken for a reward that is still being made. */
  readonly held: bigint;
}

/** What moved in a time; every number is zero or more. */
export interface PointsMoved {
  readonly given: bigint;
  /** Net of points that went back because no reward could be made. */
  readonly used: bigint;
  readonly takenBack: bigint;
  readonly ended: bigint;
  readonly correctedUp: bigint;
  readonly correctedDown: bigint;
}

/** The reads of the members list and of the report (marketing PR 6.6). Every call runs in a unit. */
export interface MemberPointsReader {
  page(
    market: MarketContext,
    filter: PointsMemberFilter,
    sort: PointsMemberSort,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<readonly MemberPoints[]>;
  count(market: MarketContext, filter: PointsMemberFilter): Promise<number>;
  /** The members among the ids, in no order. */
  byIds(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<readonly MemberPoints[]>;
  /** The open accounts with usable points, by id. */
  withPoints(market: MarketContext, limit: number): Promise<readonly Id<'Account'>[]>;
  /** The newest first; `before` is a `seq`. */
  entries(
    market: MarketContext,
    accountId: Id<'Account'>,
    before: bigint | null,
    limit: number,
  ): Promise<readonly MemberEntry[]>;
  totals(market: MarketContext): Promise<PointsTotals>;
  moved(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant): Promise<PointsMoved>;
  /**
   * How many buyers have an entry of the kind in the time, for SPEND only those with points used after
   * what went back; it stops counting at `limit`.
   */
  movers(
    market: MarketContext,
    kind: 'PENDING' | 'SPEND',
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ): Promise<number>;
  /** The usable points whose written end is after `now`, and how many buyers have them. */
  ending(
    market: MarketContext,
    now: Temporal.Instant,
  ): Promise<{ readonly points: bigint; readonly buyers: number }>;
  /** The members, at most `limit`, by id. */
  memberIds(market: MarketContext, limit: number): Promise<readonly Id<'Account'>[]>;
}

export const MEMBER_POINTS_READER = Symbol('MEMBER_POINTS_READER');
