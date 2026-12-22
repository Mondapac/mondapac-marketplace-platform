import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';

/** The most rows one lookup by `ids` names: one full page of a list. */
export const MAX_LOOKUP_IDS = 100;

/** Why the `ids` of a lookup were refused; the caller answers it on the path `ids`. */
export type LookupIdsProblem = 'type' | 'length' | 'format';

/**
 * The `ids` of a list read that names what a panel already holds: 1 to {@link MAX_LOOKUP_IDS} ids,
 * comma separated. Null when absent or empty: the list is not narrowed.
 */
export function lookupIdsOf<K extends string>(
  value: unknown,
): Result<readonly Id<K>[] | null, LookupIdsProblem> {
  if (value === undefined || value === null || value === '') return ok(null);
  if (typeof value !== 'string') return err('type');
  const parts = value.split(',');
  if (parts.length > MAX_LOOKUP_IDS) return err('length');
  const found: Id<K>[] = [];
  for (const part of parts) {
    const parsed = parseId<K>(part);
    if (!parsed.ok) return err('format');
    found.push(parsed.value);
  }
  return ok(found);
}
