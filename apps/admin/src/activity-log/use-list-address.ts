'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { AddressFormat, AddressQuery, ListAddress, ListFilters } from './list-address.ts';

/** Marks the history step an opened row made: closing the drawer then goes back over it. */
const OPENED = { auditEntry: true };

/**
 * A list and the row opened beside it, kept in the URL: Back closes the drawer, and a linked row
 * opens whatever the list shows. Put `turn` in the `key` of the list, `start` in what it opens with
 * and `region` on the element that takes the focus when a link of the drawer replaced the list.
 */
export function useListAddress(
  search: string,
  { read, write: textOf }: AddressFormat,
): {
  readonly start: AddressQuery;
  readonly turn: number;
  readonly entry: string | null;
  readonly region: RefObject<HTMLElement | null>;
  readonly onQuery: (query: AddressQuery) => void;
  readonly onOpen: (id: string) => void;
  readonly onClose: () => void;
  /** Shows the first view with these filters in place of its own. */
  readonly onShow: (tab: string, filters: ListFilters) => void;
} {
  const [opened] = useState(() => read(new URLSearchParams(search)));
  const [start, setStart] = useState<{ readonly query: AddressQuery; readonly turn: number }>({
    query: opened,
    turn: 0,
  });
  const [entry, setEntry] = useState(opened.entry);
  const now = useRef<ListAddress>(opened);
  /** A step back is on its way: a second click on Close must not go back once more. */
  const closing = useRef(false);
  const region = useRef<HTMLElement>(null);
  /** The turn of the list that takes the focus, after a link of the drawer replaced it. */
  const focusTurn = useRef<number | null>(null);

  const write = useCallback(
    (next: ListAddress, how: 'push' | 'replace', state: unknown) => {
      now.current = next;
      const url = `${window.location.pathname}${textOf(next)}`;
      if (how === 'push') window.history.pushState(state, '', url);
      else window.history.replaceState(state, '', url);
    },
    [textOf],
  );

  useEffect(() => {
    const { pathname } = window.location;
    const back = () => {
      closing.current = false;
      // Another page of the panel: this one is about to go.
      if (window.location.pathname !== pathname) return;
      const next = read(new URLSearchParams(window.location.search));
      const listChanged =
        textOf({ ...next, entry: null }) !== textOf({ ...now.current, entry: null });
      now.current = next;
      setEntry(next.entry);
      if (listChanged) setStart(({ turn }) => ({ query: next, turn: turn + 1 }));
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [read, textOf]);

  // The row that would get the focus back is gone with the old list.
  useEffect(() => {
    if (focusTurn.current !== start.turn) return;
    focusTurn.current = null;
    region.current?.focus();
  }, [start.turn]);

  const onQuery = useCallback(
    ({ tab, filters }: AddressQuery) => {
      const next = { ...now.current, tab, filters };
      if (textOf(next) !== textOf(now.current)) write(next, 'replace', null);
    },
    [textOf, write],
  );
  const onOpen = useCallback(
    (id: string) => {
      write({ ...now.current, entry: id }, 'push', { ...OPENED });
      setEntry(id);
    },
    [write],
  );
  const onClose = useCallback(() => {
    if (closing.current) return;
    if ((window.history.state as { auditEntry?: boolean } | null)?.auditEntry === true) {
      closing.current = true;
      window.history.back();
      return;
    }
    write({ ...now.current, entry: null }, 'replace', null);
    setEntry(null);
  }, [write]);
  const onShow = useCallback(
    (tab: string, filters: ListFilters) => {
      const query = { tab, filters };
      write({ ...query, entry: null }, 'push', null);
      setEntry(null);
      focusTurn.current = start.turn + 1;
      setStart({ query, turn: start.turn + 1 });
    },
    [start.turn, write],
  );
  return { start: start.query, turn: start.turn, entry, region, onQuery, onOpen, onClose, onShow };
}
