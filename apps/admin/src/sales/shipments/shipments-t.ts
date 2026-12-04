'use client';

import { useTranslations } from 'next-intl';
import type { Scope } from './shipments-types.ts';

/**
 * The words of one of the two lists that share this machinery. Pickups has its own `pickups`
 * messages for what differs (its title, tabs, empty states, counts) and borrows every other word
 * from `shipments`, so the two lists never drift apart on the shared ones.
 */
export interface ListWords {
  (key: string, values?: Record<string, string | number>): string;
  has: (key: string) => boolean;
}

export function useListWords(scope: Scope): ListWords {
  const base = useTranslations('shipments');
  const own = useTranslations('pickups');
  if (scope !== 'pickups') return base;
  const words = ((key: string, values?: Record<string, string | number>) =>
    own.has(key) ? own(key, values) : base(key, values)) as ListWords;
  words.has = (key) => own.has(key) || base.has(key);
  return words;
}
