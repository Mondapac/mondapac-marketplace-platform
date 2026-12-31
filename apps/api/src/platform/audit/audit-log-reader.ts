import type { MarketContext, Temporal } from '@mondapac/shared-kernel';

// The whole audit of one Market, read for the admin Activity page (docs/design/domain/
// platform-audit.md 10, Q4). Platform code: it knows no module, so the consumer resolves views,
// areas and a text search to a list of actions before it asks, and decides which values its viewer
// may see. The sides of a record leave this reader raw, for that one consumer
// ({@link AuditLogReader.entry}, {@link AuditLogReader.records}). A list row holds field NAMES only.

export const AUDIT_LOG_ACTOR_TYPES = ['USER', 'SYSTEM', 'ANONYMOUS'] as const;
export type AuditLogActorType = (typeof AUDIT_LOG_ACTOR_TYPES)[number];

/** The list counts at most this many rows, plus one that says there are more ("10,000+"). */
export const AUDIT_LOG_COUNT_CAP = 10_000;
/** The most rows one read returns, and the most ids {@link AuditLogReader.ids} returns. */
export const MAX_AUDIT_LOG_PAGE = 500;
export const MAX_AUDIT_LOG_IDS = 10_001;
/** The most actions a filter may name (the array cap of ADR-0030). */
export const MAX_AUDIT_LOG_ACTIONS = 1000;

/** Every field is an AND; null leaves it out. */
export interface AuditLogFilter {
  /** At or after, and before. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  readonly actorTypes: readonly AuditLogActorType[] | null;
  /** The account that acted (a UUID). */
  readonly actorId: string | null;
  /** The action is one of these; an empty list matches nothing. */
  readonly actions: readonly string[] | null;
  /** The record that was changed. */
  readonly targetType: string | null;
  readonly targetId: string | null;
  /** Every row of one request, job run or event. */
  readonly correlationId: string | null;
  /**
   * The rows about one seller: the seller is the target, or a side names it as `sellerId`,
   * `ownerSellerId` (a promotion of the seller) or `referringSellerId` (the shop that invited it).
   */
  readonly sellerId: string | null;
  /**
   * The rows about one pasted id: all that `sellerId` finds, and the row with that id, the rows
   * of that account and the rows of that request.
   */
  readonly aboutId: string | null;
}

export const EMPTY_AUDIT_LOG_FILTER: AuditLogFilter = Object.freeze({
  from: null,
  to: null,
  actorTypes: null,
  actorId: null,
  actions: null,
  targetType: null,
  targetId: null,
  correlationId: null,
  sellerId: null,
  aboutId: null,
});

/** The place of a row in the order of time; the id decides between rows of one millisecond. */
export interface AuditLogCursor {
  readonly occurredAt: Temporal.Instant;
  readonly id: string;
}

export interface AuditLogWindow {
  readonly direction: 'asc' | 'desc';
  /** Rows after this one in the direction; null from the first. */
  readonly after: AuditLogCursor | null;
  readonly offset: number;
  readonly limit: number;
}

export interface AuditLogRow {
  readonly id: string;
  readonly occurredAt: Temporal.Instant;
  readonly actorType: AuditLogActorType;
  readonly actorId: string | null;
  readonly actingAsId: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly correlationId: string;
  /** The names of the fields that differ between the sides, sorted. Names only. */
  readonly fields: readonly string[];
}

/** The seal of a row in the newest chain epoch that holds it. */
export interface AuditLogSealInfo {
  readonly epoch: number;
  /** 1, 2, 3, ... in the epoch. */
  readonly chainSeq: number;
  readonly sealedAt: Temporal.Instant;
}

/** A row with its sides. They are raw: the consumer shows only what its viewer may see. */
export interface AuditLogRecord extends AuditLogRow {
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
}

/** One record in full. */
export interface AuditLogEntry extends AuditLogRecord {
  /** Null while the row waits for the sealer. */
  readonly seal: AuditLogSealInfo | null;
}

/** An own earlier row of an account: what it did to one target since a moment. */
export interface AuditLogOwnAct {
  readonly actorId: string;
  readonly action: string;
  readonly targetId: string;
  readonly since: Temporal.Instant;
}

/**
 * Reads the audit of the context's Market in the caller's open unit. The unit is READ-ONLY for
 * every method but {@link hasOwnAct}, which also runs in a read-write one: some reads go through
 * the raw read port (ADR-0030), which refuses a unit that writes. Bound for one consumer through
 * `PersistenceModule.auditLogReaderFor('<module>')`, which accepts only
 * {@link AUDIT_LOG_CONSUMERS}; that module's use case checks its own protected key first. A filter
 * the reader cannot run throws {@link AuditLogRefusedError} (a programming error: the use case
 * validates its input).
 */
export interface AuditLogReader {
  /** One page by time. */
  page(
    market: MarketContext,
    filter: AuditLogFilter,
    window: AuditLogWindow,
  ): Promise<readonly AuditLogRow[]>;
  /** How many rows match, up to {@link AUDIT_LOG_COUNT_CAP} + 1 (which means "more"). */
  count(market: MarketContext, filter: AuditLogFilter): Promise<number>;
  /** The ids of the matching rows by time, at most `max`. */
  ids(
    market: MarketContext,
    filter: AuditLogFilter,
    direction: 'asc' | 'desc',
    max: number,
  ): Promise<readonly string[]>;
  /** The rows of `ids` in that order, at most {@link MAX_AUDIT_LOG_PAGE}; an unknown id is absent. */
  byIds(market: MarketContext, ids: readonly string[]): Promise<readonly AuditLogRow[]>;
  /** As {@link byIds}, with the sides of each row: for a file of records. */
  records(market: MarketContext, ids: readonly string[]): Promise<readonly AuditLogRecord[]>;
  /** One record, or null when the Market has none with that id. */
  entry(market: MarketContext, id: string): Promise<AuditLogEntry | null>;
  /** Whether the account already did `action` to the target since the moment. */
  hasOwnAct(market: MarketContext, act: AuditLogOwnAct): Promise<boolean>;
}

export type AuditLogRefusal = 'catalogue-not-sealed' | 'filter-invalid' | 'window-invalid';

export class AuditLogRefusedError extends Error {
  override readonly name = 'AuditLogRefusedError';
  constructor(readonly reason: AuditLogRefusal) {
    super(`The audit log reader refused: ${reason}`);
  }
}

/** The modules that may bind an {@link AuditLogReader}; one more is a reviewed change (Hassan). */
export const AUDIT_LOG_CONSUMERS: readonly string[] = ['security'];

/** Nest token of the consumer's {@link AuditLogReader}; never exported by the module. */
export const AUDIT_LOG_READER = Symbol('AUDIT_LOG_READER');

/**
 * The side fields that name a seller, decided one by one: `sellerId` has its own two indexes; the
 * others are rare and are read through the actions that declare them. A new field whose name ends
 * in `SellerId` fails the contract test until it is added here or refused there.
 */
export const RARE_SELLER_FIELDS = ['ownerSellerId', 'referringSellerId'] as const;
