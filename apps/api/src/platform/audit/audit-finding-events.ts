import type { CallContext } from '@mondapac/shared-kernel';
import type { AuditFindingEventCode } from '../security-events/security-event-catalogue';
import type { AuditFindingSeverity } from './audit-finding-policy';

/**
 * Records the security event `platform.audit.finding` in the caller's open read-write unit, and
 * nothing else: the platform's own recorder of this one type (platform-audit.md 8.1). Bound only by
 * `AuditModule` and not exported.
 */
export interface AuditFindingEvents {
  /** Answers the id of the event. */
  record(
    context: CallContext,
    finding: {
      readonly code: AuditFindingEventCode;
      readonly severity: AuditFindingSeverity;
      readonly count: number;
    },
  ): Promise<string>;
}

/** Nest token of the {@link AuditFindingEvents}. */
export const AUDIT_FINDING_EVENTS = Symbol('AUDIT_FINDING_EVENTS');
