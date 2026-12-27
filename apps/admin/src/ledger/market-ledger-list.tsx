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
  useListLoading,
  useRowSelection,
  useSuperListQuery,
  writeIds,
  type MenuItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../sales/cursor-paging.ts';
import { stepStack } from '../sales/cursor-paging.ts';
import { SelectionBar } from '../sales/selection-bar.tsx';
import { useSavedTabs } from '../sales/use-saved-tabs.tsx';
import { listText, numberFormat, partsText } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import {
  DEFAULT_COLUMNS,
  cleanColumns,
  type OptionalColumn,
} from '../commission/ledger/ledger-columns.ts';
import { LedgerColumnsPanel } from '../commission/ledger/ledger-columns-panel.tsx';
import { LedgerFilterPanel } from '../commission/ledger/ledger-filter-panel.tsx';
import {
  FILTER_FIELDS,
  MAX_PAGED_ROWS,
  PAGE_SIZES,
  SELECTION_MAX,
  defaultDirection,
  filterCount,
  type FilterField,
  type Filters,
} from '../commission/ledger/ledger-list-types.ts';
import { stepLabel } from '../commission/ledger/ledger-query.ts';
import { payloadOf, queryOf } from '../commission/ledger/ledger-saved.ts';
import { LedgerSortPanel } from '../commission/ledger/ledger-sort-panel.tsx';
import { SellerPicker } from '../customers/seller-names.tsx';
import { SEARCH_MAX, SEARCH_MIN } from '../sales/search-route.ts';
import { MarketLedgerBulk } from './list/market-ledger-export.tsx';
import {
  canShowAllDates,
  isBounded,
  needsBound,
  pagingOf,
  queryString,
  savedPart,
  searchRoute,
  sortOf,
  withSearchText,
} from './list/market-ledger-query.ts';
import { MarketLedgerTable } from './list/market-ledger-table.tsx';
import {
  DEFAULT_FILTERS,
  DEFAULT_QUERY,
  FIXED_COLUMNS,
  LIST_KEY,
  isDefaultFilters,
  type MarketLedgerPage,
  type MarketLedgerQuery,
  type MarketLedgerRow,
} from './list/market-ledger-types.ts';

type Failure = 'denied' | 'refused' | 'too-broad' | 'search-unavailable' | 'unavailable';

function failureOf(
  status: number,
  code: string,
  fields: readonly { readonly path: string; readonly code: string }[],
): Failure {
  if (status === 403) return 'denied';
  if (code === 'commission-payouts.search-unavailable') return 'search-unavailable';
  // The API refused the query itself: asking again can never work.
  if (code === 'validation.failed') {
    return fields.some((field) => field.code === 'too-broad') ? 'too-broad' : 'refused';
  }
  return 'unavailable';
}

const noActions = () => [];

// The query rules of the kit hook, kept at module level so they stay the same between renders.
// One built-in tab, All: opened from a saved tab it is the list as it opens.
const forView = (): MarketLedgerQuery => DEFAULT_QUERY;
const withView = (current: MarketLedgerQuery): MarketLedgerQuery => current;
const searchOf = (current: MarketLedgerQuery): string => current.q;

/** The `?sellerId=` of a link is only a start: removing its chip should not come back on reload. */
function forgetSellerInUrl() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('sellerId')) return;
    url.searchParams.delete('sellerId');
    window.history.replaceState(window.history.state, '', url);
  } catch {
    // The address bar is a convenience; the list works without it.
  }
}

/**
 * The Ledger page (accounting plan 2.3): the ledger rows of every seller as a super list, read only.
 * One search box (a store name, an order reference, or an order or seller order id), the filter,
 * sort and column panels with their chips, and one page of rows. It opens on the last 30 days.
 * With a date filter, one seller or one order it follows the Market's List paging setting; without
 * one the list is every date, newest first, with Previous and next. A store name, a kind or an
 * amount needs one of the three, and the list says so instead of asking the API. Rows can be
 * selected for the one bulk action, Export. Saved filters are tabs after All.
 */
