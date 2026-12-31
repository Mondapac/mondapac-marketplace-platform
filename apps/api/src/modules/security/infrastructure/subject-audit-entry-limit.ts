import type { CallContext } from '@mondapac/shared-kernel';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import type { AuditEntryLimit } from '../application/ports/audit-entry-limit';

/** {@link AuditEntryLimit} on the platform's shared counters (`admin-audit-entry`, one hour). */
export class SubjectAuditEntryLimit implements AuditEntryLimit {
  constructor(private readonly counters: SubjectRateLimits) {}

  count(context: CallContext, accountId: string) {
    return this.counters.count('admin-audit-entry', `${context.market.marketId}:${accountId}`);
  }
}
