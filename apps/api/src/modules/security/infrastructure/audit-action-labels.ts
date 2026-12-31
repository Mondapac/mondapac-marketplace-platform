import { AUDIT_ACTION_WORDS } from '../../../platform/audit/audit-action-words';
import {
  areaOfAuditAction,
  kindOfAuditAction,
  type AuditActionKind,
  type AuditArea,
} from '../domain/audit-areas';

export interface AuditActionWords {
  /** The English words of the action ("Changed a seller's commission"). */
  readonly label: string;
  readonly area: AuditArea;
  readonly kind: AuditActionKind;
}

/**
 * The words, the area and the kind of every audited action, by its code: what the text search and
 * the filters of the audit log read. A code can be absent (an old row of an action that is gone):
 * the reader falls back to the code. It has no prototype, so a code such as `constructor` finds
 * nothing.
 */
export const AUDIT_ACTION_LABELS: Readonly<Record<string, AuditActionWords>> = Object.freeze(
  Object.assign(
    Object.create(null) as Record<string, AuditActionWords>,
    Object.fromEntries(
      [...AUDIT_ACTION_WORDS].flatMap(([action, label]) => {
        const area = areaOfAuditAction(action);
        return area === null
          ? []
          : [[action, { label, area, kind: kindOfAuditAction(action) }] as const];
      }),
    ),
  ),
);
