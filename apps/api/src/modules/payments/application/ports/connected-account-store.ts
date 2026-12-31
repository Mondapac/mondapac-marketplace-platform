import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AccountSnapshot, AccountStatus } from '../../domain/connected-account';
import type { ChangeKind } from '../../domain/payout-change';

/** The payout schedule payments last set (or marked to be set again); null = never touched. */
export type AppliedSchedule = 'manual' | 'normal';

/** One change of the seller's payout destination: when, what kind, and the waiting period. */
export interface PayoutChangeRecord {
  readonly id: string;
  readonly kind: ChangeKind;
  readonly detectedAt: Temporal.Instant;
  readonly coolingOffUntil: Temporal.Instant | null;
}

/** A change as it is stored: no bank detail, no Stripe id. */
export interface NewPayoutChange extends PayoutChangeRecord {
  /**
   * The Stripe event that reported it: stored once, so a repeated event adds nothing. Null only
   * for a change the live check found before a transfer, which no event reported.
   */
  readonly sourceEventId: string | null;
  readonly detectedBy: 'webhook' | 'live-check';
  /**
   * The hash of the account's default external account after the change, written in the same
   * statement as the change: a different value under the same key version has no other way in.
   */
  readonly externalAccountHmac?: string;
}

/** A seller's connected account as stored. */
export interface ConnectedAccountRecord {
  readonly sellerId: string;
  /** Null until Stripe has answered the create call. */
  readonly accountRef: string | null;
  readonly status: AccountStatus;
  readonly detailsSubmitted: boolean;
  readonly transfersActive: boolean;
  readonly payoutsEnabled: boolean;
  readonly requirementsDue: number;
  readonly requirementsPastDue: boolean;
  readonly lastReadAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  /** The end of the waiting period after the latest bank change, or null. */
  readonly coolingOffUntil: Temporal.Instant | null;
  /** Stripe payouts are kept manual until this instant, or null. */
  readonly payoutsPausedUntil: Temporal.Instant | null;
  readonly payoutScheduleApplied: AppliedSchedule | null;
  /** Counts the times a seller's undo of the pause was found; part of the schedule write key. */
  readonly payoutScheduleRevision: number;
  /** The latest change; null before any. */
  readonly lastChangeId: string | null;
  /**
   * `hmac-sha256:k<version>:<hex>` of the default external account's Stripe id (package 6c), or
   * null until a re-read stamped it. Never the id, never bank data.
   */
  readonly externalAccountHmac: string | null;
  /** Which account of the seller this is: 1, and one more for each that replaced a closed one. */
  readonly accountSeq: number;
  /** When the account was closed at Stripe; null too for one that Stripe only rejected. */
  readonly closedAt: Temporal.Instant | null;
  /** A replacement whose first bank account nobody has seen yet: nothing is sent to it. */
  readonly firstBankPending: boolean;
}

/**
 * The connected accounts of one Market (`payments.connected_accounts`). Every method runs inside
 * the caller's unit of work and is scoped by the Market.
 */
export interface ConnectedAccountStore {
  /** The seller's account row, or null. */
  find(market: MarketContext, sellerId: string): Promise<ConnectedAccountRecord | null>;

  /** The account row by Stripe's id, or null. */
  findByRef(market: MarketContext, accountRef: string): Promise<ConnectedAccountRecord | null>;

  /**
   * Like {@link lockForTransfer}, by Stripe's id: null when no row holds this account now. What an event
   * says of an account is stored under this lock, so a replacement cannot get in between.
   */
  lockByRef(
    market: MarketContext,
    accountRef: string,
    at: Temporal.Instant,
  ): Promise<ConnectedAccountRecord | null>;

  /** Stores the seller's row (status `not-started`, no Stripe id) once; false when it exists. */
  insert(market: MarketContext, sellerId: string, at: Temporal.Instant): Promise<boolean>;

