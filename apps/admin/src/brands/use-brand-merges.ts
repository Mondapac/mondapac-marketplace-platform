'use client';

import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { API_BRANDS, type BrandMerge } from './types.ts';

export type BrandMergesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly items: readonly BrandMerge[] };

/**
 * The merges a brand took part in, for its page (brands upgrade 2.5): the Status card, the header's
 * «Undo merge…» and the History cards share this one read. Read again when the brand changes.
 */
export function useBrandMerges(brandId: string | null, reloadKey: string) {
  const [state, setState] = useState<BrandMergesState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (brandId === null) return;
    let gone = false;
    void reloadKey;
    void callApi<{ readonly items?: unknown }>('GET', `${API_BRANDS}/${brandId}/merges`).then(
      (result) => {
        if (gone) return;
        if (!result.ok && result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        setState(
          result.ok && Array.isArray(result.body.items)
            ? { kind: 'ready', items: result.body.items as readonly BrandMerge[] }
            : { kind: 'failed' },
        );
      },
    );
    return () => {
      gone = true;
    };
  }, [brandId, reloadKey, attempt]);

  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }, []);
  return { state, retry };
}

/** Whether the merge still stands in this Market. */
export const stands = (merge: BrandMerge): boolean =>
  merge.undoneAt === null && merge.here !== null && merge.here.undoneAt === null;
