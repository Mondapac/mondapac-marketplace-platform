import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';

/** Why the ticked items do not settle a checklist. */
export type ChecklistGuardFailure =
  /** An item of the checklist was not ticked; `missing` names them in checklist order. */
  | {
      readonly code: 'offer.checklist-incomplete';
      readonly missing: readonly Id<'ActivityChecklistItem'>[];
    }
  /** A ticked id is not on the checklist now (the page is stale: an item or activity changed). */
  | { readonly code: 'offer.checklist-changed' };

/**
 * The review checklist rule of an approval (business activities v2, phase 5; ADR-0040 decision
 * 4): every required item is ticked, and nothing else is. An empty checklist needs no tick.
 */
export function checklistGuard(
  required: readonly Id<'ActivityChecklistItem'>[],
  given: readonly Id<'ActivityChecklistItem'>[],
): Result<void, ChecklistGuardFailure> {
  const known = new Set(required);
  if (given.some((id) => !known.has(id))) return err({ code: 'offer.checklist-changed' });
  const ticked = new Set(given);
  const missing = required.filter((id) => !ticked.has(id));
  if (missing.length > 0) return err({ code: 'offer.checklist-incomplete', missing });
  return ok(undefined);
}
