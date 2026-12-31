// What the routes of the audit check answer (`security/admin/audit-integrity`,
// docs/design/domain/platform-audit.md 8.1); instants are ISO strings, positions in the chain texts.

export const VIEW_PERMISSION = 'security.audit-integrity.view';
/** Protected: a full check reads the whole chain. */
export const RUN_PERMISSION = 'security.audit-integrity.run';
export const INTEGRITY_ENDPOINT = 'security/admin/audit-integrity';
export const CHECKS_ENDPOINT = `${INTEGRITY_ENDPOINT}/checks`;

export const CHECK_VIEWS = ['all', 'problems', 'unfinished', 'by-staff'] as const;
export const CHECK_KINDS = ['full', 'incremental'] as const;
export const CHECK_RESULTS = ['nothing-found', 'problem-found', 'not-finished', 'running'] as const;
export const CHECK_COPIES = ['read', 'recent', 'unreadable', 'not-set-up'] as const;
export const STARTED_BY = ['schedule', 'person'] as const;
export const FINDING_SEVERITIES = ['s1', 's2', 's3'] as const;
/** The kinds of finding, the most serious first. */
export const FINDING_TYPES = [
  ...['chain-broken', 'chain-gap', 'row-mismatch', 'row-missing', 'row-unsealed', 'row-future'],
  ...['row-out-of-range', 'seal-unknown-epoch', 'seal-time-mismatch', 'seal-out-of-order'],
  ...['seal-hash-version', 'seal-out-of-range', 'seal-watermark-future', 'checkpoint-mismatch'],
  ...['checkpoint-out-of-range', 'checkpoint-conflict', 'anchor-mismatch', 'epoch-mismatch'],
  'seal-lagging',
  ...['seal-stalled', 'seal-failed', 'seal-duplicate-row', 'anchor-failed', 'anchor-unreadable'],
  ...['verify-incomplete', 'seal-late-row', 'row-noncanonical'],
] as const;

export type CheckResult = (typeof CHECK_RESULTS)[number];

interface CheckRun {
  readonly id: string;
  readonly kind: (typeof CHECK_KINDS)[number];
  readonly trigger: 'schedule' | 'request';
  readonly requestedBy: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly state: 'running' | 'complete' | 'incomplete' | 'failed' | 'abandoned';
  readonly sealsChecked: number | null;
  readonly findings: number | null;
  readonly anchors: (typeof CHECK_COPIES)[number] | null;
}

export interface CheckRow extends CheckRun {
  readonly result: CheckResult;
  readonly requestedByName: string | null;
}

export interface CheckFinding {
  readonly id: string;
  /** One of {@link FINDING_TYPES}, or `unknown`. */
  readonly type: string;
  readonly severity: (typeof FINDING_SEVERITIES)[number];
  readonly chainSeq: string | null;
  readonly auditLogId: string | null;
  readonly open: boolean;
  readonly foundHere: boolean;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly alertId: string | null;
}

export interface CheckDetail extends CheckRow {
  readonly fromSeq: string | null;
  readonly pinnedHead: string | null;
  /** The findings that were open while it ran, the most serious first; at most 100. */
  readonly found: readonly CheckFinding[];
  readonly foundTotal: number;
}

export interface IntegrityStatus {
  readonly state: 'findings' | 'never' | 'overdue' | 'unfinished' | 'cleared' | 'nothing-found';
  readonly last: CheckRun | null;
  readonly lastComplete: CheckRun | null;
  readonly lastCompleteFull: CheckRun | null;
  readonly openRequest: { readonly requestedBy: string; readonly requestedAt: string } | null;
  readonly nextRequestAt: string | null;
  readonly openFindings: { readonly s1: number; readonly s2: number; readonly s3: number };
  /** Whether a check saw one of them: the sealer reports some, and no check of the list shows those. */
  readonly foundByCheck: boolean;
  /** The last checks are too old, whatever they found. */
  readonly overdue: boolean;
  readonly sealing: {
    readonly state: 'stopped' | 'behind' | 'never' | 'up-to-date';
    readonly lastSealedAt: string | null;
    /** Counted up to {@link MANY_WAITING}. */
    readonly waiting: number;
    readonly oldestWaitingAt: string | null;
  };
  readonly outsideCopy: {
    readonly state:
      'mismatch' | 'unreadable' | 'not-sent' | 'overdue' | 'matches' | 'not-set-up' | 'unknown';
    readonly lastComparedAt: string | null;
  };
}

export const MANY_WAITING = 1000;

/** A check ends within 10 minutes; one that still says `running` after this long died. */
const DEAD_MS = 15 * 60_000;
export const isRunning = (check: IntegrityStatus['last'], now: number): boolean =>
  check?.state === 'running' && now - Date.parse(check.startedAt) < DEAD_MS;
