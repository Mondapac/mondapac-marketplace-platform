'use client';

import {
  Badge,
  Button,
  EmptyState,
  ListColumnsPanel,
  ListSortPanel,
  SuperList,
  SuperTable,
  browserStorage,
  prefsKey,
  readIds,
  toast,
  useRowSelection,
  listSkeletonRowCount,
  useListLoading,
  useBaseTabCounts,
  useSuperListQuery,
  writeIds,
  type MenuItem,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { digitsText, numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { CustomerStatusDialog, type StatusTarget } from './customer-status.tsx';
import { CustomersBulk } from './customers-bulk.tsx';
import { CustomersFilterPanel } from './customers-filter-panel.tsx';
import { CustomersSavedDialogs } from './customers-saved.tsx';
import { dayOf } from './format.ts';
import { GroupChips } from './group-chips.tsx';
import type { CustomerGroup, CustomerGroupsAnswer, GroupRef } from './groups-types.ts';
import {
  DEFAULT_COLUMNS,
  DEFAULT_QUERY,
  FILTER_KEYS,
  LIST_KEY,
  OPTIONAL_COLUMNS,
  PAGE_SIZES,
  SEARCH_MAX,
  SEARCH_MIN,
  SELECT_MAX,
  SHARE_PERMISSION,
  SORTS,
  STATUS_PERMISSION,
  VIEWS,
  cleanColumns,
  columnsFor,
  defaultDirection,
  filterCount,
  orderNumberOf,
  payloadOf,
  queryOfPayload,
  searchOf,
  selectorOf,
  titleOf,
  type CustomerRow,
  type CustomersPage,
  type FilterKey,
  type Filters,
  type OptionalColumn,
  type Query,
  type SavedFiltersAnswer,
  type Sort,
  type View,
} from './list-types.ts';
import { ORDERS_VIEW } from './page-types.ts';
import { SELLERS_VIEW_PERMISSION, shortId, useSellerNames } from './seller-names.tsx';

type Failure = 'denied' | 'filter-denied' | 'too-broad' | 'invalid' | 'unavailable';

/** Copies text and says so in a toast (announced); the focus stays where it was. */
export async function copyText(text: string, done: string, failed: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done, { id: 'customers-copy' });
  } catch {
    toast.error(failed, { id: 'customers-copy' });
  }
}

/**
 * The admin Customers list (customers management phase 1, F1), a super list: the seven tabs with
 * their counts and the saved filters, search by the start of the email or a part of the name,
 * the filter, sort and column panels, the chips, row selection with "select all matching", the
 * Bulk action menu (Export), the row Actions menu, and the footer of the Market's List paging
 * setting. The column choice is the admin's own, in this browser. Every answer is personal data:
 * nothing is kept beyond the page.
 */
