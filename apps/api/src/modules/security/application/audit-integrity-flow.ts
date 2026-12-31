import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type {
  AuditCheckReading,
  AuditCheckRequestView,
  AuditChecks,
  AuditCheckRunView,
} from '../../../platform/audit/audit-checks';
import { REQUESTED_CHECK_EVERY } from '../../../platform/audit/audit-finding-policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { AuditCheckRequested } from '../domain/audit';
import {
  auditCheckOverdue,
  auditIntegrityState,
  auditOutsideCopyState,
  auditSealingState,
  type AuditIntegrityState,
  type AuditOutsideCopyState,
  type AuditSealingState,
} from '../domain/audit-integrity';
import { adminAccountId } from './respond-flow';

// The state of the audit check and "Check now" (platform-audit.md 8.1). What is shown is a report
// kept in the database it is about: it says what the last check found and when, never that the log
// is intact.

export interface AuditIntegrityDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly checks: AuditChecks;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface AuditIntegrityView {
  readonly state: AuditIntegrityState;
  readonly last: AuditCheckRunView | null;
  readonly lastComplete: AuditCheckRunView | null;
  readonly lastCompleteFull: AuditCheckRunView | null;
  readonly openRequest: AuditCheckRequestView | null;
  /** When a check may be asked for again; null: now, or as soon as the open request is done. */
  readonly nextRequestAt: Temporal.Instant | null;
  readonly openFindings: AuditCheckReading['openFindings'];
  /** Whether a check saw one of them; the sealer reports some itself, and no check shows those. */
  readonly foundByCheck: boolean;
  /** Whether the last checks are too old, whatever they found. */
  readonly overdue: boolean;
  readonly sealing: AuditCheckReading['sealing'] & { readonly state: AuditSealingState };
  readonly outsideCopy: {
    readonly state: AuditOutsideCopyState;
    readonly lastComparedAt: Temporal.Instant | null;
  };
}

export type AuditIntegrityFailure = { readonly code: 'access.denied' };
export type AuditCheckRequestFailure =
  | AuditIntegrityFailure
  | { readonly code: 'security.audit-check-open' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number };

function nextRequestAt(reading: AuditCheckReading, now: Temporal.Instant): Temporal.Instant | null {
  const next = reading.lastRequestAt?.add(REQUESTED_CHECK_EVERY) ?? null;
  return next !== null && Temporal.Instant.compare(next, now) > 0 ? next : null;
}

/** `security.view-audit-integrity`. */
export async function viewAuditIntegrity(
  deps: AuditIntegrityDependencies,
  context: CallContext,
): Promise<Result<AuditIntegrityView, AuditIntegrityFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<AuditCheckReading, never>(
    market,
    async () => ok(await deps.checks.read(market, now)),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('security.view-audit-integrity: the read failed');
  const { last, lastComplete, lastCompleteFull, openRequest, openFindings, openCodes } = read.value;
  return ok({
    state: auditIntegrityState(read.value, now),
    last,
    lastComplete,
    lastCompleteFull,
    openRequest,
    nextRequestAt: nextRequestAt(read.value, now),
    openFindings,
    foundByCheck: read.value.foundByCheck,
    overdue: auditCheckOverdue(read.value, now),
    sealing: {
      ...read.value.sealing,
      state: auditSealingState(read.value.sealing, openCodes, now),
    },
    outsideCopy: {
      state: auditOutsideCopyState(read.value.outsideCopy, openCodes, now),
      lastComparedAt: read.value.outsideCopy.lastComparedAt,
    },
  });
}

/** `security.request-audit-check`: the worker starts it within seconds; at most one an hour. */
export async function requestAuditCheck(
  deps: AuditIntegrityDependencies,
  context: CallContext,
): Promise<Result<{ readonly requestedAt: Temporal.Instant }, AuditCheckRequestFailure>> {
  const requestedBy = adminAccountId(context);
  if (requestedBy === null) return err({ code: 'access.denied' });
  const { market } = context;
  return deps.unitOfWork.run<{ requestedAt: Temporal.Instant }, AuditCheckRequestFailure>(
    market,
    async () => {
      const now = deps.clock.now();
      const reading = await deps.checks.read(market, now);
      if (reading.openRequest !== null) return err({ code: 'security.audit-check-open' });
      const next = nextRequestAt(reading, now);
      if (next !== null) {
        const wait = Math.ceil(now.until(next).total({ unit: 'seconds' }));
        return err({ code: 'request.throttled', retryAfterSeconds: Math.max(1, wait) });
      }
      const id = deps.ids.next<'AuditCheckRequest'>();
      // Two admins at the same moment: the second meets the unique index.
      if (!(await deps.checks.request(market, { id, requestedBy, at: now }))) {
        return err({ code: 'security.audit-check-open' });
      }
      await deps.audit.record(context, AuditCheckRequested.entry(id, {}));
      return ok({ requestedAt: now });
    },
  );
}
