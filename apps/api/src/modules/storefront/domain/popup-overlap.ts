import { Temporal } from '@mondapac/shared-kernel';
import {
  isOldArea,
  UNSERVED_PAGE_SCOPES,
  type PopupPage,
  type PopupTargeting,
  type PopupWindow,
} from './popups';

// Where and when two popups meet (popup upgrade PR 3.6): both could be shown to the same buyer on
// the same page, so their order decides which comes first. Pure; the calendar of the popups list
// draws it, and the "Display order" window (PR 3.4) asks the same question.

/** The parent of every category of the Market; null: the tree could not be read. */
export type CategoryParents = ReadonlyMap<string, string | null> | null;

const MAX_DEPTH = 16;

/** Whether `category` is `ancestor` or below it. Without the tree only the same id is. */
function isWithin(category: string, ancestor: string, parents: CategoryParents): boolean {
  let current: string | null = category;
  for (let depth = 0; current !== null && depth < MAX_DEPTH; depth += 1) {
    if (current === ancestor) return true;
    current = parents?.get(current) ?? null;
  }
  return false;
}

/** The pages both entries cover, as the narrower entry; null: they never meet. */
function sharedPage(a: PopupPage, b: PopupPage, parents: CategoryParents): PopupPage | null {
  if (a.scope === 'all') return b;
  if (b.scope === 'all') return a;
  if (a.scope !== b.scope) return null;
  if (a.scopeId === null) return b;
  if (b.scopeId === null) return a;
  if (a.scopeId === b.scopeId) return a.includeSubcategories ? b : a;
  if (a.includeSubcategories && isWithin(b.scopeId, a.scopeId, parents)) return b;
  if (b.includeSubcategories && isWithin(a.scopeId, b.scopeId, parents)) return a;
  return null;
}

const covers = (outer: PopupPage, inner: PopupPage, parents: CategoryParents): boolean => {
  const shared = sharedPage(outer, inner, parents);
  return (
    shared !== null &&
    shared.scope === inner.scope &&
    shared.scopeId === inner.scopeId &&
    shared.includeSubcategories === inner.includeSubcategories
  );
};

/** Whether one buyer can be in both lists of areas; an empty list is every area. */
function areasMeet(a: readonly string[], b: readonly string[]): boolean {
  const live = (areas: readonly string[]) => areas.filter((area) => !isOldArea(area));
  if (a.length === 0) return b.length === 0 || live(b).length > 0;
  return b.length === 0 ? live(a).length > 0 : live(a).some((area) => b.includes(area));
}

/**
 * The pages where both popups can be shown to the same buyer (empty: they never meet). Pages the
 * buyer site does not serve yet, and areas no buyer is in, do not count: nothing is shown there.
 */
export function sharedPages(
  a: PopupTargeting,
  b: PopupTargeting,
  parents: CategoryParents,
): readonly PopupPage[] {
  if (a.devices !== 'all' && b.devices !== 'all' && a.devices !== b.devices) return [];
  if (!areasMeet(a.areas, b.areas)) return [];
  const found: PopupPage[] = [];
  for (const left of a.pages) {
    for (const right of b.pages) {
      const page = sharedPage(left, right, parents);
      if (page === null || UNSERVED_PAGE_SCOPES.includes(page.scope)) continue;
      // Kept once, and only the wider of two entries when one covers the other.
      if (found.some((kept) => covers(kept, page, parents))) continue;
      const wider = found.filter((kept) => !covers(page, kept, parents));
      found.splice(0, found.length, ...wider, page);
    }
  }
  return found;
}

/** The time both windows are open; null: never. */
export function sharedWindow(a: PopupWindow, b: PopupWindow): PopupWindow | null {
  const startsAt = Temporal.Instant.compare(a.startsAt, b.startsAt) >= 0 ? a.startsAt : b.startsAt;
  const endsAt = Temporal.Instant.compare(a.endsAt, b.endsAt) <= 0 ? a.endsAt : b.endsAt;
  return Temporal.Instant.compare(startsAt, endsAt) < 0 ? { startsAt, endsAt } : null;
}
