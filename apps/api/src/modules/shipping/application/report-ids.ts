import { parseId } from '@mondapac/shared-kernel';
import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryChangesWindow } from '../contracts/shipping-reporting.facade';

/** The distinct ids of a reporting request, checked whole: null unless a list of at most `max` ids. */
export function reportIdsOf<T extends string>(value: unknown, max: number): Id<T>[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const ids = new Set<Id<T>>();
  for (const item of value as readonly unknown[]) {
    const id = parseId<T>(typeof item === 'string' ? item : '');
    if (!id.ok) return null;
    ids.add(id.value);
  }
  return [...ids];
}

/** One page of a reporting request: the id to start after (null: the first page) and the size. */
export interface ReportPage<T extends string> {
  readonly after: Id<T> | null;
  readonly limit: number;
}

/** A page's `after` and `limit`, checked whole: null unless an id or null, and 1 to `max`. */
export function reportPageOf<T extends string>(
  after: unknown,
  limit: unknown,
  max: number,
): ReportPage<T> | null {
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > max) {
    return null;
  }
  if (after === null) return { after, limit };
  const id = parseId<T>(typeof after === 'string' ? after : '');
  return id.ok ? { after: id.value, limit } : null;
}

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

/** Whether a reporting request names a window that starts before it ends. */
export const isReportWindow = (window: DeliveryChangesWindow | undefined): boolean =>
  isInstant(window?.from) &&
  isInstant(window.to) &&
  window.from.epochNanoseconds < window.to.epochNanoseconds;

/**
 * The page of ids and where the next one starts. `ids` was read with one more than `limit`: that one
 * tells whether another page follows.
 */
export function pageOf<T extends string>(
  ids: readonly Id<T>[],
  limit: number,
): { readonly items: readonly Id<T>[]; readonly next: Id<T> | null } {
  const items = ids.slice(0, limit);
  return { items, next: ids.length > limit ? (items[items.length - 1] ?? null) : null };
}