  /** Sets the Stripe id once; false when an id is already stored. */
  linkRef(
    market: MarketContext,
    sellerId: string,
    accountRef: string,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Stores what a read of the account showed, unless a read at the same time or later is already
   * stored. False when nothing changed.
   */
  applyRead(
    market: MarketContext,
    sellerId: string,
    snapshot: AccountSnapshot,
    status: AccountStatus,
    readAt: Temporal.Instant,
  ): Promise<boolean>;

  /** The stored account of each of these sellers (at most 100): absent sellers are left out. */
  recordsOf(
    market: MarketContext,
    sellerIds: readonly string[],
  ): Promise<ReadonlyMap<string, ConnectedAccountRecord>>;

  /**
   * Stores a change and moves the waiting period to `until`, and the pause too unless it already ends
   * later (a reported change), only while the account's latest change is still `expectedLastChangeId`. `duplicate` when the source event
   * is stored already; `conflict` when another change got there first (nothing is written).
   */
  recordChange(
    market: MarketContext,
    sellerId: string,
    change: NewPayoutChange,
    expectedLastChangeId: string | null,
    until: Temporal.Instant | null,
    at: Temporal.Instant,
  ): Promise<'recorded' | 'duplicate' | 'conflict'>;

  /**
   * The account is lost: `rejected` (final), nothing active. With `closed` Stripe has shut it for good
   * and it can be replaced. `ended`: the state ended now. `confirmed`: it had ended before, only the
   * closing is new. `already`: nothing is new, or the seller's row holds another account by now.
   */
  markClosed(
    market: MarketContext,
    account: { readonly sellerId: string; readonly accountRef: string },
    closed: boolean,
    at: Temporal.Instant,
  ): Promise<'ended' | 'confirmed' | 'already'>;

  /**
   * Puts the closed account away and starts the seller's row again with the next number and no Stripe id.
   * The waiting period, the pause and the history stay. The database refuses it for an account that is not
   * closed and while a report is open. False when the row moved.
   */
  replaceClosed(
    market: MarketContext,
    closed: ConnectedAccountRecord,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Whether this Stripe id is a closed account that was replaced: nothing of it counts any more. */
  isReplaced(market: MarketContext, accountRef: string): Promise<boolean>;

  /**
   * Moves the end of the pause from `from` to `until`; false when it is not `from` any more. The
   * database refuses an earlier end, but for a report that the owner withdrew and an admin settled.
   */
  movePause(
    market: MarketContext,
    sellerId: string,
    from: Temporal.Instant | null,
    until: Temporal.Instant,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Takes the account row's lock for the rest of the unit (a concurrent webhook unit waits) and
   * returns the committed row, or null when the seller has none.
   */
  lockForTransfer(
    market: MarketContext,
    sellerId: string,
    at: Temporal.Instant,
  ): Promise<ConnectedAccountRecord | null>;

  /**
   * Stores the hash while the stored value is still `expected` (null = never stamped). Refused
   * (`needs-change`, nothing written) when it would replace a value with a different one under
   * the same key version: that needs a change row, through `recordChange`. `conflict` when the
   * stored value moved.
   */
  stampExternalAccountHmac(
    market: MarketContext,
    sellerId: string,
    expected: string | null,
    next: string,
    at: Temporal.Instant,
  ): Promise<'stamped' | 'conflict' | 'needs-change'>;

  /** The latest changes of the seller, newest first. */
  changesOf(
    market: MarketContext,
    sellerId: string,
    limit: number,
  ): Promise<readonly PayoutChangeRecord[]>;

  /**
   * A read showed the schedule is not manual while payouts should be paused, or a report asks for a
   * pause whatever a write in flight says: the pause is to be
   * written again (applied state back to `normal`, revision up), whatever the applied state was.
   */
  markRepause(market: MarketContext, sellerId: string, at: Temporal.Instant): Promise<boolean>;

  /** Accounts with a Stripe id, not closed by Stripe, whose applied schedule differs from the wanted one at `now`. */
  dueForScheduleSync(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly ConnectedAccountRecord[]>;

  /**
   * Records the schedule just written to Stripe, only while the account's latest change and
   * revision are still the ones the write was made for. False (nothing stored) when they moved:
   * the next run decides again.
   */
  markScheduleApplied(
    market: MarketContext,
    sellerId: string,
    applied: AppliedSchedule,
    at: Temporal.Instant,
    expected: { readonly lastChangeId: string; readonly revision: number },
  ): Promise<boolean>;

  /**
   * Stripe answered a schedule write with an error, which it keeps for the key: the revision goes
   * up (only while it is still `expectedRevision`) so the next run uses a new key.
   */
  bumpScheduleRevision(
    market: MarketContext,
    sellerId: string,
    expectedRevision: number,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

export const CONNECTED_ACCOUNT_STORE = Symbol('CONNECTED_ACCOUNT_STORE');
