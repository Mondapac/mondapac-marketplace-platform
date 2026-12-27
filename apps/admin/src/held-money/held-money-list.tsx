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
  toast,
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
import { useAccountFollowUp } from '../payments/follow-up.ts';
import { HoldDialogs, type HoldAsk } from '../payouts/holds/holds-dialogs.tsx';
import type { ListPagingMode } from '../sales/cursor-paging.ts';
import { SelectionBar } from '../sales/selection-bar.tsx';
import { useSavedTabs } from '../sales/use-saved-tabs.tsx';
import { listText, numberFormat, partsText } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor, parseAmount } from '../wallet/money.ts';
import { DEFAULT_COLUMNS, cleanColumns, type OptionalColumn } from './held-money-columns.ts';
import { HeldMoneyColumnsPanel } from './held-money-columns-panel.tsx';
import { HeldMoneyBulk } from './held-money-export.tsx';
import { HeldMoneyFilterPanel } from './held-money-filter-panel.tsx';
import {
  DEFAULT_QUERY,
  FILTER_FIELDS,
  MAX_PAGED_ROWS,
  PAGE_SIZES,
  SEARCH_MAX,
  SEARCH_MIN,
  SELECTION_MAX,
  VIEWS,
  defaultDirection,
  filterCount,
  type HeldPage,
  type HeldRow,
  type FilterField,
  type Filters,
  type Query,
  type View,
  type ViewCounts,
} from './held-money-types.ts';
import { queryString, searchText, tooShort } from './held-money-query.ts';
import { LIST_KEY, payloadOf, queryOf, sortedOtherwise } from './held-money-saved.ts';
import { HeldMoneySortPanel } from './held-money-sort-panel.tsx';
import { HeldMoneyTable, type HeldAccess } from './held-money-table.tsx';

type Failure = 'denied' | 'refused' | 'unavailable';

function failureOf(status: number, code: string): Failure {
  if (status === 403) return 'denied';
  // The API refused the query itself: asking again can never work.
  if (code === 'validation.failed') return 'refused';
  return 'unavailable';
}

const noActions = () => [];

// The query rules of the kit hook, kept at module level so they stay the same between renders.
const forView = (view: string): Query => ({ ...DEFAULT_QUERY, view: view as View });
const withView = (current: Query, view: string): Query => ({ ...current, view: view as View });
const searchOf = (current: Query): string => current.q;
// One character asks for nothing: the query keeps the search it had, and the box says so.
const withSearch = (current: Query, text: string): Query =>
  tooShort(text) ? current : { ...current, q: text };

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
 * The admin Held money list (accounting PR 2.2): every payout hold and every seller the payout run
 * could not pay, with the amount, why, since when and what to do. Views with counts, one search
 * box (a seller id, an order reference or a part of the store name), the filter, sort and column
 * panels with their chips, and the total of every matching row. It follows the Market's List
 * paging setting. Rows can be selected for the one bulk action, Export: a hold is released
 * (level 3, with a reason and the step-up code) and a seller reminded one at a time, from the row
 * Actions menu. Saved filters (personal and shared) are tabs after the built-in ones.
 */
