'use client';

import { toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';

/**
 * The rows of a route that pages with a cursor: the first page on mount (and again when `version`
 * changes), the next ones on request. A failed next page keeps the rows and says so.
 */
export function usePages<Row>(
  path: string,
  /** The query key that takes the cursor, and the answer's key that holds the next one. */
  cursorKey: string,
  nextKey: string,
  version = 0,
) {
  const t = useTranslations('promotions');
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [items, setItems] = useState<readonly Row[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor: string | null) => {
      const ticket = ++latest.current;
      if (cursor === null) setState('loading');
      else setLoadingMore(true);
      const result = await callApi<Record<string, unknown>>(
        'GET',
        cursor === null
          ? path
          : `${path}${path.includes('?') ? '&' : '?'}${cursorKey}=${encodeURIComponent(cursor)}`,
      );
      if (ticket !== latest.current) return;
      setLoadingMore(false);
      if (!result.ok) {
        if (result.failure.status === 401) window.location.assign('/session-ended');
        else if (cursor === null) setState('failed');
        else toast.error(t('more-failed'));
        return;
      }
      const rows = result.body.items as readonly Row[];
      setItems((current) => (cursor === null ? rows : [...current, ...rows]));
      setNext((result.body[nextKey] as string | null | undefined) ?? null);
      setState('ready');
    },
    [path, cursorKey, nextKey, t],
  );
  useEffect(() => {
    void load(null);
  }, [load, version]);

  return {
    state,
    items,
    more: next !== null,
    loadingMore,
    loadMore: () => void load(next),
    retry: () => void load(null),
  };
}
