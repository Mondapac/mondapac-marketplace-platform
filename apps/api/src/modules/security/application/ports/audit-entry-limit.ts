import type { CallContext } from '@mondapac/shared-kernel';

/** How many records of the audit log one admin may open in an hour, per Market. */
export const AUDIT_ENTRIES_PER_HOUR = 300;

/** Counts an opened record; rejects when it cannot count, and the record then stays closed. */
export interface AuditEntryLimit {
  count(
    context: CallContext,
    accountId: string,
  ): Promise<{ readonly count: number; readonly retryAfterSeconds: number }>;
}
export const AUDIT_ENTRY_LIMIT = Symbol('AUDIT_ENTRY_LIMIT');
