'use client';

import {
  Banner,
  Button,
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
import { marketToday } from '../../dashboard/kpi-range.ts';
import { kpiDayLabel, longDay } from '../../dashboard/kpi-format.ts';
import { listText, numberFormat, partsText } from '../../shared/intl.ts';
import { shortId } from '../../shared/short-id.ts';
import {
  MAX_PAGED_ROWS,
  PAGE_SIZE,
  openTotal,
  pageOfStack,
  stepStack,
  type ListPagingMode,
} from '../cursor-paging.ts';
import { isDatePreset } from '../date-presets.ts';
import { SalesSavedViews } from '../sales-saved-views.tsx';
import { useSavedFilters } from '../sales-saved.ts';
import { SEARCH_MAX, SEARCH_MIN, routeSearch } from '../search-route.ts';
import { SelectionBar } from '../selection-bar.tsx';
import { DeliveryCostsBulk } from './delivery-costs-bulk.tsx';
import {
  COST_COLUMNS,
  DEFAULT_COLUMNS,
  cleanColumns,
  type OptionalColumn,
} from './delivery-costs-columns.ts';
import { DeliveryCostsColumnsPanel } from './delivery-costs-columns-panel.tsx';
import { DeliveryCostsFilterPanel } from './delivery-costs-filter-panel.tsx';
import { queryString } from './delivery-costs-query.ts';
import { useDeliveryCostRowActions } from './delivery-costs-row-actions.tsx';
import {
  LIST_KEY,
  payloadOf,
  queryOf,
  savableFilters,
  type SavedPayload,
} from './delivery-costs-saved.ts';
import { DeliveryCostsSortPanel } from './delivery-costs-sort-panel.tsx';
import { DeliveryCostsTable } from './delivery-costs-table.tsx';
import {
  COST_FILTERS,
  COST_SORTS,
  DEFAULT_QUERY,
  FILTER_FIELDS,
  TABS,
  daysOf,
  filterCount,
  needsCosts,
  startTab,
  tabCount,
  type DeliveryCostCounts,
  type DeliveryCostsPage,
  type FilterField,
  type Filters,
  type Query,
  type Tab,
} from './delivery-costs-types.ts';
import { NO_LINK, staleLinkParams, type ListLink } from './list-link.ts';

/** Rows that can be ticked one by one; "Select all matching" has no such limit. */
const SELECTION_MAX = 200;
const OPEN_ENDED = Number.MAX_SAFE_INTEGER;

type Failure = 'denied' | 'costs-denied' | 'search-unavailable' | 'refused' | 'unavailable';

function failureOf(status: number, code: string, asked: Query): Failure {
  if (status === 403) return needsCosts(asked) ? 'costs-denied' : 'denied';
  if (code === 'validation.failed') return 'refused';
  if (status === 503 && code === 'reporting.search-unavailable') return 'search-unavailable';
  return 'unavailable';
}

const noActions = () => [];

const sortKind = (sort: Query['sort']): 'amount' | 'date' => (sort === 'paid' ? 'date' : 'amount');

// The query rules of the kit hook, at module level so they stay the same between renders.
const forView = (view: string): Query => ({ ...DEFAULT_QUERY, tab: view as Tab });
const withView = (current: Query, view: string): Query => ({
  ...current,
  tab: view as Tab,
  cursors: [],
});
const searchOf = (current: Query): string => current.q;
// Text that asks for nothing (one character) keeps the search the query had; the box shows a hint.
const withSearch = (current: Query, text: string): Query =>
  routeSearch(text).kind === 'too-short' ? current : { ...current, q: text, cursors: [] };

/** Takes out of the address what the list no longer shows; null for a saved filter. */
function forgetInUrl(query: Query | null) {
  try {
    const url = new URL(window.location.href);
    const stale = staleLinkParams(url.searchParams, query);
    if (stale.length === 0) return;
    for (const name of stale) url.searchParams.delete(name);
    // Without a tab, or a seller to name the list, a reload would open the report.
    if (!url.searchParams.has('tab')) url.searchParams.set('tab', 'deliveries');
    window.history.replaceState(window.history.state, '', url);
  } catch {
    // The address bar is a convenience; the list works without it.
  }
}

/**
 * The admin Deliveries list (Fulfilment > Deliveries, tab Deliveries; a super list): tabs
 * with their counts, one search box, the filter, sort and column panels with their
 * chips, then one page of deliveries with what the buyer paid, what the courier cost and the
 * result. It follows the Market's List paging setting. Rows can be selected; the one bulk action is Export.
 * Saved filters (the generic lists routes) add tabs after the built-in ones.
 */
export function DeliveryCostsList({
  paging,
  accountId,
  marketId,
  zone,
  marketZone,
  canSeeCosts,
  link = NO_LINK,
  csrfToken = '',
}: {
  /** The Market's "List paging" setting, Previous and next when it could not be read. */
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  /** The Market's IANA zone: the Paid filter is in Market days, as in the report. */
  readonly marketZone: string;
  /** The session holds the costs key: the cost columns, the tab Loss and the filters by a cost. */
  readonly canSeeCosts: boolean;
  /** The tab and conditions of the address; each condition is a chip that can be removed. */
  readonly link?: ListLink;
  readonly csrfToken?: string;
}) {
  const t = useTranslations('delivery-costs');
  const ts = useTranslations('sales-lists');
  const to = useTranslations('orders');
  const tl = useTranslations('load');
  const locale = useLocale();
  const {
    query,
    draft,
    setDraft,
    savedId,
    change: changeQuery,
    goToPage,
    paginate,
    openView,
    openSaved: openSavedTab,
    forgetSaved,
    reset,
  } = useSuperListQuery<Query>({
    defaultQuery: { ...DEFAULT_QUERY, ...link.query, tab: link.query.tab ?? DEFAULT_QUERY.tab },
    forView,
    withView,
    searchOf,
    withSearch,
  });
  // Any change of what is asked for starts again at the first page (and the first cursor).
  const change = (patch: Partial<Query>) => changeQuery({ cursors: [], ...patch });

  // With no link the page opens on Cost over cap when something is flagged, else on All. The first
  // load (All) carries the counts that decide it, so its rows are never shown on the way.
  const starting = useRef(Object.keys(link.query).length === 0);
  const openViewNow = useRef(openView);
  openViewNow.current = openView;

  const [answer, setAnswer] = useState<DeliveryCostsPage | null>(null);
  const [liveCounts, setCounts] = useState<DeliveryCostCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [hinted, setHinted] = useState(false);
  const [columns, setColumns] = useState<readonly OptionalColumn[]>(DEFAULT_COLUMNS);
  const latest = useRef(0);
  const storageKey = prefsKey('admin', marketId, accountId, 'delivery-costs-columns');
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

  // The date presets are read at each load, on the clock of the list's zone.
  const load = useCallback(
    async (asked: Query) => {
      const request = queryString(asked, { paging, marketZone, now: new Date() });
      const ticket = ++latest.current;
      // A link or a saved filter can ask for what needs the costs key: the answer is known.
      if (!canSeeCosts && needsCosts(asked)) {
        setLoading(false);
        setFailure('costs-denied');
        return;
      }
      setLoading(true);
      setFailure(null);
      const result = await callApi<DeliveryCostsPage>(
        'GET',
        `reporting/admin/deliveries?${request}`,
      );
      if (ticket !== latest.current) return;
      if (result.ok && starting.current) {
        starting.current = false;
        const first = startTab(result.body.counts);
        if (first !== 'all') {
          // Another list is about to load: keep the skeleton, keep the counts.
          setCounts(result.body.counts);
          openViewNow.current(first);
          return;
        }
      }
      setLoading(false);
      if (!result.ok) {
        const { status, code, details } = result.failure;
        if (status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        if (code === 'validation.failed') {
          console.warn('delivery-costs.list-refused', details?.fields ?? []);
        }
        setFailure(failureOf(status, code, asked));
        return;
      }
      setAnswer(result.body);
      setCounts(result.body.counts);
    },
    [paging, marketZone, canSeeCosts],
  );

  // A saved filter is a tab of its own: it does not narrow the counts of the built-in tabs.
  const counts = useBaseTabCounts<DeliveryCostCounts>({
    savedId,
    live: liveCounts,
    load: async () => {
      const request = queryString(DEFAULT_QUERY, { paging, marketZone, now: new Date() });
      const result = await callApi<DeliveryCostsPage>(
        'GET',
        `reporting/admin/deliveries?${request}`,
      );
      return result.ok ? result.body.counts : null;
    },
  });

  const queryNow = useRef(query);
  queryNow.current = query;
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    void load(queryNow.current);
  }, [load, queryKey]);

  // A link is only a start: what the admin changed since does not come back on a reload.
  useEffect(() => {
    forgetInUrl(savedId === null ? queryNow.current : null);
  }, [queryKey, savedId]);

  // A new tab, search, filter or sort is another list: the selection does not follow it.
  const listKey = JSON.stringify([
    query.tab,
    query.q,
    query.filters,
    query.sellerId,
    query.sort,
    query.direction,
  ]);
  const rows = answer?.deliveries;
  const pageIds = useMemo(() => rows?.map((row) => row.sellerOrderId) ?? [], [rows]);
  const selection = useRowSelection(pageIds, SELECTION_MAX, listKey);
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

  const mode: ListPagingMode = answer === null || answer.total === null ? 'prev-next' : paging;
  const page = mode === 'pages' ? (answer?.page ?? query.page) : pageOfStack(query.cursors);

  // A page past the end goes back to the last one that has rows.
  useEffect(() => {
    if (answer === null || loading || failure !== null || answer.deliveries.length > 0) return;
    if (mode === 'pages' && answer.page !== null && answer.page > 1) {
      const last = Math.max(1, Math.ceil((answer.total ?? 0) / answer.pageSize));
      goToPage(Math.min(last, answer.page - 1));
    } else if (mode === 'prev-next' && query.cursors.length > 0) {
      paginate({ cursors: query.cursors.slice(0, -1) });
    }
  }, [answer, loading, failure, mode, query.cursors, goToPage, paginate]);

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const draftRoute = routeSearch(draft);
  // The hint about the typed text waits for the box to lose focus or Enter.
  const showHint = hinted && draftRoute.kind === 'too-short';

  const saveColumns = (next: readonly OptionalColumn[]) => {
    setColumns(next);
    writeIds(browserStorage(), storageKey, next);
  };
  const clearAll = () => {
    reset({ q: '', filters: {}, sellerId: null, cursors: [] });
  };
  const withoutFilter = (field: FilterField): Filters =>
    Object.fromEntries(Object.entries(query.filters).filter(([name]) => name !== field));

  const today = marketToday(marketZone);
  /** "24 Nov"; with its year when it is not this one. */
  const day = (value: string) =>
    (value.slice(0, 4) === today.slice(0, 4) ? kpiDayLabel : longDay)(value, locale);
  const filterValue = (field: FilterField): string | null => {
    const { filters } = query;
    switch (field) {
      case 'deliveryMethod':
        return filters.deliveryMethod === undefined
          ? null
          : to(`delivery-method.${filters.deliveryMethod}`);
      case 'courier':
      case 'fleet': {
        const fleet = filters[field];
        if (fleet === undefined) return null;
        return fleet === 'not-recorded' ? t('not-recorded') : t(`fleet.${fleet}`);
      }
      case 'state':
        return filters.state === undefined
          ? null
          : filters.state === 'not-recorded'
            ? t('not-recorded')
            : filters.state;
      case 'freeDelivery':
        return filters.freeDelivery === undefined ? null : t(`free-reason.${filters.freeDelivery}`);
      case 'costStatus':
        return filters.costStatus === undefined ? null : t(`cost-status.${filters.costStatus}`);
      case 'paid': {
        const { paid } = filters;
        if (paid === undefined) return null;
        if (isDatePreset(paid)) return ts(`date-preset.${paid}`);
        const { from, to: last } = daysOf(paid) ?? { from: '', to: '' };
        if (last === '') return t('filter.days-from', { from: day(from) });
        if (from === '') return t('filter.days-to', { to: day(last) });
        return from === last ? day(from) : t('filter.days', { from: day(from), to: day(last) });
      }
    }
  };
  /** A custom range of days is on, which a saved filter does not keep. */
  const unsavedDays = query.filters.paid !== undefined && !isDatePreset(query.filters.paid);
  const route = routeSearch(query.q);
  const chips = [
    ...(route.kind === 'q' || route.kind === 'search'
      ? [
          {
            key: 'search',
            label: t('chip-search', { text: route.value }),
            onRemove: () => reset({ q: '', cursors: [] }),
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
    ...(query.sellerId === null
      ? []
      : [
          {
            key: 'sellerId',
            label: t('chip-seller', {
              name:
                rows?.find((row) => row.sellerId === query.sellerId)?.storeName?.trim() ||
                shortId(query.sellerId),
            }),
            onRemove: () => {
              change({ sellerId: null });
            },
          },
        ]),
  ].map((chip) => ({ ...chip, removeLabel: ts('chip-remove', { filter: chip.label }) }));
  const filtered = chips.length > 0;
  const canSave = saved !== null && savedId === null && chips.length > (unsavedDays ? 1 : 0);
  // Without shipping's key the API ranks a cost sort by the newest payment instead: say so.
  const fellBack = answer?.costsAvailable === false && COST_SORTS.includes(query.sort);
  const shownSort = fellBack ? 'paid' : query.sort;
  const shownDirection = fellBack ? 'desc' : query.direction;
  const sortField = t(`sort.field.${shownSort}`);
  const sortOrder = t(
    `sort.${sortKind(shownSort)}.${shownDirection === 'desc' ? 'first' : 'second'}`,
  );
  const summary = partsText(
    [
      t(`tab.${query.tab}`),
      ...chips
        .filter((chip) => chip.key in savableFilters(query.filters))
        .map((chip) => chip.label),
      ...(paging === 'pages' &&
      (query.sort !== DEFAULT_QUERY.sort || query.direction !== DEFAULT_QUERY.direction)
        ? [ts('saved.summary-sort', { field: listText([sortField, sortOrder], locale) })]
        : []),
      ...(unsavedDays ? [t('filter.days-not-saved')] : []),
    ],
    locale,
  );

  const total = failure === null && mode === 'pages' ? (answer?.total ?? null) : null;
  const rowActions = useDeliveryCostRowActions();

  const empty = (
    <EmptyState
      size="compact"
      icon={filtered ? 'search' : 'wallet'}
      title={filtered ? t('empty.no-match') : t(`empty.${query.tab}.title`)}
      body={
        filtered
          ? t('empty.no-match-help')
          : t.has(`empty.${query.tab}.body`)
            ? t(`empty.${query.tab}.body`)
            : undefined
      }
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
      <div>
        <p className="text-fg-muted">{t('no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('back-home')}
          </a>
        </p>
      </div>
    );
  }

  const skeleton = status.skeleton && failure === null;
  const firstLoadError = answer === null && failure === 'unavailable';
  const searchDown = failure === 'search-unavailable';
  const shown = answer?.deliveries ?? [];
  const wholePageTicked =
    shown.length > 0 &&
    !selection.allMatching &&
    shown.every((row) => selection.selected.has(row.sellerOrderId));
  const moreThanPage =
    mode === 'pages'
      ? (answer?.total ?? 0) > shown.length
      : answer?.nextCursor !== null || query.cursors.length > 0;
  const start = (page - 1) * PAGE_SIZE;
  const seesCosts = canSeeCosts && answer?.costsAvailable !== false;
  // Without the cost figures those columns would be a wall of "Unavailable": the banner says why.
  const shownColumns = seesCosts
    ? columns
    : columns.filter((column) => !COST_COLUMNS.includes(column));

  const costsDenied = failure === 'costs-denied';
  const { finished = true, completeFrom = null } = answer?.history ?? {};

  const table = costsDenied ? (
    <Banner tone="info">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{t('costs-denied')}</span>
        <Button
          variant="secondary"
          onClick={() =>
            change({
              ...(query.tab === 'loss' ? { tab: 'all' as const } : {}),
              filters: Object.fromEntries(
                Object.entries(query.filters).filter(
                  ([field]) => !(COST_FILTERS as readonly string[]).includes(field),
                ),
              ),
            })
          }
        >
          {t('costs-denied-action')}
        </Button>
      </div>
    </Banner>
  ) : searchDown ? (
    <Banner tone="critical">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{t('error.search-unavailable')}</span>
        <Button variant="secondary" onClick={() => void load(query)}>
          {tl('retry')}
        </Button>
      </div>
    </Banner>
  ) : (
    <div className="flex flex-col gap-4">
      {answer !== null && !answer.costsAvailable && failure === null ? (
        <Banner tone="info">{t('costs-unavailable')}</Banner>
      ) : null}
      {!finished && failure === null ? (
        <Banner tone="attention" title={t('report.history.title')}>
          <p>
            {completeFrom === null
              ? t('history-not-started')
              : t('history-from', { day: longDay(completeFrom, locale) })}
          </p>
        </Banner>
      ) : null}
      {mode === 'pages' && (answer?.total ?? 0) > MAX_PAGED_ROWS ? (
        <Banner tone="info">{t('too-many', { limit: number(MAX_PAGED_ROWS) })}</Banner>
      ) : null}
      {answer?.searchScope === 'stores' && failure === null ? (
        <Banner tone="info">{t('search-stores')}</Banner>
      ) : null}
      {answer?.searchCapped === true && failure === null ? (
        <Banner tone="info">{t('search-capped')}</Banner>
      ) : null}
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
      <div ref={listTop} tabIndex={-1} className="outline-none">
        <DeliveryCostsTable
          rows={shown}
          columns={shownColumns}
          zone={zone}
          empty={empty}
          skeletonRows={skeleton ? listSkeletonRowCount(PAGE_SIZE) : undefined}
          // Rows kept after a failed refresh belong to another list than the query: no actions.
          actions={failure === null ? rowActions : noActions}
          selection={selection}
        />
      </div>
    </div>
  );

  return (
    <SuperList
      heading={{
        actions: (
          <DeliveryCostsBulk
            selection={{ ids: [...selection.selected], allMatching: selection.allMatching, total }}
            query={query}
            paging={paging}
            zone={zone}
            marketZone={marketZone}
            columns={shownColumns}
          />
        ),
      }}
      views={{
        label: t('tabs'),
        activeId: savedId ?? query.tab,
        onSelect: (id) => {
          starting.current = false;
          const filter = saved?.items.find((item) => item.id === id);
          if (filter === undefined) openView(id);
          else openSavedTab(id, queryOf(filter.payload, paging));
        },
        items: [
          // Loss stays while a link has it open, so that the tab on show is always in the row.
          ...TABS.filter((view) => view !== 'loss' || canSeeCosts || query.tab === 'loss').map(
            (view) => {
              // A count that could not be read is left out, never shown as zero.
              const count = counts === null ? null : tabCount(counts, view);
              return {
                id: view,
                label: `${t(`tab.${view}`)}${count === null ? '' : ` (${number(count)})`}`,
                ...(t.has(`tab-title.${view}`) ? { title: t(`tab-title.${view}`) } : {}),
              };
            },
          ),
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
        value: draft,
        maxLength: SEARCH_MAX,
        onChange: (value) => {
          setHinted(false);
          setDraft(value);
        },
        onBlur: () => setHinted(true),
        onSubmit: (value) => {
          setHinted(true);
          if (routeSearch(value).kind === 'too-short') return;
          change({ q: value });
        },
        extra: showHint ? (
          <p role="status" className="w-full text-sm text-fg-muted">
            {t('search.too-short', { min: SEARCH_MIN })}
          </p>
        ) : null,
      }}
      filter={{
        label: ts('filter.button'),
        count: filterCount(query.filters),
        panel: (close) => (
          <DeliveryCostsFilterPanel
            filters={query.filters}
            states={answer?.states ?? []}
            today={today}
            costsAvailable={seesCosts}
            onApply={(filters) => change({ filters })}
            close={close}
          />
        ),
      }}
      {...(paging === 'pages'
        ? {
            sort: {
              label: ts('sort.button'),
              panel: () => (
                <DeliveryCostsSortPanel
                  sort={query.sort}
                  direction={query.direction}
                  onChange={(sort, direction) => change({ sort, direction })}
                  costsAvailable={seesCosts}
                />
              ),
            },
          }
        : {})}
      columns={{
        label: ts('columns.button'),
        panel: (close) => (
          <DeliveryCostsColumnsPanel columns={columns} onSave={saveColumns} close={close} />
        ),
      }}
      sortedLine={
        paging === 'pages'
          ? t('sorted', { field: sortField, order: sortOrder })
          : t('sorted-newest')
      }
      chips={
        filtered || canSave
          ? {
              chips,
              ...(filtered ? { clearAll: { label: ts('clear-all'), onClick: clearAll } } : {}),
              ...(canSave
                ? { save: { label: ts('saved.save-link'), onClick: () => setDialog('save') } }
                : {}),
              status: total === null || failure !== null ? '' : t('match', { count: total }),
            }
          : null
      }
      failure={
        failure === null || searchDown || costsDenied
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
      ready={answer !== null || searchDown || costsDenied}
      dialogs={
        saved === null ? undefined : (
          <SalesSavedViews
            dialog={dialog}
            onClose={() => setDialog(null)}
            listKey={LIST_KEY}
            payload={payloadOf(query, paging)}
            summary={summary}
            saved={saved}
            csrfToken={csrfToken}
            idPrefix="delivery-costs"
            onSaved={(filter) => {
              void loadSaved().then((items) => {
                if (items?.some((item) => item.id === filter.id) === true)
                  openSavedTab(filter.id, queryOf(filter.payload, paging));
              });
            }}
            onChanged={() => void loadSaved()}
          />
        )
      }
      table={table}
      pagination={
        answer !== null && answer.deliveries.length > 0 && failure === null
          ? {
              mode,
              page,
              pageSize: PAGE_SIZE,
              pageSizes: [PAGE_SIZE],
              total:
                mode === 'pages'
                  ? Math.min(answer.total ?? 0, MAX_PAGED_ROWS)
                  : openTotal(page, answer.deliveries.length, answer.nextCursor !== null),
              maxRows: mode === 'pages' ? MAX_PAGED_ROWS : OPEN_ENDED,
              range:
                mode === 'pages' && answer.total !== null
                  ? to('range', {
                      from: number(start + 1),
                      to: number(start + answer.deliveries.length),
                      total: number(answer.total),
                    })
                  : '',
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
                if (mode === 'pages') goToPage(target);
                else paginate({ cursors: stepStack(query.cursors, target, answer.nextCursor) });
              },
              onPageSize: () => {},
            }
          : null
      }
    />
  );
}
