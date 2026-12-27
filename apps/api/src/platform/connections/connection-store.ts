import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ConnectionCheckOutcome } from './connection-probe';
import type { ConnectionScope } from './connection-service';

/** What an admin did to a connection. */
export const CONNECTION_ACTIONS = [
  'saved',
  'replaced',
  'restored',
  'removed',
  'leaked',
  'confirmed',
] as const;
export type ConnectionAction = (typeof CONNECTION_ACTIONS)[number];

/** What is in force for one service; `currentValueId` null: switched off. */
export interface ConnectionRecord {
  readonly id: Id<'ServiceConnection'>;
  readonly service: string;
  readonly scope: ConnectionScope;
  readonly version: number;
  readonly lastAction: ConnectionAction;
  readonly currentValueId: Id<'ServiceConnectionValue'> | null;
  readonly previousValueId: Id<'ServiceConnectionValue'> | null;
  /**
   * The last set whose account an admin confirmed. It counts only while it is the set in force; a
   * replacement leaves it where it is, so restoring that set needs no second confirmation.
   */
  readonly confirmedValueId: Id<'ServiceConnectionValue'> | null;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** The secrets of one entered set, as stored: nothing here is readable without the wrapping key. */
export interface SealedConnectionValues {
  readonly wrappedKey: string;
  readonly wrappingKeyId: string;
  readonly fields: Readonly<Record<string, string>>;
}

export interface ConnectionValueRecord {
  readonly id: Id<'ServiceConnectionValue'>;
  readonly service: string;
  readonly seenVersion: number;
  /** Null once erased. */
  readonly sealed: SealedConnectionValues | null;
  readonly hints: Readonly<Record<string, string | null>>;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly appliedAt: Temporal.Instant | null;
  readonly expiresAt: Temporal.Instant | null;
}

export interface ConnectionChange {
  readonly record: ConnectionRecord;
  /** When the set that stays for a restore ends; null when none stays. */
  readonly previousExpiresAt: Temporal.Instant | null;
}

export interface ConnectionHistoryRecord {
  readonly version: number;
  readonly action: ConnectionAction;
  /** The hints of the set in force after the change; null after a removal. */
  readonly hints: Readonly<Record<string, string | null>> | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

/** The last test of one set of values. */
export interface ConnectionCheckRecord {
  readonly service: string;
  /** Null: the server's own value. */
  readonly valueId: Id<'ServiceConnectionValue'> | null;
  readonly outcome: ConnectionCheckOutcome;
  readonly checkedAt: Temporal.Instant;
  readonly checkedBy: Id<'Account'>;
}

/** The first event that came signed with one secret of one set of values. */
export interface ConnectionFirstEvent {
  readonly service: string;
  readonly field: string;
  readonly valueId: Id<'ServiceConnectionValue'>;
  readonly firstEventAt: Temporal.Instant;
}

/** The five connection tables (ADR-0080). Every method runs in the open unit and in one Market. */
export interface ConnectionStore {
  list(market: MarketContext): Promise<readonly ConnectionRecord[]>;
  find(market: MarketContext, service: string): Promise<ConnectionRecord | null>;
  values(
    market: MarketContext,
    ids: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionValueRecord[]>;
  /**
   * Makes the writers of one service wait for each other until the unit ends. A unit that changes a
   * service calls it before the reads it decides on.
   */
  lock(market: MarketContext, service: string): Promise<void>;
  /** Adds a draft and erases every other draft of the service. */
  addDraft(market: MarketContext, draft: ConnectionValueRecord): Promise<void>;
  /**
   * Writes the next version with its history row, marks the set in force as applied and without an end,
   * gives the previous one its end, and erases what neither points to. False when another change took
   * the version first or the set to put in force is erased; the caller then rolls the unit back.
   */
  apply(market: MarketContext, change: ConnectionChange): Promise<boolean>;
  /** Erases every set whose end has passed; answers how many. */
  eraseExpired(market: MarketContext, now: Temporal.Instant): Promise<number>;
  /** The latest changes first. */
  history(
    market: MarketContext,
    service: string,
    limit: number,
  ): Promise<readonly ConnectionHistoryRecord[]>;
  /** The last test of each of these sets, and of the server's own values. */
  checks(
    market: MarketContext,
    valueIds: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionCheckRecord[]>;
  /** Keeps the outcome of a test in place of the set's last one. */
  saveCheck(
    market: MarketContext,
    id: Id<'ServiceConnectionCheck'>,
    check: ConnectionCheckRecord,
  ): Promise<void>;
  /** The first signed event of each secret of these sets, and of the server's own values. */
  firstEvents(
    market: MarketContext,
    valueIds: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionFirstEvent[]>;
  /** Keeps a first event; one that is already there stays. */
  saveFirstEvent(
    market: MarketContext,
    id: Id<'ServiceConnectionEvent'>,
    event: ConnectionFirstEvent,
  ): Promise<void>;
}

/** Nest token of the {@link ConnectionStore}; only `settings` and `platform/connections` take it. */
export const CONNECTION_STORE = Symbol('CONNECTION_STORE');
