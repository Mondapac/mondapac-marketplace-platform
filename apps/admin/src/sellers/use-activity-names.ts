'use client';

import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';

/** One business activity of the Market, named in its default locale. */
export interface ActivityName {
  readonly id: string;
  readonly name: string;
}

interface Page {
  readonly items?: readonly {
    readonly id: string;
    readonly code: string;
    readonly names: Readonly<Record<string, string>>;
  }[];
  readonly locales?: { readonly default: string };
}

/**
 * The Market's business activities (active and inactive) with their names, read once for the
 * Sellers list's Activity column and filter. An admin who may not read them, or a failed read,
 * gets an empty list: the column then shows no name and the filter is not offered.
 */
export function useActivityNames(): readonly ActivityName[] {
  const [names, setNames] = useState<readonly ActivityName[]>([]);
  useEffect(() => {
    let current = true;
    void callApi<Page>('GET', 'catalog/admin/business-activities?limit=100').then((result) => {
      if (!current || !result.ok || result.body.items === undefined) return;
      const locale = result.body.locales?.default ?? 'en';
      setNames(
        result.body.items.map((item) => ({ id: item.id, name: item.names[locale] ?? item.code })),
      );
    });
    return () => {
      current = false;
    };
  }, []);
  return names;
}
