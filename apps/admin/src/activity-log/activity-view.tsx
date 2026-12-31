'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityList, type ActivityListProps } from './activity-list.tsx';
import { readAddress, writeAddress, type ActivityAddress, type ActivityQuery } from './address.ts';
import { EntryPanel } from './entry-panel.tsx';
import { EXPORT_PERMISSION, type ActivityRow } from './types.ts';

/** Marks the history step an opened record made: closing the drawer then goes back over it. */
const OPENED = { activityEntry: true };

/**
 * Audit Logs › Activity: the list and the record opened beside it. The URL holds the view, the
 * filters and the record. Back closes the drawer, and a linked record opens whatever the list shows.
 */
export function ActivityView({
  search,
  permissionKeys,
  ...list
}: Omit<ActivityListProps, 'start' | 'canExport' | 'onOpen' | 'onQuery'> & {
  /** The query string the page was opened with. */
  readonly search: string;
  readonly permissionKeys: readonly string[];
}) {
  const t = useTranslations('activity-log.list');
  const [opened] = useState(() => readAddress(new URLSearchParams(search)));
  const [start, setStart] = useState<{ readonly query: ActivityQuery; readonly turn: number }>({
    query: opened,
    turn: 0,
  });
  const [entry, setEntry] = useState(opened.entry);
  const now = useRef<ActivityAddress>(opened);
  /** A step back is on its way: a second click on Close must not go back once more. */
  const closing = useRef(false);
  const region = useRef<HTMLElement>(null);
  /** The turn of the list that takes the focus, after a link of the drawer replaced it. */
  const focusTurn = useRef<number | null>(null);

  const write = useCallback((next: ActivityAddress, how: 'push' | 'replace', state: unknown) => {
    now.current = next;
    const url = `${window.location.pathname}${writeAddress(next)}`;
    if (how === 'push') window.history.pushState(state, '', url);
    else window.history.replaceState(state, '', url);
  }, []);

  useEffect(() => {
    const { pathname } = window.location;
    const back = () => {
      closing.current = false;
      // Another page of the panel: this one is about to go.
      if (window.location.pathname !== pathname) return;
      const next = readAddress(new URLSearchParams(window.location.search));
      const listChanged =
        writeAddress({ ...next, entry: null }) !== writeAddress({ ...now.current, entry: null });
      now.current = next;
      setEntry(next.entry);
      if (listChanged) setStart(({ turn }) => ({ query: next, turn: turn + 1 }));
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  // The row that would get the focus back is gone with the old list.
  useEffect(() => {
    if (focusTurn.current !== start.turn) return;
    focusTurn.current = null;
    region.current?.focus();
  }, [start.turn]);

  const onQuery = useCallback(
    ({ tab, filters }: ActivityQuery) => {
      const next = { ...now.current, tab, filters };
      if (writeAddress(next) !== writeAddress(now.current)) write(next, 'replace', null);
    },
    [write],
  );
  const onOpen = useCallback(
    (row: ActivityRow) => {
      write({ ...now.current, entry: row.id }, 'push', { ...OPENED });
      setEntry(row.id);
    },
    [write],
  );
  const onClose = useCallback(() => {
    if (closing.current) return;
    if ((window.history.state as { activityEntry?: boolean } | null)?.activityEntry === true) {
      closing.current = true;
      window.history.back();
      return;
    }
    write({ ...now.current, entry: null }, 'replace', null);
    setEntry(null);
  }, [write]);
  const onShow = useCallback(
    (filters: Readonly<Record<string, string>>) => {
      const query = { tab: 'all', filters };
      write({ ...query, entry: null }, 'push', null);
      setEntry(null);
      focusTurn.current = start.turn + 1;
      setStart({ query, turn: start.turn + 1 });
    },
    [start.turn, write],
  );

  return (
    <>
      <section ref={region} tabIndex={-1} aria-label={t('title')} className="outline-none">
        <ActivityList
          key={start.turn}
          start={start.query}
          onOpen={onOpen}
          onQuery={onQuery}
          canExport={permissionKeys.includes(EXPORT_PERMISSION)}
          {...list}
        />
      </section>
      <EntryPanel
        entryId={entry}
        zone={list.zone}
        permissionKeys={permissionKeys}
        onClose={onClose}
        onShow={onShow}
      />
    </>
  );
}
