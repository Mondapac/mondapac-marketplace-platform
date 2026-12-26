'use client';

import {
  Button,
  Dialog,
  RevisionTimeline,
  toast,
  type RevisionChangeView,
  type RevisionGroup,
  type RevisionTimelineItem,
  type RevisionTimelineLabels,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { shortId } from '../shared/short-id.ts';
import {
  API_ACTIVITIES,
  type ActivityChange,
  type ActivityRevision,
  type RevisionPage,
} from './types.ts';
import { languageName, partsText } from '../shared/intl.ts';

const PAGE = 20;
const GROUPS: readonly RevisionGroup[] = [
  'settings',
  'added',
  'removed',
  'changed',
  'translations',
];

/**
 * The History card of an activity page: the shared revision timeline (revision history design),
 * one collapsed card per save, newest open. A revision's changes come with it, so a card opens
 * without another read; "Show all" of a long list of categories opens them in a dialog. `version`
 * reads the history again after a save.
 */
export function ActivityHistory({
  activityId,
  version,
}: {
  readonly activityId: string;
  readonly version: number;
}) {
  const t = useTranslations('business-activities.page.history');
  const locale = useLocale();
  const instant = useInstant();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<readonly ActivityRevision[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [all, setAll] = useState<{ no: number; group: RevisionGroup } | null>(null);
  const latest = useRef(0);

  const load = useCallback(
    async (after: number | null, replace: boolean) => {
      const ticket = ++latest.current;
      if (replace) setState('loading');
      else setMore(true);
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (after !== null) query.set('after', String(after));
      const result = await callApi<RevisionPage>(
        'GET',
        `${API_ACTIVITIES}/${encodeURIComponent(activityId)}/revisions?${query.toString()}`,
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
    [activityId, t],
  );

  useEffect(() => {
    void load(null, true);
  }, [load, version]);

  const viewOf = useCallback(
    (change: ActivityChange): RevisionChangeView => {
      const empty = t('empty-value');
      if (change.field === 'category') {
        const name = change.categoryName ?? t('gone-category', { id: shortId(change.categoryId) });
        return {
          group: change.group,
          label: t('field.category'),
          item: name,
          locale: null,
          before: change.group === 'removed' ? name : empty,
          after: change.group === 'added' ? name : empty,
        };
      }
      if (change.field === 'checklist-item') {
        // Checklist items share one group, "Review checklist": added, removed or reworded.
        return {
          group: 'changed',
          label: t(`field.checklist-${change.group}`),
          item: null,
          locale: null,
          before: change.before ?? empty,
          after: change.after ?? empty,
        };
      }
      if (change.field === 'name') {
        return {
          group: 'translations',
          label: t('field.name'),
          item: null,
          locale: languageName(change.locale, locale),
          before: change.before ?? empty,
          after: change.after ?? empty,
        };
      }
      const word = (value: string | null) =>
        value === null ? empty : change.field === 'status' ? t(`status.${value}`) : value;
      return {
        group: 'settings',
        label: t(`field.${change.field}`),
        item: null,
        locale: null,
        before: word(change.before),
        after: word(change.after),
      };
    },
    [t],
  );

  const authorOf = useCallback(
    (revision: ActivityRevision): string =>
      revision.by.kind === 'system'
        ? t('who.system')
        : revision.by.kind === 'platform'
          ? t('who.platform')
          : (revision.by.displayName ?? t('who.former')),
    [t],
  );

  const timeline: readonly RevisionTimelineItem[] = useMemo(
    () =>
      items.map((item) => {
        const counts = GROUPS.map((group) => ({
          group,
          count: item.changes.filter((change) => change.group === group).length,
        })).filter((entry) => entry.count > 0);
        const parts = counts.map((entry) => t(`summary.${entry.group}`, { count: entry.count }));
        const summary =
          item.action === 'baseline'
            ? t('baseline')
            : partsText([t(`action.${item.action}`), ...parts], locale);
        return {
          no: item.no,
          title: t('revision', { number: item.no }),
          summary:
            item.reason === null
              ? summary
              : partsText([summary, t('reason', { reason: item.reason })], locale),
          meta: partsText([authorOf(item), instant(item.at)], locale),
          bulk: false,
          created: item.action === 'created' || item.action === 'baseline',
          counts,
        };
      }),
    [items, t, authorOf, locale],
  );

  const loadGroup = useCallback(
    (no: number, group: RevisionGroup, limit: number) => {
      const revision = items.find((item) => item.no === no);
      if (revision === undefined) return Promise.resolve(null);
      return Promise.resolve(
        revision.changes
          .filter((change) => change.group === group)
          .slice(0, limit)
          .map(viewOf),
      );
    },
    [items, viewOf],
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

  const shownAll =
    all === null
      ? []
      : (items.find((item) => item.no === all.no)?.changes ?? [])
          .filter((change) => change.group === all.group)
          .map(viewOf);

  return (
    <>
      <RevisionTimeline
        state={state}
        items={timeline}
        hasMore={next !== null}
        loadingMore={more}
        labels={labels}
        loadGroup={loadGroup}
        onLoadMore={() => void load(next, false)}
        onRetry={() => void load(null, true)}
        onShowAll={(no, group) => setAll({ no, group })}
      />
      {all === null ? null : (
        <Dialog
          open
          title={`${t('revision', { number: all.no })} · ${t(`group.${all.group}`)}`}
          onClose={() => setAll(null)}
          actions={
            <Button variant="secondary" onClick={() => setAll(null)}>
              {t('close')}
            </Button>
          }
        >
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {shownAll.map((change, index) => (
              <li key={`${change.item ?? ''}-${index}`}>
                <bdi>{change.item ?? change.label}</bdi>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
