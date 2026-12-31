import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AuditAnchorState, AuditCheckKind, AuditCheckTrigger } from './audit-check-store';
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

/** What the tables say now. A run or request dated after `now` is left out. */
export interface AuditCheckReading {
  readonly last: AuditCheckRunView | null;
  /** The newest one that is not running: how the check before a running one ended. */
  readonly lastEnded: AuditCheckRunView | null;
  readonly lastComplete: AuditCheckRunView | null;
  readonly lastCompleteFull: AuditCheckRunView | null;
  readonly openRequest: AuditCheckRequestView | null;
  /** The newest request, open or closed. */
  readonly lastRequestAt: Temporal.Instant | null;
  readonly openFindings: Readonly<Record<AuditFindingSeverity, number>>;
}

/**
 * The results of the audit check as a module sees them (docs/design/data/platform.md 11.16): read
 * them, and ask for a check. Every method runs in the caller's open unit.
 */
export interface AuditChecks {
  read(market: MarketContext, now: Temporal.Instant): Promise<AuditCheckReading>;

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
