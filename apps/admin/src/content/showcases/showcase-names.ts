'use client';

import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { PREVIEW_API_PATH } from './showcase-types.ts';

// The draft holds ids only. Products are named by showcase-product-lookup.ts; brands still come from
// the admin preview.

interface PreviewAnswer {
  readonly showcase: {
    readonly tiles?: readonly { readonly id: string; readonly name: string }[];
  } | null;
}

const LOOKUP_CHUNK = 24;

const brandLookupConfig = {
  title: null,
  subtitle: null,
  icon: 'none',
  showAll: { kind: 'off' },
  source: { kind: 'chosen' },
  filters: null,
  order: 'source',
  limit: LOOKUP_CHUNK,
  minimum: 1,
  perSellerLimit: null,
  fallback: null,
  layout: 'tile-row',
  rows: null,
  colour: { preset: 'plain' },
  cardSize: 'regular',
  card: null,
  devices: 'all',
} as const;

/** The short form of an id that has no name: its first eight characters. */
export const shortId = (id: string): string => id.slice(0, 8);

/**
 * Names for brand ids, from the admin preview: a "chosen brands" preview with the ids answers the
 * brands that sell something now, with their names. A brand with nothing on sale shows by a short
 * id; see FE-20261222-showcase-brand-names-lookup.
 */
export function useBrandNames(ids: readonly string[], enabled: boolean, csrfToken: string) {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Set<string>());
  const key = ids.join(',');
  useEffect(() => {
    if (!enabled) return;
    const missing = ids.filter((id) => !names.has(id) && !asked.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) asked.current.add(id);
    void (async () => {
      for (let start = 0; start < missing.length; start += LOOKUP_CHUNK) {
        const result = await callApi<PreviewAnswer>(
          'POST',
          PREVIEW_API_PATH,
          {
            content: 'brand',
            config: brandLookupConfig,
            chosen: missing.slice(start, start + LOOKUP_CHUNK),
            pinned: [],
            excluded: [],
          },
          csrfToken,
        );
        const tiles = result.ok ? (result.body.showcase?.tiles ?? []) : [];
        if (tiles.length === 0) continue;
        setNames((previous) => {
          const next = new Map(previous);
          for (const tile of tiles) next.set(tile.id, tile.name);
          return next;
        });
      }
    })();
    // `names` is read only to skip known ids; the lookup runs when the ids change.
  }, [key, enabled, csrfToken]);
  const remember = (id: string, name: string) =>
    setNames((previous) =>
      previous.get(id) === name ? previous : new Map(previous).set(id, name),
    );
  return { nameOf: (id: string): string | null => names.get(id) ?? null, remember };
}
