'use client';

import {
  Button,
  Card,
  EmptyState,
  SuperList,
  browserStorage,
  listSkeletonRowCount,
  prefsKey,
  readIds,
  useBaseTabCounts,
  useListLoading,
  useRowSelection,
  useSuperListQuery,
  writeIds,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import { SalesSavedViews } from '../../sales/sales-saved-views.tsx';
import { useSavedFilters } from '../../sales/sales-saved.ts';
import { SelectionBar } from '../../sales/selection-bar.tsx';
import { numberFormat, partsText } from '../../shared/intl.ts';
import { DEFAULT_COLUMNS, cleanColumns, type OptionalColumn } from './activity-columns.ts';
import { ActivityBulk } from './activity-export.tsx';
import {
  ActivityColumnsPanel,
  ActivityFilterPanel,
  ActivitySortPanel,
} from './activity-panels.tsx';
import { queryString, searchText } from './activity-query.ts';
import { LIST_KEY, payloadOf, queryOf, type SavedPayload } from './activity-saved.ts';
import { ActivityTable } from './activity-table.tsx';
import {
  DEFAULT_QUERY,
  FILTER_FIELDS,
  PAGE_SIZES,
  SEARCH_MAX,
  SEARCH_TEXT,
  SELECTION_MAX,
  VIEWS,
  defaultDirection,
  filterCount,
  type ActivityCounts,
  type ActivityPage,
  type FilterField,
  type Filters,
  type Query,
  type View,
} from './activity-types.ts';

type Failure = 'denied' | 'refused' | 'unavailable';

function failureOf(status: number, code: string): Failure {
  if (status === 403) return 'denied';
  // The API refused the query itself: asking again can never work.
  if (code === 'validation.failed') return 'refused';
  return 'unavailable';
}

// The query rules of the kit hook, kept at module level so they stay the same between renders.
const forView = (view: string): Query => ({ ...DEFAULT_QUERY, view: view as View });
const withView = (current: Query, view: string): Query => ({ ...current, view: view as View });
const searchOf = (current: Query): string => current.q;
const withSearch = (current: Query, text: string): Query => ({ ...current, q: searchText(text) });

/**
 * The Activity tab of the seller page (seller page v2, phase 9) as a super list: who changed what
 * on this seller and when, from the audit rows of every module. Views (All, People, System) with
 * their counts, one search box (words of the action), the filter, sort and column panels with
 * their chips, then one page of rows. It follows the Market's List paging setting: page numbers
 * with a total, or Previous and next. Rows can be selected for the one bulk action, Export (the
 * download is audited). Saved filters (personal and shared) are tabs after the views. Field names
 * only: the tab never shows a value, an amount or a reason text. Read only.
 */
export function ActivityList({
  sellerId,
  paging,
  accountId,
  marketId,
  zone,
  auditLog = false,
  csrfToken,
}: {
  readonly sellerId: string;
  /** The Market's "List paging" setting, Previous and next when it could not be read. */
  readonly paging: ListPagingMode;
  /** The signed-in admin (the column choice is kept per admin). */
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the date presets (ADR-0005). */
  readonly zone: string;
  /**
   * security.audit-log.view: the API then also answers records that only mention this seller, and
   * each row opens its record in the Audit log.
   */
  readonly auditLog?: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.activity');
  const ts = useTranslations('sales-lists');
  const tl = useTranslations('load');
  const locale = useLocale();
  const list = useSuperListQuery<Query>({
    defaultQuery: DEFAULT_QUERY,
    forView,
    withView,
    searchOf,
    withSearch,
  });
  const { query, draft, setDraft, savedId, change, goToPage, paginate, openView, reset } = list;
  const { openSaved, forgetSaved } = list;
  const path = `sellers/admin/${encodeURIComponent(sellerId)}/activity`;

  const [answer, setAnswer] = useState<ActivityPage | null>(null);
  const [counts, setCounts] = useState<ActivityCounts | null>(null);
  // A saved filter is a tab of its own: it does not narrow the counts of the built-in tabs.
  const tabCounts = useBaseTabCounts<ActivityCounts>({
    savedId,
    live: counts,
    load: async () => {
      const request = queryString(DEFAULT_QUERY, { paging, zone, now: new Date() });
      const result = await callApi<ActivityPage>('GET', `${path}?${request}`);
      return result.ok ? result.body.counts : null;
    },
  });
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [hinted, setHinted] = useState(false);
  const [columns, setColumns] = useState<readonly OptionalColumn[]>(DEFAULT_COLUMNS);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const latest = useRef(0);
  const storageKey = prefsKey('admin', marketId, accountId, 'seller-activity-columns');
  // After a page change the focus moves to the top of the list, so a keyboard or screen reader
  // user starts on the new rows and not on the pager they used.
  const listTop = useRef<HTMLDivElement>(null);
  const focusList = useRef(false);
  const { saved, reload: loadSaved } = useSavedFilters<SavedPayload>(LIST_KEY);
  const [dialog, setDialog] = useState<'save' | 'manage' | null>(null);

  useEffect(() => {
    setColumns(cleanColumns(readIds(browserStorage(), storageKey)));
  }, [storageKey]);

  // A saved tab that was deleted (here or by its owner) is no longer the one on show.
  useEffect(() => {
    if (savedId !== null && saved !== null && !saved.items.some((item) => item.id === savedId)) {
      forgetSaved();
    }
  }, [saved, savedId, forgetSaved]);

  // The date presets are read at each load (and each Try again), on the clock of the list's zone.
  const load = useCallback(
    async (asked: Query) => {
      const now = new Date();
      const request = queryString(asked, { paging, zone, now });
      const ticket = ++latest.current;
      setLoading(true);
      setFailure(null);
      const result = await callApi<ActivityPage>('GET', `${path}?${request}`);
      if (ticket !== latest.current) return;
      setLoading(false);
      if (!result.ok) {
        focusList.current = false;
        const { status, code, details } = result.failure;
        if (status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        if (code === 'validation.failed') {
          // The panel never builds an invalid query: say what the API refused, once, for support.
          console.warn('sellers.activity-refused', details?.fields ?? []);
        }
        setFailure(failureOf(status, code));
        return;
      }
      setFailure(null);
      setAnswer(result.body);
      setCounts(result.body.counts);
      setReadAt(now);
    },
    [paging, zone, path],
  );

  // A query that is equal in content is not a new list: load again only when it changed.
  const queryNow = useRef(query);
  queryNow.current = query;
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    void load(queryNow.current);
  }, [load, queryKey]);

  // A new view, search, filter or sort is another list: the selection does not follow it. Paging
  // keeps it, so rows can be ticked on several pages.
  const listKey = JSON.stringify([query.view, query.q, query.filters, query.sort, query.direction]);
  const rows = answer?.items;
  const pageIds = useMemo(() => rows?.map((row) => row.id) ?? [], [rows]);
  const selection = useRowSelection(pageIds, SELECTION_MAX, listKey);
  // Panel loading L2: skeleton rows on the first load, dimmed rows on a later one.
  const status = useListLoading(loading, answer !== null);
  // A first load that runs past 30 s gives up: its answer is dropped and Try again starts anew.
  useEffect(() => {
    if (!status.stalled) return;
    latest.current += 1;
    setLoading(false);
    setFailure('unavailable');
  }, [status.stalled]);

  useEffect(() => {
    if (!loading && focusList.current) {
      focusList.current = false;
      listTop.current?.focus();
    }
  }, [loading, answer]);

  // The API answers with a total only for page numbers: its answer, not the setting, says which
  // footer fits the rows on show.
  const mode: ListPagingMode = answer === null || answer.total === null ? 'prev-next' : paging;

  // A page past the end goes back to the last one that has rows.
  useEffect(() => {
    if (answer === null || loading || failure !== null || answer.items.length > 0) return;
    if (answer.page > 1) {
      const last =
        answer.total === null
          ? answer.page - 1
          : Math.max(1, Math.ceil(answer.total / answer.pageSize));
      goToPage(Math.max(1, Math.min(last, answer.page - 1)));
    }
  }, [answer, loading, failure, goToPage]);

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const saveColumns = (next: readonly OptionalColumn[]) => {
    setColumns(next);
    writeIds(browserStorage(), storageKey, next);
  };
  const clearAll = () => reset({ q: '', filters: {} });
  const withoutFilter = (field: FilterField): Filters =>
    Object.fromEntries(Object.entries(query.filters).filter(([name]) => name !== field));
  const filterValue = (field: FilterField): string | null => {
    switch (field) {
      case 'area':
        return query.filters.area === undefined ? null : t(`area.${query.filters.area}`);
      case 'when':
        return query.filters.when === undefined ? null : ts(`date-preset.${query.filters.when}`);
    }
  };
  const chips = [
    ...(query.q !== ''
      ? [
          {
            key: 'search',
            label: t('chip-search', { text: query.q }),
            onRemove: () => reset({ q: '' }),
          },
        ]
      : []),
    ...FILTER_FIELDS.flatMap((field) => {
      const value = filterValue(field);
      return value === null
        ? []
        : [
            {
              key: field,
              label: ts('chip', { field: t(`filter.name.${field}`), value }),
              onRemove: () => change({ filters: withoutFilter(field) }),
            },
          ];
    }),
  ].map((chip) => ({ ...chip, removeLabel: ts('chip-remove', { filter: chip.label }) }));
  const filtered = chips.length > 0;
  // "Save filter" is offered on a built-in tab when a filter is on; the search is never saved.
  const canSave = saved !== null && savedId === null && filterCount(query.filters) > 0;
  const sortField = t(`sort.field.${query.sort}`);
  const sortOrder = t(
    `sort.${query.sort}.${query.direction === defaultDirection(query.sort) ? 'first' : 'second'}`,
  );
  const summary = partsText(
    [
      t(`view.${query.view}`),
      ...chips.filter((chip) => chip.key !== 'search').map((chip) => chip.label),
      ...(query.sort !== DEFAULT_QUERY.sort || query.direction !== defaultDirection(query.sort)
        ? [ts('saved.summary-sort-order', { field: sortField, order: sortOrder })]
        : []),
    ],
    locale,
  );
  const total = failure === null && mode === 'pages' ? (answer?.total ?? null) : null;
  const draftOk = draft.trim() === '' || SEARCH_TEXT.test(draft.trim());
  const showHint = hinted && !draftOk;

  const empty = (
    <EmptyState
      size="compact"
      icon={filtered ? 'search' : 'clock'}
      title={filtered ? t('empty.no-match') : t(`empty.${query.view}`)}
      body={filtered ? t('empty.no-match-help') : undefined}
      action={
        filtered ? (
          <Button variant="secondary" onClick={clearAll}>
            {ts('clear-all')}
          </Button>
        ) : undefined
      }
    />
  );

  if (failure === 'denied') {
    return (
      <Card title={t('title')}>
        <p className="text-fg-muted">{t('no-access')}</p>
      </Card>
    );
  }

  const skeleton = status.skeleton && failure === null;
  const firstLoadError = answer === null && failure === 'unavailable';
  const shown = answer?.items ?? [];
  const wholePageTicked =
    shown.length > 0 &&
    !selection.allMatching &&
    shown.every((row) => selection.selected.has(row.id));
  const moreThanPage =
    mode === 'pages' ? (answer?.total ?? 0) > shown.length : answer?.hasNext === true;
  const start = answer === null ? 0 : (answer.page - 1) * answer.pageSize;

  const table = (
    <div className="flex flex-col gap-4">
      <SelectionBar
        active={selection.selected.size > 0 || selection.allMatching}
        allMatching={selection.allMatching}
        canSelectAll={wholePageTicked && moreThanPage && failure === null}
        labels={{
          selected: t('selection.selected', { count: selection.selected.size }),
          all: total === null ? t('selection.all-open') : t('selection.all', { count: total }),
          selectAll:
            total === null
              ? t('selection.select-all-open')
              : t('selection.select-all', { count: total }),
          clear: t('selection.clear'),
        }}
        onSelectAll={selection.selectAllMatching}
        onClear={selection.clear}
      />
      <div
        ref={listTop}
        tabIndex={-1}
        role="region"
        aria-label={t('title')}
        className="outline-none"
      >
        <ActivityTable
          sellerId={sellerId}
          rows={shown}
          columns={columns}
          zone={zone}
          auditLog={auditLog}
          empty={empty}
          skeletonRows={skeleton ? listSkeletonRowCount(query.pageSize) : undefined}
          selection={selection}
        />
      </div>
    </div>
  );

  return (
    <Card title={t('title')}>
      <SuperList
        heading={{
          embedded: true,
          note: t(auditLog ? 'note' : 'note-own'),
          actions: (
            <ActivityBulk
              sellerId={sellerId}
              selection={{
                ids: [...selection.selected],
                allMatching: selection.allMatching,
                total,
              }}
              query={query}
              paging={paging}
              zone={zone}
              columns={columns}
              now={readAt ?? undefined}
            />
          ),
        }}
        views={{
          label: t('views'),
          activeId: savedId ?? query.view,
          onSelect: (id) => {
            const filter = saved?.items.find((item) => item.id === id);
            if (filter === undefined) openView(id);
            else openSaved(id, queryOf(filter.payload));
          },
          items: [
            ...VIEWS.map((view) => ({
              id: view,
              label: `${t(`view.${view}`)}${tabCounts === null ? '' : ` (${number(tabCounts[view])})`}`,
            })),
            ...(saved?.items ?? []).map((item) => ({ id: item.id, label: item.name })),
          ],
          manage:
            saved === null
              ? null
              : { label: ts('saved.manage-link'), onClick: () => setDialog('manage') },
        }}
        search={{
          label: t('search.label'),
          placeholder: t('search.placeholder'),
          help: t('search.help'),
          value: draft,
          maxLength: SEARCH_MAX,
          onChange: (value) => {
            setHinted(false);
            setDraft(value);
          },
          onBlur: () => setHinted(true),
          onSubmit: (value) => {
            setHinted(true);
            const text = value.trim();
            if (text !== '' && !SEARCH_TEXT.test(text)) return;
            change({ q: searchText(text) });
          },
          extra: showHint ? (
            <p role="status" className="w-full text-sm text-fg-muted">
              {t('search.not-allowed')}
            </p>
          ) : null,
        }}
        filter={{
          label: ts('filter.button'),
          count: filterCount(query.filters),
          panel: (close) => (
            <ActivityFilterPanel
              filters={query.filters}
              auditLog={auditLog}
              onApply={(filters) => change({ filters })}
              close={close}
            />
          ),
        }}
        sort={{
          label: ts('sort.button'),
          panel: () => (
            <ActivitySortPanel
              sort={query.sort}
              direction={query.direction}
              onChange={(sort, direction) => change({ sort, direction })}
            />
          ),
        }}
        columns={{
          label: ts('columns.button'),
          panel: (close) => (
            <ActivityColumnsPanel columns={columns} onSave={saveColumns} close={close} />
          ),
        }}
        sortedLine={t('sorted', { field: sortField, order: sortOrder })}
        chips={
          filtered
            ? {
                chips,
                clearAll: { label: ts('clear-all'), onClick: clearAll },
                ...(canSave
                  ? { save: { label: ts('saved.save-link'), onClick: () => setDialog('save') } }
                  : {}),
                status: total === null || failure !== null ? '' : t('match', { count: total }),
              }
            : null
        }
        failure={
          failure === null
            ? null
            : failure === 'refused'
              ? { message: t('error.refused') }
              : {
                  message: t('error.unavailable'),
                  retry: { label: tl('retry'), onClick: () => void load(query) },
                }
        }
        firstLoadError={firstLoadError}
        loading={loading}
        status={status}
        loadingLabel={t('loading')}
        slowLabel={tl('slow')}
        ready={answer !== null}
        dialogs={
          saved === null ? undefined : (
            <SalesSavedViews
              dialog={dialog}
              onClose={() => setDialog(null)}
              listKey={LIST_KEY}
              payload={payloadOf(query)}
              summary={summary}
              saved={saved}
              csrfToken={csrfToken}
              idPrefix="seller-activity"
              onSaved={(filter) => {
                void loadSaved().then((items) => {
                  // Only a filter that is in the reloaded list can be the tab on show.
                  if (items?.some((item) => item.id === filter.id) === true)
                    openSaved(filter.id, queryOf(filter.payload));
                });
              }}
              onChanged={() => void loadSaved()}
            />
          )
        }
        table={table}
        pagination={
          answer !== null && answer.items.length > 0 && failure === null
            ? {
                mode,
                page: answer.page,
                pageSize: answer.pageSize,
                pageSizes: PAGE_SIZES,
                // Previous and next has no total: the footer is told one row past this page while
                // another follows, so its Next button knows where the end is.
                total:
                  answer.total ??
                  (answer.hasNext
                    ? answer.page * answer.pageSize + 1
                    : start + answer.items.length),
                maxRows: Number.MAX_SAFE_INTEGER,
                range:
                  answer.total === null
                    ? ''
                    : t('range', {
                        from: number(start + 1),
                        to: number(start + answer.items.length),
                        total: number(answer.total),
                      }),
                labels: {
                  rowsPerPage: ts('paging.rows-per-page'),
                  previous: ts('paging.previous'),
                  next: ts('paging.next'),
                  pages: ts('paging.pages'),
                  page: (n) => ts('paging.page', { page: n }),
                  narrowTitle: ts('paging.narrow'),
                  narrowBody: ts('paging.narrow-help'),
                },
                disabled: loading,
                onPage: (target) => {
                  focusList.current = true;
                  goToPage(target);
                },
                onPageSize: (size) => paginate({ pageSize: size }),
              }
            : null
        }
      />
    </Card>
  );
}
