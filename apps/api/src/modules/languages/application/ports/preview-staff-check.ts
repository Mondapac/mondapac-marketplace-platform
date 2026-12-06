import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Who started a preview: the admin's account and session, as ids. */
export interface PreviewHolder {
  readonly accountId: Id<'Account'>;
  readonly sessionId: Id<'Session'>;
}

/**
 * Whether the admin who started a preview may still see it (ADR-0057 decision 10): the admin's
 * session is still live, the account an active admin of the request's Market, and it still holds
 * the preview's permission. Asked on every read; reads committed state and caches nothing. Any
 * failure answers false (fail closed).
 */
export interface PreviewStaffCheck {
  stillHolds(request: CallContext, holder: PreviewHolder): Promise<boolean>;
}

export const PREVIEW_STAFF_CHECK = Symbol('PREVIEW_STAFF_CHECK');
