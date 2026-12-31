import type { AuditWriter, CallContext } from '../../../platform';
import type { Notes } from './application/ports';
import { recordRow } from './application/record-row';

/** Builds the port that `alpha.audits-behind-a-port` uses. */
export function notesOf(audit: AuditWriter, context: CallContext): Notes {
  return { keep: () => recordRow(audit, context) };
}
