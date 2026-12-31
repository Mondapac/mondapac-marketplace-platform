import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AuditAnchorState, AuditCheckKind, AuditCheckTrigger } from './audit-check-store';
import type { AuditAlertCode } from './audit-alerts';
import type { AuditFindingSeverity } from './audit-finding-policy';

/** The module that may bind {@link AuditChecks}: its use cases check their own protected keys. */
export const AUDIT_CHECK_CONSUMERS: readonly string[] = ['security'];

/** Nest token of the {@link AuditChecks}; never exported by a module. */
export const AUDIT_CHECKS = Symbol('AUDIT_CHECKS');

export type AuditCheckRunState = 'running' | 'complete' | 'incomplete' | 'failed' | 'abandoned';

export interface AuditCheckRunView {
  readonly id: string;
  readonly kind: AuditCheckKind;
  readonly trigger: AuditCheckTrigger;
  readonly requestedBy: string | null;
  readonly startedAt: Temporal.Instant;
  readonly finishedAt: Temporal.Instant | null;
  readonly state: AuditCheckRunState;
  readonly sealsChecked: number | null;
  readonly findings: number | null;
  readonly anchors: AuditAnchorState | null;
}

export interface AuditCheckRequestView {
  readonly requestedBy: string;
  readonly requestedAt: Temporal.Instant;
}

/** How far the sealer is: a row waits for its seal for some seconds in a healthy Market. */
export interface AuditSealingReading {
  readonly lastSealedAt: Temporal.Instant | null;
  /** Rows above the last seal, counted up to {@link MAX_WAITING_ROWS}. */
  readonly waiting: number;
  readonly oldestWaitingAt: Temporal.Instant | null;
}
export const MAX_WAITING_ROWS = 1000;

/** What the runs say about the copy outside the database. */
export interface AuditOutsideCopyReading {
  /** Of the newest run that says something about it; null before the first. */
  readonly state: AuditAnchorState | null;
  /** The start of the newest run that compared the chain with it, in whole or the last days. */
  readonly lastComparedAt: Temporal.Instant | null;
}

/** What the tables say now. A run or request dated after `now` is left out. */
export interface AuditCheckReading {
  readonly last: AuditCheckRunView | null;
  /** The newest one that is not running: how the check before a running one ended. */
  readonly lastEnded: AuditCheckRunView | null;
  readonly lastComplete: AuditCheckRunView | null;
  /** Of a chain with records; one that read the whole copy outside, once there is one. */
  readonly lastCompleteFull: AuditCheckRunView | null;
  readonly openRequest: AuditCheckRequestView | null;
  /** The newest request, open or closed. */
  readonly lastRequestAt: Temporal.Instant | null;
  readonly openFindings: Readonly<Record<AuditFindingSeverity, number>>;
  /** Whether a run saw one of them; the sealer reports some itself. */
  readonly foundByCheck: boolean;
  /** The codes of the open findings, as they are stored. */
  readonly openCodes: readonly string[];
  readonly sealing: AuditSealingReading;
  readonly outsideCopy: AuditOutsideCopyReading;
}

/** A run says its position range too when one is opened. */
export interface AuditCheckRunDetail extends AuditCheckRunView {
  readonly fromSeq: bigint | null;
  readonly pinnedHead: bigint | null;
}

/** One problem of the log. The sealer reports some of them itself, outside any run. */
export interface AuditCheckFindingView {
  readonly id: string;
  /** As stored; a newer worker may write one that this build does not know. */
  readonly code: string;
  readonly severity: AuditFindingSeverity;
  readonly chainSeq: bigint | null;
  readonly auditLogId: string | null;
  readonly open: boolean;
  readonly firstSeenAt: Temporal.Instant;
  readonly lastSeenAt: Temporal.Instant;
  readonly firstRunId: string | null;
  /** The newest security event about it. */
  readonly alertEventId: string | null;
}

export type AuditCheckSort = 'started' | 'records' | 'findings';

/** The conditions of the list of runs; all of them hold. */
export interface AuditCheckFilter {
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  readonly kind: AuditCheckKind | null;
  readonly trigger: AuditCheckTrigger | null;
  readonly copy: AuditAnchorState | null;
  /** Null: whatever they found. */
  readonly found: boolean | null;
  /** Null: however they ended. */
  readonly states: readonly AuditCheckRunState[] | null;
  /** A run still `running` that started before this died: it matches `abandoned`, not `running`. */
  readonly deadBefore: Temporal.Instant;
  /** A finding of one of these codes was open while the run went on. */
  readonly codes: readonly AuditAlertCode[] | null;
  /** The id of a run, or of a record or a position with a finding open while the run went on. */
  readonly about: { readonly id: string } | { readonly chainSeq: bigint } | null;
}

/** More spans of time than one question may name: the reader asks for a shorter time. */
export const MAX_FINDING_SPANS = 500;

/**
 * The results of the audit check as a module sees them (docs/design/data/platform.md 11.16): read
 * them, and ask for a check. Every method runs in the caller's open unit.
 */
export interface AuditChecks {
  read(market: MarketContext, now: Temporal.Instant): Promise<AuditCheckReading>;

  /** One page of the runs, and how many there are in all when `counted`. */
  list(
    market: MarketContext,
    filter: AuditCheckFilter,
    page: {
      readonly sort: AuditCheckSort;
      readonly direction: 'asc' | 'desc';
      readonly offset: number;
      readonly limit: number;
      readonly counted: boolean;
    },
  ): Promise<
    { readonly rows: readonly AuditCheckRunView[]; readonly total: number | null } | 'too-wide'
  >;

  /** The runs of the Market among `ids` (others are left out). */
  byIds(market: MarketContext, ids: readonly string[]): Promise<readonly AuditCheckRunDetail[]>;

  /**
   * The findings that were open while a run went on, the worst first and then the newest, and how
   * many there are. By time, not by the ids of the runs: a finding names only the first and the last
   * run that saw it.
   */
  findingsDuring(
    market: MarketContext,
    run: Pick<AuditCheckRunView, 'startedAt' | 'finishedAt'>,
    limit: number,
  ): Promise<{ readonly findings: readonly AuditCheckFindingView[]; readonly total: number }>;

  /** Inserts a request; false when one is open. The worker answers it. */
  request(
    market: MarketContext,
    request: {
      readonly id: Id<'AuditCheckRequest'>;
      readonly requestedBy: string;
      readonly at: Temporal.Instant;
    },
  ): Promise<boolean>;
}
