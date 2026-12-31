import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AuditAlertCode } from './audit-alerts';

/** Nest token of the {@link AuditCheckStore}. */
export const AUDIT_CHECK_STORE = Symbol('AUDIT_CHECK_STORE');

export type AuditCheckKind = 'full' | 'incremental';
export type AuditCheckTrigger = 'schedule' | 'request';
/**
 * The copy outside the database: none is bound, all of it was read, the last days of it (an hourly
 * check), or not to the end.
 */
export type AuditAnchorState = 'not-set-up' | 'read' | 'recent' | 'unreadable';

/** Where a finding is, and the hash found there. A condition of the Market has no place. */
export interface AuditFindingPlace {
  readonly epoch: number | null;
  readonly chainSeq: bigint | null;
  readonly auditLogId: string | null;
  readonly observed: Uint8Array | null;
}

export interface NewAuditCheckRun {
  readonly id: Id<'AuditCheckRun'>;
  readonly kind: AuditCheckKind;
  readonly trigger: AuditCheckTrigger;
  /** The admin who asked; null on a scheduled run. */
  readonly requestedBy: string | null;
  readonly startedAt: Temporal.Instant;
}

/** How a run ended; the numbers only with a report. */
export type AuditCheckOutcome =
  | { readonly state: 'failed' }
  | {
      readonly state: 'complete' | 'incomplete';
      readonly fromSeq: bigint | null;
      readonly pinnedHead: bigint | null;
      readonly sealsChecked: number;
      readonly findings: number;
      readonly anchors: AuditAnchorState;
    };

export interface OpenAuditCheckRequest {
  readonly id: string;
  readonly requestedBy: string;
  readonly runId: string | null;
}

/** Which open findings to clear: of these codes, last seen before `notSeenSince`. */
export interface AuditFindingClearance {
  readonly codes: readonly AuditAlertCode[];
  readonly notSeenSince: Temporal.Instant;
  /**
   * The epoch a full check found current and the head it walked to (null: an empty chain). A finding
   * above it is left open; one of an older epoch was looked for as well, as far as that epoch
   * counts. Absent for the conditions, which have no position.
   */
  readonly upTo?: { readonly epoch: number; readonly chainSeq: bigint | null };
}

/**
 * The results of the audit check (docs/design/data/platform.md 11.16), written by the worker only.
 * Implemented in `platform/persistence/audit/` over the open unit's audit models and bound only by
 * `AuditModule`. Every method runs in the caller's open unit.
 */
export interface AuditCheckStore {
  /**
   * Inserts the running row, unless the Market has one already (`began`). A running row that
   * started more than `abandonedAfter` before this run is closed as `abandoned` first; so is one
   * that far in the future, but never one a little ahead, whose process is only faster.
   */
  begin(
    market: MarketContext,
    run: NewAuditCheckRun,
    abandonedAfter: Temporal.Duration,
  ): Promise<{ readonly began: boolean; readonly abandoned: number }>;

  /** Closes a running row; false when it is no longer running (closed as abandoned meanwhile). */
  finish(
    market: MarketContext,
    runId: string,
    at: Temporal.Instant,
    outcome: AuditCheckOutcome,
  ): Promise<boolean>;

  /**
   * When the newest completed full run started, never one dated after `now`. One of a chain that
   * was still empty does not count: the first head is checked, and told outside, within the hour.
   * With `outsideCopy` only a run that compared the chain with the whole outside copy counts, so the
   * first one after the copy is set up does not wait for the day of the last run without it.
   */
  lastCompleteFull(
    market: MarketContext,
    now: Temporal.Instant,
    outsideCopy: boolean,
  ): Promise<Temporal.Instant | null>;

  /** The state of the newest run that did not start after `now`; null without one. */
  newestState(market: MarketContext, now: Temporal.Instant): Promise<string | null>;

  /**
   * Notes that findings of one code are there: a new place is inserted, a known one is seen again,
   * a cleared one is opened again. Answers the ids of the ones that are new or opened again.
   */
  see(
    market: MarketContext,
    code: AuditAlertCode,
    places: readonly AuditFindingPlace[],
    at: Temporal.Instant,
    runId: string | null,
  ): Promise<readonly string[]>;

  /** Notes the security event that told about these findings. */
  alerted(
    market: MarketContext,
    findingIds: readonly string[],
    eventId: string,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Clears findings; answers how many. */
  clear(
    market: MarketContext,
    clearance: AuditFindingClearance,
    at: Temporal.Instant,
  ): Promise<number>;

  /** The open findings of `code` if the newest alert about any of them is before `before`. */
  dueForReminder(
    market: MarketContext,
    code: AuditAlertCode,
    before: Temporal.Instant,
  ): Promise<{ readonly count: number; readonly newestId: string } | null>;

  /** The Market's open request, or null. */
  openRequest(market: MarketContext): Promise<OpenAuditCheckRequest | null>;

  /** Whether a run is still `running` and started at or after `since`. */
  isRunning(market: MarketContext, runId: string, since: Temporal.Instant): Promise<boolean>;

  /** Whether a requested run started after `since` (and not in the future). */
  requestedRunSince(
    market: MarketContext,
    since: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** Names the run that answers a request. */
  attachRun(market: MarketContext, requestId: string, runId: string): Promise<void>;

  /** Closes a request. */
  closeRequest(market: MarketContext, requestId: string, at: Temporal.Instant): Promise<void>;
}
