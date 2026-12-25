import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import { sharedPages, sharedWindow } from '../domain/popup-overlap';
import { hasNoEnd, servedOrder, type PopupStatus } from '../domain/popups';
import { adminOf } from './page-flow';
import {
  readPopupRows,
  type PopupRow,
  type PopupRowView,
  type PopupWhere,
} from './popup-list-rows';
import type { StorefrontDependencies } from './storefront-dependencies';

// The calendar of the popups list (popup upgrade PR 3.6): the popups of a span of days, and the
// pairs a buyer could meet on the same page at the same time, with the one shown first. A read.

/** The longest span one calendar read may ask for. */
export const MAX_CALENDAR_DAYS = 31;
/** The most overlaps one calendar names; `moreOverlaps` says there are others. */
export const MAX_CALENDAR_OVERLAPS = 20;
/** Buyers see these, or will once they are approved; a paused popup comes back only by a person. */
const COMPETING: readonly PopupStatus[] = ['draft', 'pending', 'scheduled', 'live'];

export interface PopupOverlap {
  /** The popup a buyer is offered first; the second only after the first was closed. */
  readonly first: { readonly id: string; readonly internalName: string };
  readonly second: { readonly id: string; readonly internalName: string };
  /** The time both windows are open, cut to the asked span. */
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  readonly pages: readonly PopupWhere[];
}

export interface PopupCalendar {
  /** The popups whose window touches the span, archived ones left out, in the order they start. */
  readonly popups: readonly PopupRowView[];
  /** The soonest first, at most {@link MAX_CALENDAR_OVERLAPS}. */
  readonly overlaps: readonly PopupOverlap[];
  readonly moreOverlaps: boolean;
  /** False: the category tree did not answer, so an overlap through a parent may be missing. */
  readonly complete: boolean;
}

export type PopupCalendarFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Problems };

function readSpan(query: unknown): { from: Temporal.Instant; to: Temporal.Instant } | Problems {
  const problems: Problems = [];
  const values = (query ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(values)) {
    if (key !== 'from' && key !== 'to') problems.push({ path: 'query', code: 'unknown-field' });
  }
  const instantAt = (key: 'from' | 'to'): Temporal.Instant | null => {
    const value = values[key];
    if (typeof value !== 'string' || value === '') {
      problems.push({ path: key, code: value === undefined || value === '' ? 'required' : 'type' });
      return null;
    }
    try {
      return Temporal.Instant.from(value);
    } catch {
      problems.push({ path: key, code: 'format' });
      return null;
    }
  };
  const from = instantAt('from');
  const to = instantAt('to');
  if (from === null || to === null || problems.length > 0) return problems;
  if (Temporal.Instant.compare(from, to) >= 0) return [{ path: 'to', code: 'before-start' }];
  // An hour more than the days: a span of whole days in a zone may hold a clock change.
  if (Temporal.Instant.compare(to, from.add({ hours: MAX_CALENDAR_DAYS * 24 + 1 })) > 0) {
    return [{ path: 'to', code: 'too-long' }];
  }
  return { from, to };
}

export async function viewPopupCalendar(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PopupCalendar, PopupCalendarFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const span = readSpan(input?.query);
  if (!('from' in span)) return err({ code: 'validation.failed', fields: span });
  const asked = { startsAt: span.from, endsAt: span.to };
  const { rows, parents, whereOf } = await readPopupRows(deps, context);
  const shown = rows
    .filter((row) => row.view.status !== 'archived' && sharedWindow(row.view, asked) !== null)
    .sort(
      (a, b) =>
        Temporal.Instant.compare(a.view.startsAt, b.view.startsAt) ||
        a.view.id.localeCompare(b.view.id),
    );

  const ranked = shown
    .filter((row) => row.targeting !== null && COMPETING.includes(row.view.status))
    .sort((a, b) =>
      servedOrder({ ...a.view, popupId: a.view.id }, { ...b.view, popupId: b.view.id }),
    );
  // First the pairs that share time, soonest first: their pages are compared only until the cap.
  const pairs = ranked
    .flatMap((first, index) =>
      ranked.slice(index + 1).flatMap((second) => {
        const both = sharedWindow(first.view, second.view);
        const window = both === null ? null : sharedWindow(both, asked);
        if (both === null || window === null) return [];
        // Cut to the asked days, but two popups without an end have no end here either.
        const endsAt = hasNoEnd(both.endsAt) ? both.endsAt : window.endsAt;
        return [{ first, second, window: { ...window, endsAt } }];
      }),
    )
    .sort((a, b) => Temporal.Instant.compare(a.window.startsAt, b.window.startsAt));
  const named = ({ view }: PopupRow) => ({ id: view.id, internalName: view.internalName });
  const overlaps: PopupOverlap[] = [];
  for (const { first, second, window } of pairs) {
    if (overlaps.length > MAX_CALENDAR_OVERLAPS) break;
    const pages = sharedPages(first.targeting!, second.targeting!, parents);
    if (pages.length === 0) continue;
    overlaps.push({
      first: named(first),
      second: named(second),
      ...window,
      pages: pages.map(whereOf),
    });
  }
  return ok({
    popups: shown.map((row) => row.view),
    overlaps: overlaps.slice(0, MAX_CALENDAR_OVERLAPS),
    moreOverlaps: overlaps.length > MAX_CALENDAR_OVERLAPS,
    complete: parents !== null,
  });
}
