import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { MAX_REPORT_FACTS } from '../contracts/ordering-reporting.facade';

/**
 * The ids a reporting read asks for, each once; null when the list is not one, is longer than
 * {@link MAX_REPORT_FACTS} or holds anything but ids: a request is checked whole.
 */
function reportIds<K extends string>(asked: unknown): readonly Id<K>[] | null {
  if (!Array.isArray(asked) || asked.length > MAX_REPORT_FACTS) return null;
  const ids = new Set<Id<K>>();
  for (const value of asked as readonly unknown[]) {
    const id = parseId<K>(typeof value === 'string' ? value : '');
    if (!id.ok) return null;
    ids.add(id.value);
  }
  return [...ids];
}

export const reportSellerOrderIds = (asked: unknown) => reportIds<'SellerOrder'>(asked);
export const reportOrderIds = (asked: unknown) => reportIds<'Order'>(asked);
