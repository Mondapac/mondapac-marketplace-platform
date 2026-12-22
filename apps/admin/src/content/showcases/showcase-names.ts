'use client';

import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { PREVIEW_API_PATH } from './showcase-types.ts';

// The draft holds product ids only. The names come from the admin preview: a "chosen products"
// showcase with the ids asked for answers the listed ones with their names. A product that is not
// listed (or an id the preview cannot name) shows by a short id; see
// FE-20261222-showcase-item-names-lookup.

interface PreviewAnswer {
  readonly showcase: {
    readonly items: readonly { readonly productId: string; readonly name: string }[];
  } | null;
}

const LOOKUP_CHUNK = 24;

const lookupConfig = {
  title: null,
  subtitle: null,
  icon: 'none',
  showAll: { kind: 'off' },
  source: { kind: 'chosen' },
  filters: {
    categoryId: null,
    includeSubcategories: true,
    brandId: null,
    sellerId: null,
    priceMin: null,
    priceMax: null,
    specialsOnly: false,
    inStockOnly: false,
  },
  order: 'source',
  limit: LOOKUP_CHUNK,
  minimum: 1,
  perSellerLimit: null,
  fallback: null,
  layout: 'carousel',
  rows: null,
  colour: { preset: 'plain' },
  cardSize: 'regular',
  card: {
    discountBadge: false,
    wasPrice: false,
    timeLeft: false,
    rating: false,
    sellerName: false,
    addToCart: false,
    fewLeft: false,
  },
  devices: 'all',
} as const;

/** The short form of an id that has no name: its first eight characters. */
export const shortId = (id: string): string => id.slice(0, 8);

/**
 * Names for product ids. `remember` records a name the admin just saw (a search result), so a
 * product added now needs no lookup. Ids the preview cannot name stay unnamed.
 */
export function useProductNames(ids: readonly string[], csrfToken: string) {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Set<string>());
  const key = ids.join(',');
  useEffect(() => {
    const missing = ids.filter((id) => !names.has(id) && !asked.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) asked.current.add(id);
    void (async () => {
      for (let start = 0; start < missing.length; start += LOOKUP_CHUNK) {
        const chunk = missing.slice(start, start + LOOKUP_CHUNK);
        const result = await callApi<PreviewAnswer>(
          'POST',
          PREVIEW_API_PATH,
          { content: 'product', config: lookupConfig, chosen: chunk, pinned: [], excluded: [] },
          csrfToken,
        );
        if (!result.ok || result.body.showcase === null) continue;
        const found = result.body.showcase.items;
        setNames((previous) => {
          const next = new Map(previous);
          for (const item of found) next.set(item.productId, item.name);
          return next;
        });
      }
    })();
    // `names` is read only to skip known ids; the lookup runs when the ids change.
  }, [key, csrfToken]);
  const remember = (id: string, name: string) =>
    setNames((previous) =>
      previous.get(id) === name ? previous : new Map(previous).set(id, name),
    );
  return { nameOf: (id: string): string | null => names.get(id) ?? null, remember };
}
