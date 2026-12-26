'use client';

import {
  Button,
  RevisionTimeline,
  Switch,
  toast,
  type RevisionChangeView,
  type RevisionGroup,
  type RevisionTimelineItem,
  type RevisionTimelineLabels,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { partsText } from '../intl.ts';
import {
  ChangesList,
  changeViewOf,
  type ChangesListContext,
  type RevisionHistorySource,
} from './changes-list.tsx';
import { useInstant } from '../panel-zone.tsx';
import type {
  ChangeListAnswer,
  RevisionAuthor,
  RevisionGroupName,
  RevisionListAnswer,
  RevisionListItem,
} from './types.ts';

export type RevisionHistoryView = 'timeline' | 'changes';
export type RevisionFocus = { readonly revision: number; readonly group: RevisionGroupName };

const REVISION_PAGE = 20;

function queryString(values: Readonly<Record<string, string | number | null | undefined>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The History tab of a record (revision history design): the Timeline of collapsed revision cards
 * and the Changes view, a super list with one row per change, search, a type filter, removable
 * chips, column choice and CSV or XLSX export. Both read only what they show: revisions twenty at
 * a time, the changes of a card when it opens. Where the page has no room for the super list (no
 * `list`), Changes and "Show all" call `onOpenChanges` instead, which opens the record's own page.
 */
export function RevisionHistory({
  source,
  list,
  initialView = 'timeline',
  initialFocus = null,
  onOpenChanges,
}: {
  readonly source: RevisionHistorySource;
  /** What the Changes super list needs from the page (the Market's paging, the session). */
  readonly list?: ChangesListContext;
  readonly initialView?: RevisionHistoryView;
  readonly initialFocus?: RevisionFocus | null;
  readonly onOpenChanges?: (focus: RevisionFocus | null) => void;
}) {
  // messages: by caller
  const t = useTranslations(source.ns);
  const inPlace = list !== undefined;
  const [view, setView] = useState<RevisionHistoryView>(inPlace ? initialView : 'timeline');
  const [focus, setFocus] = useState<RevisionFocus | null>(initialFocus);
  const open = (next: RevisionFocus | null) => {
    if (!inPlace) {
      onOpenChanges?.(next);
      return;
    }
    setFocus(next);
    setView('changes');
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t('views')} className="flex gap-2">
        {(['timeline', 'changes'] as const).map((id) => (
          <Button
            key={id}
            variant={view === id ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={view === id}
            onClick={() => {
              if (id === 'timeline') {
                setFocus(null);
                setView(id);
              } else open(null);
            }}
          >
            {t(`view.${id}`)}
          </Button>
        ))}
      </div>
      {view === 'timeline' || list === undefined ? (
        <TimelineView source={source} onShowAll={(revision, group) => open({ revision, group })} />
      ) : (
        <ChangesList
          source={source}
          focus={focus}
          context={list}
          onClearFocus={() => setFocus(null)}
        />
      )}
    </div>
  );
}

function useAuthorText(ns: string) {
  // messages: by caller
  const t = useTranslations(ns);
  return useCallback(
    (by: RevisionAuthor): string =>
      by.kind === 'system' || by.kind === 'platform'
        ? t('who.platform')
        : (by.displayName ?? t('who.former')),
    [t],
  );
}

function useCountText(ns: string) {
  // messages: by caller
  const t = useTranslations(ns);
  const locale = useLocale();
  return useCallback(
    (item: RevisionListItem): string => {
      if (item.created) return t('created');
      if (item.summary.length === 0) return t('no-changes');
      const parts = item.summary
        .slice(0, 3)
        .map((entry) => t(`summary.${entry.group}`, { count: entry.count }));
      const more = item.summary.length - 3;
      return more > 0
        ? `${partsText(parts, locale)} ${t('summary.more', { count: more })}`
        : partsText(parts, locale);
    },
    [t, locale],
  );
}

function TimelineView({
  source,
  onShowAll,
}: {
  readonly source: RevisionHistorySource;
  readonly onShowAll: (revision: number, group: RevisionGroupName) => void;
}) {
  // messages: by caller
  const t = useTranslations(source.ns);
  const { base } = source;
  const locale = useLocale();
  const instant = useInstant();
  const authorText = useAuthorText(source.ns);
  const countText = useCountText(source.ns);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<readonly RevisionListItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [bulkOnly, setBulkOnly] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (after: number | null, replace: boolean) => {
      const ticket = ++latest.current;
      if (replace) setState('loading');
      else setMore(true);
      const result = await callApi<RevisionListAnswer>(
        'GET',
        `${base}/revisions${queryString({
          limit: REVISION_PAGE,
          after,
          bulkOnly: bulkOnly ? 'true' : null,
        })}`,
      );
      if (ticket !== latest.current) return;
      setMore(false);
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        if (replace) setState('error');
        else toast.error(t('error.more'));
        return;
      }
      setItems((current) => (replace ? result.body.items : [...current, ...result.body.items]));
      setNext(result.body.next);
      setState('ready');
    },
    [base, bulkOnly, t],
  );

  useEffect(() => {
    void load(null, true);
  }, [load]);

  const loadGroup = useCallback(
    async (
      revision: number,
      group: RevisionGroup,
      limit: number,
    ): Promise<readonly RevisionChangeView[] | null> => {
      const result = await callApi<ChangeListAnswer>(
        'GET',
        `${base}/changes${queryString({ revision, group, pageSize: limit })}`,
      );
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return null;
      }
      return result.ok ? result.body.items.map(changeViewOf) : null;
    },
    [base],
  );

  const timelineItems: readonly RevisionTimelineItem[] = useMemo(
    () =>
      items.map((item) => ({
        no: item.no,
        title: t('revision', { number: item.no }),
        summary: countText(item),
        meta: partsText([authorText(item.by), instant(item.at)], locale),
        bulk: item.bulk,
        created: item.created,
        counts: item.summary,
      })),
    [items, t, countText, authorText, locale],
  );

  const labels: RevisionTimelineLabels = {
    title: (group) => t(`group.${group}`),
    field: t('col.field'),
    before: t('col.before'),
    after: t('col.after'),
    showAll: (count) => t('show-all', { count }),
    added: t('sign.added'),
    removed: t('sign.removed'),
    bulk: t('bulk'),
    expandAll: t('expand-all'),
    loadMore: t('load-more'),
    loading: t('loading'),
    empty: t('empty'),
    error: t('error.load'),
    retry: t('retry'),
    changesError: t('error.changes'),
    showing: t('showing', { count: items.length }),
    listLabel: t('list'),
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="inline-flex items-center gap-2 text-sm text-fg max-lg:min-h-11">
        <Switch checked={bulkOnly} onCheckedChange={(checked) => setBulkOnly(checked)} />
        {t('only-bulk')}
      </label>
      <RevisionTimeline
        state={state}
        items={timelineItems}
        hasMore={next !== null}
        loadingMore={more}
        labels={labels}
        loadGroup={loadGroup}
        onLoadMore={() => void load(next, false)}
        onRetry={() => void load(null, true)}
        onShowAll={(revision, group) => onShowAll(revision, group)}
      />
    </div>
  );
}