export function HeldMoneyList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  initialView = 'all',
  sellerId = null,
  canRemind,
  access,
}: {
  /** The Market's "List paging" setting, Previous and next when it could not be read. */
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the date presets (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
  /** The view a link opens (`?view=`). */
  readonly initialView?: View;
  /** One seller's held money, from a link; shown as a chip that can be removed. */
  readonly sellerId?: string | null;
  /** The session may ask for a reminder to a seller. */
  readonly canRemind: boolean;
  readonly access: HeldAccess;
}) {
  const t = useTranslations('held-money');
  const ts = useTranslations('sales-lists');
  const tl = useTranslations('load');
  const locale = useLocale();
  const router = useRouter();
  const list = useSuperListQuery<Query>({
    defaultQuery: { ...DEFAULT_QUERY, view: initialView, sellerId },
    forView,
    withView,
    searchOf,
    withSearch,
  });
  const { query, draft, setDraft, change, goToPage, paginate, openView, reset } = list;
  const savedTabs = useSavedTabs({
    listKey: LIST_KEY,
    idPrefix: 'held-money',
    csrfToken,
    list,
    payloadOf,
    queryOf,
    onOpen: forgetSellerInUrl,
  });

  const [answer, setAnswer] = useState<HeldPage | null>(null);
  // The view counts of the last answer that had them: they stay while a page loads or fails.
  const [counts, setCounts] = useState<ViewCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [holdAsk, setHoldAsk] = useState<{
    readonly sellerId: string;
    readonly ask: HoldAsk;
  } | null>(null);
  const followUp = useAccountFollowUp(csrfToken);
  // The currency of the list's own answers: the amount steps of the filter are whole units of it.
  const [currency, setCurrency] = useState<string | null>(null);
  const currencyNow = useRef(currency);
  currencyNow.current = currency;
  const [hinted, setHinted] = useState(false);
  const [columns, setColumns] = useState<readonly OptionalColumn[]>(DEFAULT_COLUMNS);
  const latest = useRef(0);
  const storageKey = prefsKey('admin', marketId, accountId, 'held-money-columns');
  // After a page change the focus moves to the top of the list, so a keyboard or screen reader
  // user starts on the new rows and not on the pager they used.
  const listTop = useRef<HTMLDivElement>(null);
  // When the rows on show were read: an export of "all matching" reads its date preset on this
  // clock, so the file covers the same window as the screen.
  const [readAt, setReadAt] = useState<Date | null>(null);
  const focusList = useRef(false);

  useEffect(() => {
    setColumns(cleanColumns(readIds(browserStorage(), storageKey)));
  }, [storageKey]);

  // The date presets are read at each load (and each Try again), on the clock of the list's zone.
  // `quiet`: read again after an action without dimming the rows or dropping them on a failure.
  const load = useCallback(
    async (asked: Query, quiet = false) => {
      const now = new Date();
      const request = queryString(asked, { paging, zone, now, currency: currencyNow.current });
      const ticket = ++latest.current;
      if (!quiet) {
        setLoading(true);
        setFailure(null);
      }
      const result = await callApi<HeldPage>(
        'GET',
        `commission-payouts/admin/held-money?${request}`,
      );
      if (ticket !== latest.current) return;
      setLoading(false);
      if (!result.ok) {
        const { status, code, details } = result.failure;
        if (status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        if (quiet) return;
        if (code === 'validation.failed') {
          // The panel never builds an invalid query: say what the API refused, once, for support.
          console.warn('held-money.list-refused', details?.fields ?? []);
        }
        setFailure(failureOf(status, code));
        return;
      }
      setFailure(null);
      setAnswer(result.body);
      setCurrency(result.body.totalAmount.currency);
      setCounts(result.body.counts);
      setReadAt(now);
    },
    [paging, zone],
  );

  // A query that is equal in content is not a new list: load again only when it changed.
  const queryNow = useRef(query);
  queryNow.current = query;
  const queryKey = JSON.stringify(query);
  // An amount filter opened before the currency is known (a saved tab before the first answer)
  // could not be sent: the list reads again once an answer has said the currency.
  const amountCurrency =
    query.filters.minAmount === undefined && query.filters.maxAmount === undefined
      ? null
      : currency;
  useEffect(() => {
    void load(queryNow.current);
  }, [load, queryKey, amountCurrency]);

  // A new view, search, filter or sort is another list: the selection does not follow it. Paging
  // keeps it, so rows can be ticked on several pages.
  const listKey = JSON.stringify([
    query.view,
    searchText(query.q),
    query.filters,
    query.sellerId,
    query.sort,
    query.direction,
  ]);
  const rows = answer?.items;
  const pageIds = useMemo(() => rows?.map((row) => row.key) ?? [], [rows]);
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
  const page = answer?.page ?? query.page;
  const start = (page - 1) * pageSize;

  // A page past the end (rows left the view meanwhile) goes back one page, once per answer.
  const steppedBack = useRef<HeldPage | null>(null);
  useEffect(() => {
    if (answer === null || loading || failure !== null || answer.items.length > 0) return;
    if (steppedBack.current === answer) return;
    steppedBack.current = answer;
    if (answer.page > 1) {
      const last =
        answer.total === null ? 1 : Math.max(1, Math.ceil(answer.total / answer.pageSize));
      goToPage(Math.min(last, answer.page - 1));
    }
  }, [answer, loading, failure, goToPage]);

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const q = tooShort(query.q) ? '' : searchText(query.q);
  // The hint about the typed text waits for the box to lose focus or Enter.
  const showHint = hinted && tooShort(draft);

  const saveColumns = (next: readonly OptionalColumn[]) => {
    setColumns(next);
    writeIds(browserStorage(), storageKey, next);
  };
  const clearAll = () => {
    reset({ q: '', filters: {}, sellerId: null });
    forgetSellerInUrl();
  };
  const withoutFilter = (field: FilterField): Filters =>
    Object.fromEntries(Object.entries(query.filters).filter(([name]) => name !== field));

  const filterValue = (field: FilterField): string | null => {
    const { reason, scope, since } = query.filters;
    switch (field) {
      case 'reason':
        return reason === undefined ? null : t(`why.${reason}`);
      case 'scope':
        return scope === undefined ? null : t(`scope.${scope}`);
      case 'since':
        return since === undefined ? null : ts(`date-preset.${since}`);
      case 'minAmount':
      case 'maxAmount': {
        const step = query.filters[field];
        if (step === undefined || currency === null) return null;
        const parsed = parseAmount(step, currency);
        return parsed.ok ? formatMinor(parsed.minor, currency, locale) : null;
      }
    }
  };
  const chips = [
    ...(q === ''
      ? []
      : [
          {
            key: 'search',
            label: t('chip-search', { text: q }),
            onRemove: () => reset({ q: '' }),
          },
        ]),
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
              forgetSellerInUrl();
            },
          },
        ]),
  ].map((chip) => ({ ...chip, removeLabel: ts('chip-remove', { filter: chip.label }) }));
  const filtered = chips.length > 0;
  const sortField = t(`sort.field.${query.sort}`);
  const sortOrder = t(
    `sort.${query.sort}.${query.direction === defaultDirection(query.sort) ? 'first' : 'second'}`,
  );
  // Save filter is offered on a built-in tab when a filter is on and the list took the query.
  const saveLink = filterCount(query.filters) > 0 && failure !== 'refused' ? savedTabs.save : null;
  // What a saved filter holds, in words (the save dialog shows it).
  const summary = partsText(
    [
      t(`view.${query.view}`),
      ...chips
        .filter((chip) => chip.key !== 'search' && chip.key !== 'sellerId')
        .map((chip) => chip.label),
      ...(sortedOtherwise(query)
        ? [ts('saved.summary-sort', { field: listText([sortField, sortOrder], locale) })]
        : []),
    ],
    locale,
  );
  const total = failure === null && mode === 'pages' ? (answer?.total ?? null) : null;

  // Release only when the row names it, Remind only when the seller has something to finish and was
  // not reminded today; the API decides both again.
  const storeOf = (row: HeldRow) =>
    row.storeName?.trim() || t('unnamed', { id: shortId(row.sellerId) });
  const rowActions = (row: HeldRow): readonly MenuItem[] => {
    const { holdId } = row;
    return [
      ...(holdId !== null && row.actions.includes('release')
        ? [
            {
              id: 'release',
              label: t('actions.release'),
              onSelect: () =>
                setHoldAsk({
                  sellerId: row.sellerId,
                  ask: {
                    kind: 'release',
                    hold: { holdId, reason: row.reason, sellerOrderId: row.sellerOrderId },
                    about: {
                      store: storeOf(row),
                      amount:
                        BigInt(row.amount.amountMinor) === 0n
                          ? 'none'
                          : formatMinor(row.amount.amountMinor, row.amount.currency, locale),
                      order:
                        row.sellerOrderId === null
                          ? null
                          : (row.order?.reference ?? shortId(row.sellerOrderId)),
                      alsoStopped: row.alsoStopped,
                    },
                  },
                }),
            },
          ]
        : []),
      ...(canRemind && row.account?.state === 'remindable'
        ? [
            {
              id: 'remind',
              label: t('actions.remind'),
              onSelect: () =>
                void followUp
                  .remind(row.sellerId, storeOf(row))
                  .then(() => load(queryNow.current, true)),
            },
          ]
        : []),
      ...(access.sellers
        ? [
            {
              id: 'open-seller',
              label: t('next.open-seller'),
              onSelect: () => router.push(`/sellers/${encodeURIComponent(row.sellerId)}`),
            },
          ]
        : []),
    ];
  };

  const empty = (
    <EmptyState
      size="compact"
      icon={filtered ? 'search' : 'wallet'}
      title={filtered ? t('empty.no-match') : t(`empty.${query.view}`)}
      body={
        filtered ? t('empty.no-match-help') : query.view === 'all' ? t('empty.all-help') : undefined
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
  const shown = answer?.items ?? [];
  const wholePageTicked =
    shown.length > 0 &&
    !selection.allMatching &&
    shown.every((row) => selection.selected.has(row.key));
  const moreThanPage =
    mode === 'pages'
      ? (answer?.total ?? 0) > shown.length
      : answer?.hasNext === true || (answer?.page ?? 1) > 1;

  const table = (
    <div className="flex flex-col gap-4">
      {answer !== null && failure === null && shown.length > 0 ? (
        <p>
          {t.rich('total', {
            amount: formatMinor(
              answer.totalAmount.amountMinor,
              answer.totalAmount.currency,
              locale,
            ),
            strong: (chunks) => (
              <strong className="text-xl font-semibold tabular-nums">{chunks}</strong>
            ),
          })}
        </p>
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
        <HeldMoneyTable
          rows={shown}
          columns={columns}
          zone={zone}
          empty={empty}
          skeletonRows={skeleton ? listSkeletonRowCount(query.pageSize) : undefined}
          // Rows kept after a failed refresh belong to another list than the query: no actions.
          actions={failure === null ? rowActions : noActions}
          selection={selection}
          access={access}
          canRemind={canRemind}
        />
      </div>
    </div>
  );

  return (
    <SuperList
      heading={{
        actions: (
          <HeldMoneyBulk
            selection={{ ids: [...selection.selected], allMatching: selection.allMatching, total }}
            query={query}
            paging={paging}
            zone={zone}
            columns={columns}
            now={readAt ?? undefined}
            currency={currency}
          />
        ),
      }}
      notice={
        failure === null && (answer?.capped === true || answer?.searchCapped === true) ? (
          <Banner tone="info">{t(answer.capped ? 'capped' : 'search-capped')}</Banner>
        ) : undefined
      }
      views={{
        label: t('views'),
        activeId: list.savedId ?? query.view,
        onSelect: (id) => {
          if (!savedTabs.select(id)) openView(id);
        },
        items: [
          ...VIEWS.map((view) => ({
            id: view,
            label: `${t(`view.${view}`)}${counts === null ? '' : ` (${number(counts[view])})`}`,
          })),
          ...savedTabs.items,
        ],
        manage: savedTabs.manage,
      }}
      search={{
        label: t('search.label'),
        placeholder: t('search.placeholder'),
        value: draft,
        maxLength: SEARCH_MAX,
        help: t('search.help'),
        onChange: (value) => {
          setHinted(false);
          setDraft(value);
        },
        onBlur: () => setHinted(true),
        onSubmit: (value) => {
          setHinted(true);
          if (tooShort(value)) return;
          change({ q: value.trim() });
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
          <HeldMoneyFilterPanel
            filters={query.filters}
            currency={currency}
            onApply={(filters) => change({ filters })}
            close={close}
          />
        ),
      }}
      sort={{
        label: ts('sort.button'),
        panel: () => (
          <HeldMoneySortPanel
            sort={query.sort}
            direction={query.direction}
            onChange={(sort, direction) => change({ sort, direction })}
          />
        ),
      }}
      columns={{
        label: ts('columns.button'),
        panel: (close) => (
          <HeldMoneyColumnsPanel columns={columns} onSave={saveColumns} close={close} />
        ),
      }}
      sortedLine={t('sorted', { field: sortField, order: sortOrder })}
      chips={
        filtered
          ? {
              chips,
              clearAll: { label: ts('clear-all'), onClick: clearAll },
              ...(saveLink === null ? {} : { save: saveLink }),
              status: total === null || failure !== null ? '' : t('match', { count: total }),
            }
          : null
      }
      failure={
        failure === null
          ? null
          : failure === 'refused'
            ? // Asking again cannot work: no Try again, the words say what to change.
              { message: t('error.refused') }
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
        <>
          <HoldDialogs
            ask={holdAsk?.ask ?? null}
            sellerId={holdAsk?.sellerId ?? ''}
            csrfToken={csrfToken}
            onClose={() => setHoldAsk(null)}
            onDone={() => {
              setHoldAsk(null);
              toast.success(t('released'));
              // The row goes away with the button that opened the dialog.
              focusList.current = true;
              void load(query, true);
            }}
            onRefused={() => void load(query, true)}
          />
          {savedTabs.dialogs(
            summary,
            chips.map((chip) => chip.key),
          )}
        </>
      }
      table={table}
      pagination={
        answer !== null && answer.items.length > 0 && failure === null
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
                  : answer.hasNext
                    ? page * pageSize + 1
                    : start + answer.items.length,
              maxRows: mode === 'pages' ? MAX_PAGED_ROWS : Number.MAX_SAFE_INTEGER,
              range:
                mode === 'pages' && answer.total !== null
                  ? t('range', {
                      from: number(start + 1),
                      to: number(start + answer.items.length),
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
                goToPage(target);
              },
              onPageSize: (size) => paginate({ pageSize: size }),
            }
          : null
      }
    />
  );
}
