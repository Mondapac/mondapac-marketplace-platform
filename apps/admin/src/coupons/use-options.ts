'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi, type ApiResult } from '../api/client.ts';

export type Read<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'hidden' }
  | { readonly state: 'ready'; readonly body: T };

/** One GET, read again by `retry`; a 403 or a route that is switched off is `hidden`. */
export function useRead<T>(path: string) {
  const [read, setRead] = useState<Read<T>>({ state: 'loading' });
  const latest = useRef(0);
  const retry = useCallback(async () => {
    const ticket = ++latest.current;
    // What is read already stays on the page while it is read again.
    setRead((now) => (now.state === 'ready' ? now : { state: 'loading' }));
    const result = await callApi<T>('GET', path);
    if (ticket !== latest.current) return;
    if (result.ok) setRead({ state: 'ready', body: result.body });
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else {
      const { status } = result.failure;
      setRead({ state: status === 403 || status === 404 ? 'hidden' : 'failed' });
    }
  }, [path]);
  useEffect(() => {
    setRead({ state: 'loading' });
    void retry();
  }, [retry]);
  return { read, retry };
}

/**
 * The options of a dropdown the server searches: `ask` answers one query, and only the answer to
 * the latest one shows. `ask` has to be stable; a new one starts over.
 */
export function useSearchOptions<T>(
  ask: (query: string) => Promise<ApiResult<{ readonly items: readonly T[] }>>,
  optionOf: (item: T) => SearchSelectOption,
) {
  const [items, setItems] = useState<readonly T[]>([]);
  const [answers, setAnswers] = useState<string | undefined>(undefined);
  const [state, setState] = useState<'ready' | 'loading' | 'failed'>('loading');
  const latest = useRef(0);
  const query = useRef('');
  const search = useCallback(
    async (text: string) => {
      const ticket = ++latest.current;
      query.current = text;
      setState('loading');
      const result = await ask(text);
      if (ticket !== latest.current) return;
      if (!result.ok) {
        if (result.failure.status === 401) window.location.assign('/session-ended');
        setState('failed');
        return;
      }
      setItems(result.body.items);
      setAnswers(text);
      setState('ready');
    },
    [ask],
  );
  useEffect(() => {
    // An answer to the last `ask` never lands in the options of this one.
    latest.current += 1;
    setItems([]);
    setAnswers(undefined);
  }, [ask]);
  return {
    options: items.map(optionOf),
    loading: state === 'loading',
    failed: state === 'failed',
    onSearch: (text: string) => void search(text),
    retry: () => void search(query.current),
    ...(answers === undefined ? {} : { optionsFor: answers }),
  };
}
