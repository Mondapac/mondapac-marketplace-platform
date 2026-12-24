import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { MAX_REPORT_FACTS } from '../contracts/ordering-reporting.facade';

/**
 * The seller orders a reporting read asks for, each once; null when the list is not one, is longer
 * than {@link MAX_REPORT_FACTS} or holds anything but ids: a request is checked whole.
 */
export function reportSellerOrderIds(asked: unknown): readonly Id<'SellerOrder'>[] | null {
  if (!Array.isArray(asked) || asked.length > MAX_REPORT_FACTS) return null;
  const ids = new Set<Id<'SellerOrder'>>();
  for (const value of asked as readonly unknown[]) {
    const id = parseId<'SellerOrder'>(typeof value === 'string' ? value : '');
    if (!id.ok) return null;
    ids.add(id.value);
  }
  return [...ids];
}