export function CustomersList({
  accountId,
  marketId,
  zone,
  paging,
  permissionKeys,
  csrfToken,
  group = null,
  onMembersChanged,
}: {
  readonly accountId: string;
  readonly marketId: string;
  /**
   * A group page's members (phase 2a): the list is scoped to this group, whose filter is fixed
   * (no chip, not in the filter panel). Saved filters belong to the whole list and are left out.
   */
  readonly group?: CustomerGroup | null;
  /** After customers were added to or removed from a group (the group page's count). */
  readonly onMembersChanged?: () => void;
  /** The IANA zone the dates read in (ADR-0005). */
  readonly zone: string;
  readonly paging: 'pages' | 'prev-next';
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
}) {
  const t = useTranslations('customers.list');
  const tc = useTranslations('customers');
  const tl = useTranslations('load');
  const locale = useLocale();
  const [answer, setAnswer] = useState<CustomersPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState<SavedFiltersAnswer | null>(null);
  const [dialog, setDialog] = useState<'save' | 'manage' | null>(null);
  const [columns, setColumns] = useState<readonly OptionalColumn[]>(DEFAULT_COLUMNS);
  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null);
  // The Market's currency, as the rows carry it: the spent filter is typed in it.
  const [currency, setCurrency] = useState<string | null>(null);
  // The Market's groups, for the Group filter and its chip (phase 2a); null until read.
  const [groups, setGroups] = useState<readonly GroupRef[] | null>(null);
  const fixedGroup = group?.groupId ?? null;
  const latest = useRef(0);
  const sellers = useSellerNames();
  const canReadSellers = permissionKeys.includes(SELLERS_VIEW_PERMISSION);
  const storageKey = prefsKey('admin', marketId, accountId, 'customers-columns');

  const list = useSuperListQuery<Query>({
    defaultQuery: DEFAULT_QUERY,
    forView: (view) => ({ ...DEFAULT_QUERY, view: view as View }),
    withView: (current, view) => ({ ...current, view: view as View }),
    searchOf: (current) => current.q,
    withSearch: (current, q) => ({ ...current, q }),
  });
  const { query } = list;
  const shortSearch = list.draft.trim().length > 0 && list.draft.trim().length < SEARCH_MIN;

  useEffect(() => {
    setColumns(cleanColumns(readIds(browserStorage(), storageKey)));
  }, [storageKey]);

  const loadSaved = useCallback(async (): Promise<SavedFiltersAnswer | null> => {
    if (fixedGroup !== null) return null;
    const result = await callApi<SavedFiltersAnswer>(
      'GET',
      `customers/admin/saved-filters?listKey=${LIST_KEY}`,
    );
    if (!result.ok) return null;
    setSaved(result.body);
    return result.body;
  }, [fixedGroup]);

  const [groupsFailed, setGroupsFailed] = useState(false);
  const loadGroups = useCallback(async () => {
    setGroupsFailed(false);
    const result = await callApi<CustomerGroupsAnswer>('GET', 'customers/admin/groups');
    if (result.ok) setGroups(result.body.items);
    else setGroupsFailed(true);
  }, []);

  useEffect(() => {
    if (fixedGroup === null) void loadGroups();
  }, [fixedGroup, loadGroups]);

  // The query as sent: a group page always carries its group.
  const scoped = useCallback(
    (next: Query): Query =>
      fixedGroup === null ? next : { ...next, filters: { ...next.filters, group: fixedGroup } },
    [fixedGroup],
  );

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  // The store a saved filter names is read once, for its chip.
  const followsId = query.filters.follows;
  const { resolve } = sellers;
  useEffect(() => {
    if (followsId !== undefined && canReadSellers) void resolve([followsId], csrfToken);
  }, [followsId, resolve, csrfToken, canReadSellers]);

  const load = useCallback(
    async (next: Query) => {
      const ticket = ++latest.current;
      setLoading(true);
      setFailure(null);
      const result = await callApi<CustomersPage>(
        'POST',
        'customers/admin/list',
        {
          ...selectorOf(scoped(next)),
          ...(orderNumberOf(next.orderNumber) === undefined
            ? {}
            : { orderNumber: orderNumberOf(next.orderNumber) }),
          sort: next.sort,
          direction: next.direction,
          page: next.page,
          pageSize: next.pageSize,
        },
        csrfToken,
      );
      if (ticket !== latest.current) return;
      setLoading(false);
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        setFailure(
          result.failure.status === 403
            ? // A filter another admin shared may need a key this one does not hold.
              next.filters.club !== undefined ||
              next.filters.credit !== undefined ||
              next.filters.points !== undefined
              ? 'filter-denied'
              : 'denied'
            : result.failure.details?.fields?.some(({ code }) => code === 'too-broad') === true
              ? 'too-broad'
              : result.failure.code === 'validation.failed'
                ? 'invalid'
                : 'unavailable',
        );
        return;
      }
      setAnswer(result.body);
      const known = result.body.items.find((row) => row.currency !== null)?.currency ?? null;
      if (known !== null) setCurrency(known);
    },
    [csrfToken, scoped],
  );

  useEffect(() => {
    void load(query);
  }, [load, query]);

  // A saved filter is a tab of its own: it does not narrow the counts of the built-in tabs.
  const counts = useBaseTabCounts<CustomersPage['counts']>({
    savedId: list.savedId,
    live: answer?.counts ?? null,
    load: async () => {
      const base = scoped(DEFAULT_QUERY);
      const result = await callApi<CustomersPage>(
        'POST',
        'customers/admin/list',
        {
          ...selectorOf(base),
          sort: base.sort,
          direction: base.direction,
          page: 1,
          pageSize: 1,
        },
        csrfToken,
      );
      return result.ok ? result.body.counts : null;
    },
  });

  // A new tab, search, filter or sort is another list: the selection does not follow it.
  const selectionKey = JSON.stringify([
    query.view,
    query.q,
    query.orderNumber,
    query.filters,
    query.sort,
    query.direction,
  ]);
  const pageIds = useMemo(() => answer?.items.map((row) => row.accountId) ?? [], [answer]);
  const selection = useRowSelection(pageIds, SELECT_MAX, selectionKey);
  // Panel loading L2: skeleton rows on the first load, dimmed rows on a later one.
  const status = useListLoading(loading, answer !== null);
  // A first load that runs past 30 s gives up: its answer is dropped and Retry starts anew.
  useEffect(() => {
    if (!status.stalled) return;
    latest.current += 1;
    setLoading(false);
    setFailure('unavailable');
  }, [status.stalled]);
  const firstLoadError = answer === null && failure === 'unavailable';
  const skeleton = status.skeleton && failure === null;

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const money = (row: CustomerRow) =>
    row.orderCount === 0 || row.currency === null
      ? '—'
      : formatMinor(row.spentMinor, row.currency, locale);
  // The club, the wallet and the points are other modules' data: what they did not answer is named, never zero.
  const club = answer?.club;
  const credit = answer?.credit;
  const points = answer?.points;
  const programs = club?.programs ?? [];
  const levels = programs.flatMap((program) =>
    program.plans.map((plan) => ({
      id: plan.id,
      name:
        programs.length > 1
          ? t('level-in-program', { program: program.name, level: plan.name })
          : plan.name,
    })),
  );
  const allowed = columnsFor(columns, permissionKeys);
  const total = answer?.paging?.total ?? 0;
  // A search shorter than the minimum is not applied, so it neither filters nor can be saved.
  const orderNumber = orderNumberOf(query.orderNumber);
  const filtered =
    searchOf(query.q) !== undefined || filterCount(query.filters) > 0 || orderNumber !== undefined;

  const chipValue = (key: FilterKey, value: string): string => {
    if (key === 'status') return tc(`status.${value}`);
    if (key === 'verified') return t(`filter.verified.${value}`);
    if (key === 'spentMin' || key === 'spentMax') {
      return currency === null
        ? t('filter.minor-units', { value: Number(value) })
        : formatMinor(value, currency, locale);
    }
    if (key === 'ordersMin' || key === 'ordersMax') return number(Number(value));
    if (key === 'club') {
      // Until the levels are read (first load, no access), nothing says that this one is gone.
      return (
        levels.find((level) => level.id === value)?.name ??
        t(club?.state === 'shown' ? 'filter.club-unknown' : 'filter.club-unnamed')
      );
    }
    if (key === 'credit' || key === 'points') return t(`filter.${key}.${value}`);
    if (key === 'follows') {
      return sellers.names.get(value) ?? t('filter.follows-unknown', { id: shortId(value) });
    }
    if (key === 'group') {
      return groups?.find((known) => known.groupId === value)?.name ?? t('filter.group-unknown');
    }
    return value;
  };
  const canFindOrder = permissionKeys.includes(ORDERS_VIEW);
  const withoutFilter = (key: FilterKey): Filters =>
    Object.fromEntries(Object.entries(query.filters).filter(([name]) => name !== key));
  const filterChips = FILTER_KEYS.flatMap((key) => {
    const value = query.filters[key];
    if (value === undefined || (key === 'group' && fixedGroup !== null)) return [];
    const label = t('chip', { field: t(`filter.chip.${key}`), value: chipValue(key, value) });
    return [{ key: key, label, patch: { filters: withoutFilter(key) } }];
  });
  const chips = [
    ...filterChips,
    ...(orderNumber === undefined
      ? []
      : [
          {
            key: 'orderNumber',
            label: t('chip', { field: t('filter.chip.orderNumber'), value: orderNumber }),
            patch: { orderNumber: '' } as Partial<Query>,
          },
        ]),
  ];
  const clearAll = () => list.reset({ q: '', orderNumber: '', filters: {} });

  const summary = [
    t(`tab.${query.view}`),
    ...(searchOf(query.q) === undefined
      ? []
      : [t('saved.summary-search', { q: searchOf(query.q) ?? '' })]),
    ...chips.map((chip) => chip.label),
  ].join(' · ');

  const canShare = saved?.canShare ?? permissionKeys.includes(SHARE_PERMISSION);
  const limits = saved?.limits ?? { perOwner: 50, shared: 20 };
  const canChangeStatus = permissionKeys.includes(STATUS_PERMISSION);

  const clubCell = (row: CustomerRow) => {
    if (row.clubs == null) {
      return (
        <span className="text-fg-muted">{t(club?.state === 'none' ? 'no-club' : 'not-read')}</span>
      );
    }
    const on = programs.some((program) => program.status === 'on');
    if (row.clubs.length === 0) {
      return <span className="text-fg-muted">{t(on ? 'not-in-club' : 'club-off')}</span>;
    }
    return (
      <ul className="flex flex-col gap-1">
        {row.clubs.map((member) => {
          const program = programs.find(({ id }) => id === member.programId);
          const level = member.plan?.name ?? t('no-level');
          return (
            <li key={member.programId} className="flex flex-wrap items-center gap-1">
              <span className={member.plan === null ? 'text-fg-muted' : undefined}>
                {programs.length > 1 && program !== undefined
                  ? t('level-in-program', { program: program.name, level })
                  : level}
              </span>
              {member.paused ? <Badge tone="attention">{t('club-paused')}</Badge> : null}
              {program !== undefined && program.status !== 'on' ? (
                <Badge tone="neutral">{t('club-off')}</Badge>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  };

  const optionalColumn = (id: OptionalColumn): SuperColumn<CustomerRow> => {
    switch (id) {
      case 'status':
        return {
          id,
          header: t('col.status'),
          corner: true,
          cell: (row) => (
            <Badge tone={row.status === 'active' ? 'success' : 'critical'}>
              {tc(`status.${row.status}`)}
            </Badge>
          ),
        };
      case 'joined':
        return { id, header: t('col.joined'), cell: (row) => dayOf(row.signedUpAt, locale, zone) };
      case 'orders':
        return {
          id,
          header: t('col.orders'),
          numeric: true,
          cell: (row) => number(row.orderCount),
        };
      case 'spent':
        return { id, header: t('col.spent'), numeric: true, cell: money };
      case 'last-order':
        return {
          id,
          header: t('col.last-order'),
          cell: (row) =>
            row.lastOrderAt === null ? (
              <span className="text-fg-muted">{t('never')}</span>
            ) : (
              dayOf(row.lastOrderAt, locale, zone)
            ),
        };
      case 'verified':
        return {
          id,
          header: t('col.verified'),
          cell: (row) => tc(row.emailVerified ? 'yes' : 'no'),
        };
      case 'refunds':
        return {
          id,
          header: t('col.refunds'),
          numeric: true,
          cell: (row) => number(row.refundCount),
        };
      case 'groups':
        return {
          id,
          header: t('col.groups'),
          cell: (row) =>
            (row.groups ?? []).length === 0 ? (
              <span className="text-fg-muted">—</span>
            ) : (
              <GroupChips groups={row.groups ?? []} shown={2} />
            ),
        };
      case 'club':
        return { id, header: t('col.club'), cell: clubCell };
      case 'credit':
        return {
          id,
          header: t('col.credit'),
          numeric: true,
          cell: (row) =>
            row.creditMinor != null && credit?.currency != null ? (
              formatMinor(row.creditMinor, credit.currency, locale)
            ) : (
              <span className="text-fg-muted">
                {t(credit?.state === 'off' ? 'wallet-off' : 'not-read')}
              </span>
            ),
        };
      case 'points':
        return {
          id,
          header: t('col.points'),
          numeric: true,
          cell: (row) =>
            row.points == null ? (
              <span className="text-fg-muted">
                {t(points?.state === 'off' ? 'points-off' : 'not-read')}
              </span>
            ) : (
              <span className="flex flex-col">
                <span>{digitsText(row.points.available, locale)}</span>
                {row.points.pending === '0' ? null : (
                  <span className="text-sm text-fg-muted">
                    {t('points-waiting', { points: digitsText(row.points.pending, locale) })}
                  </span>
                )}
              </span>
            ),
        };
    }
  };

  const tableColumns: SuperColumn<CustomerRow>[] = [
    {
      id: 'customer',
      header: t('col.customer'),
      primary: true,
      headClassName: 'min-w-56',
      cell: (row) => {
        const named = titleOf(row) !== row.email;
        return (
          <div className="flex min-w-0 flex-col">
            <a
              href={`/customers/${encodeURIComponent(row.accountId)}`}
              className="font-medium text-fg wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-focus"
            >
              {titleOf(row)}
            </a>
            {named ? (
              <span className="text-fg-muted wrap-anywhere">
                <bdi>{row.email}</bdi>
              </span>
            ) : null}
          </div>
        );
      },
    },
    ...allowed.map(optionalColumn),
  ];

  const rowItems = (row: CustomerRow): MenuItem[] => [
    {
      id: 'open',
      label: t('row.open'),
      onSelect: () => window.location.assign(`/customers/${encodeURIComponent(row.accountId)}`),
    },
    {
      id: 'copy-email',
      label: t('row.copy-email'),
      icon: 'clipboard',
      onSelect: () => void copyText(row.email, t('copied'), t('copy-failed')),
    },
    {
      id: 'copy-id',
      label: t('row.copy-id'),
      icon: 'clipboard',
      onSelect: () => void copyText(row.accountId, t('copied'), t('copy-failed')),
    },
    ...(canChangeStatus
      ? [
          {
            id: 'status',
            label: row.status === 'active' ? t('row.disable') : t('row.enable'),
            ...(row.status === 'active' ? { tone: 'critical' as const } : {}),
            icon: row.status === 'active' ? ('ban' as const) : ('check' as const),
            onSelect: () =>
              setStatusTarget({ accountId: row.accountId, email: row.email, status: row.status }),
          },
        ]
      : []),
  ];

  const empty = (
    <EmptyState
      size="compact"
      icon={filtered ? 'search' : 'users'}
      title={
        filtered
          ? t('empty.no-match')
          : counts !== null && counts.all > 0
            ? t(`empty.view.${query.view}`)
            : t(group === null ? 'empty.none' : 'empty.group')
      }
      body={
        filtered
          ? t('empty.no-match-help')
          : counts !== null && counts.all > 0
            ? undefined
            : t(group === null ? 'empty.none-help' : `empty.group-help.${group.kind}`)
      }
      action={
        filtered ? (
          <Button variant="secondary" onClick={clearAll}>
            {t('clear-filters')}
          </Button>
        ) : undefined
      }
    />
  );

  const savedItems = saved?.items ?? [];
  const pageSize = answer?.paging?.pageSize ?? query.pageSize;
  const start =
    answer?.paging === null || answer === null ? 0 : (answer.paging.page - 1) * pageSize;
  const sortOrder = (sort: Sort): readonly [string, string] =>
    sort === 'name' || sort === 'email'
      ? [t('sort.name.first'), t('sort.name.second')]
      : sort === 'joined' || sort === 'last-order'
        ? [t('sort.date.first'), t('sort.date.second')]
        : [t('sort.figure.first'), t('sort.figure.second')];

  return (
    <SuperList
      heading={{
        actions: (
          <CustomersBulk
            selection={{
              ids: [...selection.selected],
              allMatching: selection.allMatching,
              total: failure === null ? total : 0,
            }}
            query={scoped(query)}
            // A column its owner has nothing for (wallet or points off, no club) is left out of the file.
            columns={allowed.filter(
              (column) =>
                !(column === 'club' && club?.state === 'none') &&
                !(column === 'credit' && credit?.state === 'off') &&
                !(column === 'points' && points?.state === 'off'),
            )}
            permissionKeys={permissionKeys}
            csrfToken={csrfToken}
            groups={groups}
            groupsFailed={groupsFailed}
            onRetryGroups={() => void loadGroups()}
            group={group}
            onSelectAll={selection.selectAllMatching}
            orderNumberActive={orderNumber !== undefined}
            onClear={selection.clear}
            onMembersChanged={() => {
              selection.clear();
              void load(query);
              if (fixedGroup === null) void loadGroups();
              onMembersChanged?.();
            }}
          />
        ),
      }}
      views={{
        label: t('tabs'),
        activeId: list.savedId ?? query.view,
        onSelect: (id) => {
          const filter = savedItems.find((item) => item.id === id);
          if (filter !== undefined)
            list.openSaved(id, queryOfPayload(filter.payload, query.pageSize));
          else list.openView(id);
        },
        items: [
          ...VIEWS.map((view) => ({
            id: view,
            label: `${t(`tab.${view}`)}${counts === null ? '' : ` (${number(counts[view])})`}`,
          })),
          ...savedItems.map((item) => {
            const count = item.id === list.savedId ? total : (item.count ?? null);
            return {
              id: item.id,
              label: `${item.name}${count === null ? '' : ` (${number(count)})`}`,
            };
          }),
        ],
        manage:
          saved === null
            ? null
            : { label: t('saved.manage-link'), onClick: () => setDialog('manage') },
      }}
      search={{
        label: t('search.label'),
        placeholder: t('search.placeholder'),
        value: list.draft,
        maxLength: SEARCH_MAX,
        help: t('search.help'),
        onChange: list.setDraft,
        onSubmit: (value) => list.change({ q: value }),
      }}
      filter={{
        label: t('filter.button'),
        count: filterCount(query.filters) + (orderNumber === undefined ? 0 : 1),
        panel: (close) => (
          <CustomersFilterPanel
            filters={query.filters}
            currency={currency}
            groups={fixedGroup === null ? groups : null}
            levels={club?.state === 'shown' ? levels : null}
            credit={credit?.state === 'shown'}
            points={points?.state === 'shown'}
            seller={
              canReadSellers
                ? {
                    csrfToken,
                    name:
                      query.filters.follows === undefined
                        ? null
                        : (sellers.names.get(query.filters.follows) ?? null),
                    onChosen: sellers.remember,
                  }
                : undefined
            }
            {...(canFindOrder
              ? {
                  orderNumber: query.orderNumber,
                  onApplyOrderNumber: (value: string) => list.change({ orderNumber: value }),
                }
              : {})}
            onApply={(filters) => list.change({ filters })}
            close={close}
          />
        ),
      }}
      sort={{
        label: t('sort.button'),
        panel: () => (
          <ListSortPanel
            name="customers-sort"
            sort={query.sort}
            direction={query.direction}
            fields={SORTS.map((sort) => ({ id: sort, label: t(`sort.field.${sort}`) }))}
            defaultDirection={(sort) => defaultDirection(sort as Sort)}
            orderLabels={(sort) => sortOrder(sort as Sort)}
            labels={{ by: t('sort.by'), order: t('sort.order') }}
            onChange={(sort, direction) => list.change({ sort: sort as Sort, direction })}
          />
        ),
      }}
      columns={{
        label: t('columns.button'),
        panel: (close) => (
          <ListColumnsPanel
            columns={allowed}
            optional={columnsFor(OPTIONAL_COLUMNS, permissionKeys)}
            defaults={columnsFor(DEFAULT_COLUMNS, permissionKeys)}
            fixed={[{ id: 'customer', label: t('col.customer') }]}
            optionalLabel={(column) => t(`col.${column}`)}
            labels={{
              title: t('columns.title'),
              help: t('columns.help'),
              always: t('columns.always'),
              up: (column) => t('columns.up', { column }),
              down: (column) => t('columns.down', { column }),
              reset: t('columns.reset'),
              save: t('columns.save'),
            }}
            onSave={(next) => {
              const clean = cleanColumns(next);
              setColumns(clean);
              writeIds(browserStorage(), storageKey, clean);
            }}
            close={close}
          />
        ),
      }}
      sortedLine={t('sorted', {
        field: t(`sort.field.${query.sort}`),
        order: sortOrder(query.sort)[query.direction === defaultDirection(query.sort) ? 0 : 1],
      })}
      chips={
        filtered || shortSearch
          ? {
              chips: chips.map((chip) => ({
                key: chip.key,
                label: chip.label,
                removeLabel: t('chip-remove', { filter: chip.label }),
                onRemove: () => list.change(chip.patch),
              })),
              clearAll: filtered ? { label: t('clear-all'), onClick: clearAll } : undefined,
              save:
                saved === null || list.savedId !== null || !filtered || orderNumber !== undefined
                  ? undefined
                  : { label: t('saved.save-link'), onClick: () => setDialog('save') },
              status: shortSearch
                ? t('search.too-short', { min: SEARCH_MIN })
                : answer === null || failure !== null
                  ? ''
                  : t('match', { count: total }),
            }
          : null
      }
      failure={
        failure === null
          ? null
          : {
              message: t(`error.${failure}`),
              ...(failure === 'unavailable'
                ? { retry: { label: tl('retry'), onClick: () => void load(query) } }
                : {}),
            }
      }
      firstLoadError={firstLoadError}
      loading={loading}
      status={status}
      loadingLabel={t('loading')}
      slowLabel={tl('slow')}
      ready={answer !== null}
      table={
        <SuperTable
          caption={t('caption')}
          rows={answer?.items ?? []}
          rowId={(row) => row.accountId}
          rowName={titleOf}
          columns={tableColumns}
          rowLink={{
            href: (row) => `/customers/${encodeURIComponent(row.accountId)}`,
            primaryHasLink: true,
          }}
          selection={{
            state: selection,
            labels: {
              page: t('select.page'),
              pageShort: t('select.page-short'),
              row: (name) => t('select.row', { name }),
            },
          }}
          actions={{
            header: t('col.actions'),
            label: (name) => t('row.menu', { name }),
            items: rowItems,
          }}
          empty={empty}
          skeletonRows={skeleton ? listSkeletonRowCount(query.pageSize) : undefined}
          minWidthClass="lg:min-w-200"
        />
      }
      pagination={
        answer === null || answer.paging === null || total === 0
          ? null
          : {
              mode: paging,
              page: answer.paging.page,
              pageSize,
              pageSizes: PAGE_SIZES,
              total,
              maxRows: answer.paging.maxRows,
              range: t('range', {
                from: number(start + 1),
                to: number(start + answer.items.length),
                total: number(total),
              }),
              labels: {
                rowsPerPage: t('paging.rows-per-page'),
                previous: t('paging.previous'),
                next: t('paging.next'),
                pages: t('paging.pages'),
                page: (page) => t('paging.page', { page }),
                narrowTitle: t('paging.narrow-title'),
                narrowBody: t('paging.narrow-body'),
              },
              disabled: loading,
              onPage: list.goToPage,
              onPageSize: (size) => list.change({ pageSize: size }),
            }
      }
      dialogs={
        <>
          <CustomersSavedDialogs
            dialog={dialog}
            onClose={() => setDialog(null)}
            listKey={LIST_KEY}
            payload={payloadOf(query)}
            summary={summary}
            filters={savedItems}
            canShare={canShare}
            limits={limits}
            csrfToken={csrfToken}
            onSaved={(filter) => {
              void loadSaved().then(() => list.openSaved(filter.id, query));
            }}
            onChanged={() => {
              const showing = list.savedId;
              void loadSaved().then((next) => {
                // A saved tab that was deleted is no longer the one on show.
                if (
                  showing !== null &&
                  next !== null &&
                  !next.items.some((item) => item.id === showing)
                ) {
                  list.forgetSaved();
                }
              });
            }}
          />
          <CustomerStatusDialog
            target={statusTarget}
            csrfToken={csrfToken}
            onClose={() => setStatusTarget(null)}
            onChanged={() => void load(query)}
          />
        </>
      }
    />
  );
}
