import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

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
