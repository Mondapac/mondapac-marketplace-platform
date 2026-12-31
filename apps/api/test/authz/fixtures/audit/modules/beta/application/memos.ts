import type { AuditWriter, CallContext } from '../../../../platform';

/** A port of beta. */
export interface Memos {
  keep(): Promise<void>;
}

/** Built by nobody: an implementation that is not wired proves nothing for the use cases. */
export const unusedMemos = (audit: AuditWriter, context: CallContext): Memos => ({
  keep: () => audit.record(context, null as never),
});
