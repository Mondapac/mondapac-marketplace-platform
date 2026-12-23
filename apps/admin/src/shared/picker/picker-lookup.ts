'use client';

import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiResult } from '../../api/client.ts';

/** The API's most ids in one lookup (one full page of a list). */
export const LOOKUP_CHUNK = 100;
/** How many rows a search shows; the footer says when there are more. */
export const SEARCH_SIZE = 20;

export interface PageAnswer<T> {
  readonly items: readonly T[];
  readonly total: number | null;
  readonly hasNext?: boolean;
}

/** How a picker reads its things from an admin list: by ids, and by text. */
export interface PickerPaths<T> {
  readonly idOf: (row: T) => string;
  /** The read of these ids, whatever their state. */
  readonly lookupPath: (ids: readonly string[]) => string;
  /** The read of the ones to offer for a text ('' for none), at most {@link SEARCH_SIZE}. */
  readonly searchPath: (text: string) => string;
}
/** The same for a list that is not a plain GET (the Sellers list takes its search in a body). */
export interface PickerCalls<T> {
  readonly idOf: (row: T) => string;
  readonly lookup: (ids: readonly string[]) => Promise<ApiResult<PageAnswer<T>>>;
  readonly search: (text: string) => Promise<ApiResult<PageAnswer<T>>>;
}
export type PickerReads<T> = PickerPaths<T> | PickerCalls<T>;

/**
 * The rows behind `ids`, from the list's lookup by ids. `remember` records rows the admin just saw
 * (search results), so a pick made now needs no lookup. `isMissing` tells an id the list does not
 * hold; `retry` asks again for the ids of a failed lookup.
 */
export function useRowLookup<T>(ids: readonly string[], reads: PickerReads<T>) {
  const [known, setKnown] = useState<ReadonlyMap<string, T>>(new Map());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const failed = useRef(false);
  const asked = useRef(new Set<string>());
  const key = ids.join(',');
  const remember = (rows: readonly T[]) =>
    setKnown((previous) => {
      const next = new Map(previous);
      for (const row of rows) next.set(reads.idOf(row), row);
      return next;
    });
  useEffect(() => {
    const wanted = ids.filter((id) => !known.has(id) && !asked.current.has(id));
    for (const id of wanted) asked.current.add(id);
    for (let start = 0; start < wanted.length; start += LOOKUP_CHUNK) {
      const chunk = wanted.slice(start, start + LOOKUP_CHUNK);
      const read =
        'lookup' in reads
          ? reads.lookup(chunk)
          : callApi<PageAnswer<T>>('GET', reads.lookupPath(chunk));
      void read.then((result) => {
        if (result.ok) {
          const found = new Set(result.body.items.map(reads.idOf));
          remember(result.body.items);
          setMissing((previous) => new Set([...previous, ...chunk.filter((id) => !found.has(id))]));
          return;
        }
        failed.current = true;
        for (const id of chunk) asked.current.delete(id);
      });
    }
    // `known` is read only to skip known ids; the lookup runs when the ids change.
  }, [key, attempt]);
  return {
    rowOf: (id: string): T | null => known.get(id) ?? null,
    isMissing: (id: string) => missing.has(id),
    remember,
    retry: () => {
      if (!failed.current) return;
      failed.current = false;
      setAttempt((n) => n + 1);
    },
  };
}

/** The rows the picker offers for the typed text. */
export function useRowSearch<T>(reads: PickerReads<T>) {
  const [state, setState] = useState<{
    readonly kind: 'loading' | 'failed' | 'ready';
    readonly found: readonly T[];
    readonly total: number | null;
    readonly more: boolean;
    /** The text `found` answers. */
    readonly answers: string;
  }>({ kind: 'loading', found: [], total: null, more: false, answers: '' });
  const [query, setQuery] = useState('');
  const latest = useRef(0);
  const search = async (text: string) => {
    const ticket = ++latest.current;
    const q = text.trim();
    setQuery(q);
    // The rows of the last search stay until the answer, so the list does not jump.
    setState((previous) => ({ ...previous, kind: 'loading' }));
    const result = await ('lookup' in reads
      ? reads.search(q)
      : callApi<PageAnswer<T>>('GET', reads.searchPath(q)));
    if (ticket !== latest.current) return;
    if (!result.ok) {
      setState({ kind: 'failed', found: [], total: null, more: false, answers: q });
      return;
    }
    const { items, total, hasNext } = result.body;
    setState({
      kind: 'ready',
      found: items,
      answers: q,
      total,
      more: hasNext ?? (total !== null && total > items.length),
    });
  };
  return { ...state, query, search };
}

/** What {@link useRowSource} hands to a picker field. */
export interface RowSource<T> {
  readonly rowOf: (id: string) => T | null;
  readonly isMissing: (id: string) => boolean;
  readonly search: ReturnType<typeof useRowSearch<T>>;
  /** Asks for a text, and again for names whose lookup failed. */
  readonly onSearch: (text: string) => void;
  /** Keeps the rows of these ids from the shown results. */
  readonly rememberFound: (ids: readonly string[]) => void;
}

/** Lookup and search of one admin list together. `reads` must not change its meaning. */
export function useRowSource<T>(ids: readonly string[], reads: PickerReads<T>): RowSource<T> {
  const lookup = useRowLookup(ids, reads);
  const search = useRowSearch(reads);
  return {
    rowOf: lookup.rowOf,
    isMissing: lookup.isMissing,
    search,
    onSearch: (text) => {
      lookup.retry();
      void search.search(text);
    },
    rememberFound: (picked) =>
      lookup.remember(search.found.filter((row) => picked.includes(reads.idOf(row)))),
  };
}