export function MarketLedgerList({
  paging: marketPaging,
  canSeeOrders,
  canSeeSellers,
  accountId,
  marketId,
  zone,
  csrfToken,
  currency: marketCurrency,
  sellerId = null,
}: {
  /** The Market's "List paging" setting, Previous and next when it could not be read. */
  readonly paging: ListPagingMode;
  /** The session holds ordering.order.view: order links and the search by reference. */
  readonly canSeeOrders: boolean;
  /** The session holds sellers.seller.view: seller links and the seller filter. */
  readonly canSeeSellers: boolean;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the date presets (ADR-0005). */
  readonly zone: string;
  /** The CSRF token of the session, for saved filters and the seller search. */
  readonly csrfToken: string;
  /** The currency of the amount filters; null while the ledger has no row that says it. */
  readonly currency: string | null;
  /** One seller's rows on all dates, from a link; shown as a chip that can be removed. */
  readonly sellerId?: string | null;
}) {
  const t = useTranslations('ledger');
  const tc = useTranslations('commission.ledger.list');
  const tk = useTranslations('commission.ledger.kind');
  const ts = useTranslations('sales-lists');
  const tl = useTranslations('load');
  const locale = useLocale();
  const router = useRouter();
  const withSearch = useCallback(
    (current: MarketLedgerQuery, text: string) => withSearchText(current, text, canSeeOrders),
    [canSeeOrders],
  );
  const list = useSuperListQuery<MarketLedgerQuery>({
    defaultQuery: sellerId === null ? DEFAULT_QUERY : { ...DEFAULT_QUERY, filters: {}, sellerId },
    forView,
    withView,
    searchOf,
    withSearch,
  });
  const { query, draft, setDraft, change, goToPage, paginate, reset } = list;
  const savedSortOf = (shown: MarketLedgerQuery) => {
    const saved = savedPart(shown);
    return sortOf(saved, pagingOf(saved, marketPaging, canSeeOrders));
  };
  const savedTabs = useSavedTabs({
    listKey: LIST_KEY,
    idPrefix: 'ledger',
    csrfToken,
    list,
    // A saved filter opens without the seller and the search: it keeps a sort only if it has one then.
    payloadOf: (shown) => payloadOf({ ...shown, ...savedSortOf(shown) }),
    queryOf: (payload) => ({ ...queryOf(payload), sellerId: null }),
    onOpen: forgetSellerInUrl,
  });
  // A change of what is listed starts on the first page with no cursor.
  const changeList = (patch: Partial<MarketLedgerQuery>) => change({ cursors: [], ...patch });

  const [answer, setAnswer] = useState<MarketLedgerPage | null>(null);
  // The currency of the rows, when the page did not know it: the amount steps are units of it.
  const [rowCurrency, setRowCurrency] = useState<string | null>(null);
  const currency = marketCurrency ?? rowCurrency;
  // The name of a seller chosen in the filter, before a row of it has said it.
  const [pickedNames, setPickedNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [hinted, setHinted] = useState(false);
  const [columns, setColumns] = useState<readonly OptionalColumn[]>(DEFAULT_COLUMNS);
  const latest = useRef(0);
  const storageKey = prefsKey('admin', marketId, accountId, 'ledger-columns');
  // After a page change the focus moves to the top of the list, so a keyboard or screen reader
  // user starts on the new rows and not on the pager they used.
  const listTop = useRef<HTMLDivElement>(null);
  // When the rows on show were read: an export of "all matching" reads its date preset on this
  // clock, so the file covers the same window as the screen even across midnight.
  const [readAt, setReadAt] = useState<Date | null>(null);
  const focusList = useRef(false);

  useEffect(() => {
    setColumns(cleanColumns(readIds(browserStorage(), storageKey)));
  }, [storageKey]);

  // Read again when the currency becomes known only if an amount waits for it.
  const byAmount = query.filters.minAmount !== undefined || query.filters.maxAmount !== undefined;
  const amountCurrency = byAmount ? currency : null;

  // The date presets are read at each load (and each Try again), on the clock of the list's zone.
  const load = useCallback(
    async (asked: MarketLedgerQuery) => {
      const ticket = ++latest.current;
      setFailure(null);
      if (needsBound(asked, canSeeOrders)) {
        // The API would refuse it: the list says what is missing instead.
        setLoading(false);
        setAnswer(null);
        return;
      }
      const now = new Date();
      const request = queryString(asked, {
        paging: marketPaging,
        zone,
        now,
        canSeeOrders,
        currency: amountCurrency,
      });
      setLoading(true);
      const result = await callApi<MarketLedgerPage>(
        'GET',
        `commission-payouts/admin/ledger?${request}`,
      );
      if (ticket !== latest.current) return;
      setLoading(false);
      if (!result.ok) {
        const { status, code, details } = result.failure;
        if (status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        const failed = failureOf(status, code, details?.fields ?? []);
        if (failed === 'refused') {
          // The panel never builds an invalid query: say what the API refused, once, for support.
          console.warn('commission-payouts.market-ledger-refused', details?.fields ?? []);
        }
        setFailure(failed);
        return;
      }
      setAnswer(result.body);
      setReadAt(now);
      const seen = result.body.entries[0]?.currency;
      if (seen !== undefined) setRowCurrency(seen);
    },
    [marketPaging, zone, canSeeOrders, amountCurrency],
  );

  // A query that is equal in content is not a new list: load again only when it changed.
  const queryNow = useRef(query);
  queryNow.current = query;
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    void load(queryNow.current);
  }, [load, queryKey]);

  const waiting = needsBound(query, canSeeOrders);
  const bounded = isBounded(query, canSeeOrders);
  const paging = pagingOf(query, marketPaging, canSeeOrders);
  // Previous and next lists the newest record first only: the sort is fixed there.
  const { sort, direction } = sortOf(query, paging);

  // A new search, filter or sort is another list: the selection does not follow it. Paging keeps
  // it, so rows can be ticked on several pages. The search goes in as it is sent (an id
  // lower-cased), so the same id typed in other case keeps the ticks.
  const route = searchRoute(query.q, canSeeOrders);
  const listKey = JSON.stringify([route, query.filters, query.sellerId, sort, direction]);
  const rows = waiting ? undefined : answer?.entries;
  const pageIds = useMemo(() => rows?.map((row) => row.entryId) ?? [], [rows]);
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
  const pageSize = answer?.pageSize ?? query.pageSize;
  const page = mode === 'pages' ? (answer?.page ?? query.page) : query.cursors.length + 1;
  const start = (page - 1) * pageSize;

  // A page past the end (rows left the filter meanwhile) goes back one page. Once per answer: the
  // step back changes the query before the next read starts, and must not step again.
  const steppedBack = useRef<MarketLedgerPage | null>(null);
  useEffect(() => {
    if (answer === null || loading || failure !== null || answer.entries.length > 0) return;
    if (steppedBack.current === answer) return;
    steppedBack.current = answer;
    if (mode === 'pages' && (answer.page ?? 1) > 1) {
      const last =
        answer.total === null ? 1 : Math.max(1, Math.ceil(answer.total / answer.pageSize));
      goToPage(Math.min(last, (answer.page ?? 1) - 1));
    } else if (mode === 'prev-next' && query.cursors.length > 0) {
      paginate({ cursors: query.cursors.slice(0, -1) });
    }
  }, [answer, loading, failure, mode, query.cursors, goToPage, paginate]);

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const draftRoute = searchRoute(draft, canSeeOrders);
  // The hint about the typed text waits for the box to lose focus or Enter, so it is not read out
  // at the first keystroke of every search.
  const showHint = hinted && draftRoute.kind === 'too-short';

  const saveColumns = (next: readonly OptionalColumn[]) => {
    setColumns(next);
    writeIds(browserStorage(), storageKey, next);
  };
  const clearAll = () => {
    reset({ q: '', filters: {}, sellerId: null, cursors: [] });
    forgetSellerInUrl();
  };
  const withoutFilter = (field: FilterField): Filters =>
    Object.fromEntries(Object.entries(query.filters).filter(([name]) => name !== field));

  // The buttons of the empty states go away with the empty state: the focus moves to the list.
  const fromEmpty = (act: () => void) => () => {
    focusList.current = true;
    act();
  };
  const showAllDates = fromEmpty(() => changeList({ filters: withoutFilter('recorded') }));

  const filterValue = (field: FilterField): string | null => {
    const { filters } = query;
    const step = field === 'minAmount' || field === 'maxAmount' ? filters[field] : undefined;
    if (step !== undefined) return currency === null ? null : stepLabel(step, currency, locale);
    if (field === 'kind' && filters.kind !== undefined) return tk(filters.kind);
    if (field === 'side' && filters.side !== undefined) return tc(`filter.side.${filters.side}`);
    if (field === 'recorded' && filters.recorded !== undefined) {
      return ts(`date-preset.${filters.recorded}`);
    }
    return null;
  };
  const sellerName = (id: string): string =>
    rows?.find((row) => row.sellerId === id)?.storeName?.trim() ||
    pickedNames.get(id) ||
    shortId(id);
  const removeSeller = () => {
    changeList({ sellerId: null });
    forgetSellerInUrl();
  };
  const chips = [
    ...(route.kind === 'id' || route.kind === 'reference' || route.kind === 'store'
      ? [
          {
            key: 'search',
            label: t(`chip-${route.kind}`, { text: route.value }),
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
              label: ts('chip', { field: tc(`filter.name.${field}`), value }),
              onRemove: () => changeList({ filters: withoutFilter(field) }),
            },
          ];
    }),
    ...(query.sellerId === null
      ? []
      : [
          {
            key: 'sellerId',
            label: t('chip-seller', { name: sellerName(query.sellerId) }),
            onRemove: removeSeller,
          },
        ]),
  ].map((chip) => ({ ...chip, removeLabel: ts('chip-remove', { filter: chip.label }) }));
  const filtered = chips.length > 0;
  const sortable = paging === 'pages';
  const sortField = tc(`sort.field.${sort}`);
  const sortOrder = tc(`sort.${sort}.${direction === defaultDirection() ? 'first' : 'second'}`);
  const savedSort = savedSortOf(query);
  const sortedOtherwise =
    savedSort.sort !== DEFAULT_QUERY.sort || savedSort.direction !== DEFAULT_QUERY.direction;
  // Save filter is offered when the list shows more than the dates it opens with, and only for a
  // filter that lists rows by itself, without the search and the seller it does not keep.
  const saveLink =
    filterCount(query.filters) > 0 &&
    (!isDefaultFilters(query.filters) || sortedOtherwise) &&
    !needsBound(savedPart(query), canSeeOrders) &&
    failure !== 'refused'
      ? savedTabs.save
      : null;
  // What a saved filter holds, in words (the save dialog shows it).
  const summary = partsText(
    [
      ...chips
        .filter((chip) => chip.key !== 'search' && chip.key !== 'sellerId')
        .map((chip) => chip.label),
      ...(sortedOtherwise
        ? [ts('saved.summary-sort', { field: listText([sortField, sortOrder], locale) })]
        : []),
    ],
    locale,
  );
  const total = failure === null && mode === 'pages' ? (answer?.total ?? null) : null;

  const rowActions = (row: MarketLedgerRow): readonly MenuItem[] => [
    ...(canSeeOrders
      ? [
          {
            id: 'open-order',
            label: t('actions.open-order'),
            onSelect: () => router.push(`/orders/${encodeURIComponent(row.orderId)}`),
          },
        ]
      : []),
    ...(canSeeSellers
      ? [
          {
            id: 'open-seller',
            label: t('actions.open-seller'),
            onSelect: () => router.push(`/sellers/${encodeURIComponent(row.sellerId)}`),
          },
        ]
      : []),
    ...(query.sellerId === row.sellerId
      ? []
      : [
          {
            id: 'only-seller',
            label: t('actions.only-seller'),
            // One seller is a bound of its own: the rows of all dates.
            onSelect: () => {
              const name = row.storeName?.trim();
              if (name) setPickedNames(new Map(pickedNames).set(row.sellerId, name));
              changeList({ sellerId: row.sellerId, filters: withoutFilter('recorded') });
            },
          },
        ]),
  ];

  const clearButton = (
    <Button variant="secondary" onClick={fromEmpty(clearAll)}>
      {ts('clear-all')}
    </Button>
  );
  const dated = query.filters.recorded !== undefined;
  const empty = waiting ? (
    <EmptyState
      size="compact"
      icon="search"
      title={t('empty.narrow')}
      body={t('empty.narrow-help')}
      action={
        <Button
          variant="secondary"
          onClick={fromEmpty(() =>
            changeList({ filters: { ...query.filters, ...DEFAULT_FILTERS } }),
          )}
        >
          {t('empty.last-30-days')}
        </Button>
      }
    />
  ) : filtered ? (
    <EmptyState
      size="compact"
      icon="search"
      title={tc('empty.no-match')}
      body={dated ? t('empty.dates-help') : tc('empty.no-match-help')}
      action={
        canShowAllDates(query, canSeeOrders) ? (
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="secondary" onClick={showAllDates}>
              {t('empty.show-all-dates')}
            </Button>
            {/* With the dates alone, both buttons would do the same. */}
            {chips.length > 1 ? clearButton : null}
          </div>
        ) : (
          clearButton
        )
      }
    />
  ) : (
    <EmptyState size="compact" icon="receipt" title={t('empty.none')} body={t('empty.none-help')} />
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
  const shown = rows ?? [];
  const wholePageTicked =
    shown.length > 0 &&
    !selection.allMatching &&
    shown.every((row) => selection.selected.has(row.entryId));
  const moreThanPage =
    mode === 'pages'
      ? (answer?.total ?? 0) > shown.length
      : answer?.nextCursor !== null || query.cursors.length > 0;

  const table = (
    <div className="flex flex-col gap-4">
      <SelectionBar
        active={selection.selected.size > 0 || selection.allMatching}
        allMatching={selection.allMatching}
        canSelectAll={wholePageTicked && moreThanPage && failure === null}
        labels={{
          selected: tc('selection.selected', { count: selection.selected.size }),
          all: total === null ? tc('selection.all-open') : tc('selection.all', { count: total }),
          selectAll:
            total === null
              ? tc('selection.select-all-open')
              : tc('selection.select-all', { count: total }),
          clear: tc('selection.clear'),
        }}
        onSelectAll={selection.selectAllMatching}
        onClear={selection.clear}
      />
      <div ref={listTop} tabIndex={-1} className="outline-none">
        <MarketLedgerTable
          rows={shown}
          columns={columns}
          zone={zone}
          canSeeOrders={canSeeOrders}
          canSeeSellers={canSeeSellers}
          empty={empty}
          skeletonRows={skeleton ? listSkeletonRowCount(query.pageSize) : undefined}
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
          <MarketLedgerBulk
            selection={{ ids: [...selection.selected], allMatching: selection.allMatching, total }}
            query={query}
            context={{
              paging: marketPaging,
              zone,
              canSeeOrders,
              currency,
              now: readAt ?? new Date(),
            }}
            columns={columns}
          />
        ),
      }}
      notice={
        // Only where the Market has page numbers does the admin miss them here.
        marketPaging === 'pages' && !bounded && !waiting && failure === null ? (
          <Banner tone="info">{t('all-dates')}</Banner>
        ) : undefined
      }
      views={{
        label: tc('views'),
        activeId: list.savedId ?? 'all',
        onSelect: (id) => {
          if (savedTabs.select(id)) return;
          // All is the list as it opens, also when a search or a filter is on.
          reset(DEFAULT_QUERY);
          forgetSellerInUrl();
        },
        items: [{ id: 'all', label: tc('view.all') }, ...savedTabs.items],
        manage: savedTabs.manage,
      }}
      search={{
        label: t('search.label'),
        placeholder: t(canSeeOrders ? 'search.placeholder' : 'search.placeholder-store'),
        value: draft,
        maxLength: SEARCH_MAX,
        help: t(canSeeOrders ? 'search.help' : 'search.help-store'),
        onChange: (value) => {
          setHinted(false);
          setDraft(value);
        },
        onBlur: () => setHinted(true),
        onSubmit: (value) => {
          setHinted(true);
          if (searchRoute(value, canSeeOrders).kind === 'too-short') return;
          change({ ...withSearchText(query, value.trim(), canSeeOrders), page: 1 });
        },
        extra: showHint ? (
          <p role="status" className="w-full text-sm text-fg-muted">
            {t(canSeeOrders ? 'search.too-short' : 'search.too-short-store', { min: SEARCH_MIN })}
          </p>
        ) : null,
      }}
      filter={{
        label: ts('filter.button'),
        count: filterCount(query.filters) + (canSeeSellers && query.sellerId !== null ? 1 : 0),
        panel: (close) => (
          <LedgerFilterPanel
            filters={query.filters}
            currency={currency}
            {...(canSeeSellers
              ? {
                  extra: {
                    value: query.sellerId ?? '',
                    field: {
                      id: 'sellerId',
                      label: t('filter-seller'),
                      options: [],
                      control: ({ label, value, onChange }) => (
                        <SellerPicker
                          label={label}
                          value={value}
                          name={value === '' ? null : sellerName(value)}
                          csrfToken={csrfToken}
                          onChange={(id, name) => {
                            if (name !== null) {
                              setPickedNames((known) => new Map(known).set(id, name));
                            }
                            onChange(id);
                          }}
                        />
                      ),
                    },
                  },
                }
              : {})}
            onApply={(filters, chosen) => {
              if (!canSeeSellers) {
                changeList({ filters });
                return;
              }
              changeList({ filters, sellerId: chosen === '' ? null : chosen });
              if (chosen !== sellerId) forgetSellerInUrl();
            }}
            close={close}
          />
        ),
      }}
      {...(sortable
        ? {
            sort: {
              label: ts('sort.button'),
              panel: () => (
                <LedgerSortPanel
                  sort={query.sort}
                  direction={query.direction}
                  onChange={(field, order) => changeList({ sort: field, direction: order })}
                />
              ),
            },
          }
        : {})}
      columns={{
        label: ts('columns.button'),
        panel: (close) => (
          <LedgerColumnsPanel
            columns={columns}
            fixed={FIXED_COLUMNS.map((id) => ({
              id,
              label: id === 'seller' ? t('col.seller') : tc(`col.${id}`),
            }))}
            onSave={saveColumns}
            close={close}
          />
        ),
      }}
      sortedLine={tc('sorted', { field: sortField, order: sortOrder })}
      chips={
        filtered
          ? {
              chips,
              clearAll: { label: ts('clear-all'), onClick: clearAll },
              ...(saveLink === null ? {} : { save: saveLink }),
              status: total === null || failure !== null ? '' : tc('match', { count: total }),
            }
          : null
      }
      failure={
        failure === null
          ? null
          : failure === 'refused' || failure === 'too-broad'
            ? // Asking again cannot work: no Try again, the words say what to change.
              { message: failure === 'refused' ? tc('error.refused') : t('error.too-broad') }
            : {
                message:
                  failure === 'search-unavailable'
                    ? t('error.search-unavailable')
                    : tc('error.unavailable'),
                retry: { label: tl('retry'), onClick: () => void load(query) },
              }
      }
      firstLoadError={firstLoadError}
      loading={loading}
      status={status}
      loadingLabel={tc('loading')}
      slowLabel={tl('slow')}
      ready={answer !== null || waiting}
      dialogs={savedTabs.dialogs(
        summary,
        chips.map((chip) => chip.key),
      )}
      table={table}
      pagination={
        answer !== null && !waiting && answer.entries.length > 0 && failure === null
          ? {
              mode,
              page,
              pageSize,
              pageSizes: PAGE_SIZES,
              // Page numbers stop at row 1,000,000; Previous and next tells the footer one row past
              // this page while another follows, so Next knows where the end is.
              total:
                mode === 'pages'
                  ? Math.min(answer.total ?? 0, MAX_PAGED_ROWS)
                  : answer.nextCursor !== null
                    ? page * pageSize + 1
                    : start + answer.entries.length,
              maxRows: mode === 'pages' ? MAX_PAGED_ROWS : Number.MAX_SAFE_INTEGER,
              // Previous and next has no total, so no range line.
              range:
                mode === 'pages' && answer.total !== null
                  ? tc('range', {
                      from: number(start + 1),
                      to: number(start + answer.entries.length),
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
              onPageSize: (size) => paginate({ pageSize: size, cursors: [] }),
            }
          : null
      }
    />
  );
}
