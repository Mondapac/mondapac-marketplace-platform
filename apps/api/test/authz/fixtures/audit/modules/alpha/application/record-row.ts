import type { AuditWriter, CallContext } from '../../../../platform';

/** A row written two calls away from the use case. */
export async function recordRow(audit: AuditWriter, context: CallContext): Promise<void> {
  await audit.record(context, null as never);
}
