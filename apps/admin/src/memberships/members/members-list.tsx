'use client';

import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ListColumnsPanel,
  ListSortPanel,
  SelectionBar,
  SuperList,
  SuperTable,
  browserStorage,
  listSkeletonRowCount,
  prefsKey,
  readIds,
  toast,
  useBaseTabCounts,
  useListLoading,
  useRowSelection,
  useSuperListQuery,
  writeIds,
  type MenuItem,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { SalesSavedViews } from '../../sales/sales-saved-views.tsx';
import { useSavedFilters } from '../../sales/sales-saved.ts';
import { dayInZone } from '../../shared/format.ts';
import { listText, partsText } from '../../shared/intl.ts';
import { formatMinor } from '../../wallet/money.ts';
import { MembersFilterPanel } from './filter-panel.tsx';
import { GrantDialog, type GrantTarget } from './grant-dialog.tsx';
import { MembersBulk } from './members-bulk.tsx';
import { MovesDialog, UndoMoveDialog } from './moves-dialog.tsx';
import { PauseDialog } from './pause-dialog.tsx';
import { PlanTiles } from './plan-tiles.tsx';
import {
  DEFAULT_COLUMNS,
  DEFAULT_QUERY,
  EXPORT_MAX_ROWS,
  FILTER_KEYS,
  LIST_KEY,
  MAX_PAGED_ROWS,
  MEMBER_GRANT_PERMISSION,
  OPTIONAL_COLUMNS,
  PAGE_SIZES,
  SEARCH_MAX,
  SEARCH_MIN,
  SORTS,
  VIEWS,
  cleanColumns,
  fromDayOf,
  listApiPath,
  payloadOf,
  queryOf,
  searchOf,
  toDayOf,
  zoneOfRow,
  type Counts,
  type FilterKey,
  type Filters,
  type MemberRow,
  type MembersPage,
  type OptionalColumn,
  type Query,
  type SavedPayload,
  type Sort,
  type View,
} from './types.ts';
import { useMemberText } from './use-member-text.ts';

type Failure = 'denied' | 'refused' | 'unavailable';
type Open =
  | { readonly kind: 'grant'; readonly target: GrantTarget; readonly programId: string | null }
  | { readonly kind: 'pause'; readonly row: MemberRow }
  | { readonly kind: 'moves' }
  | { readonly kind: 'undo'; readonly moveId: string; readonly members: number }
  | null;

// The query rules of the kit hook, at module level so they stay the same between renders.
const forView = (view: string): Query => ({ ...DEFAULT_QUERY, view: view as View });
const withView = (current: Query, view: string): Query => ({ ...current, view: view as View });
const textOf = (current: Query): string => current.q;
// One character asks for nothing: the search stays as it was and a hint says why.
const withSearch = (current: Query, q: string): Query =>
  q.trim() !== '' && searchOf(q) === null ? current : { ...current, q };

const hrefOf = (row: MemberRow): string =>
  `/${row.audience === 'buyer' ? 'customers' : 'sellers'}/${encodeURIComponent(row.memberId)}`;
const sortKind = (sort: Sort): 'date' | 'number' =>
  sort === 'since' || sort === 'until' ? 'date' : 'number';

/**
 * Memberships › Members (membership plan v5.2 section 14, example 8; a super list): the buyers and
 * sellers on a plan, the level each has, how they got it and until when. Gives a level or pauses
 * the club for one buyer, changes up to 100 at once with a preview and one undo, and exports the
 * list. The server decides which actions a row has.
 */
export function MembersList({
  paging,
  accountId,
  marketId,
  zone,
  permissionKeys,
  csrfToken,
}: {
  /** The Market's "List paging" setting, Previous and next when it could not be read. */
  readonly paging: 'pages' | 'prev-next';
  readonly accountId: string;
  readonly marketId: string;
  /** The admin's zone; the last day of a plan is on the clock of its program. */
  readonly zone: string;
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
}) {
  const t = useTranslations('memberships.members');
  const ts = useTranslations('sales-lists');
  const tl = useTranslations('load');
  const locale = useLocale();
  const text = useMemberText();
  const { number } = text;
  const list = useSuperListQuery<Query>({
    defaultQuery: DEFAULT_QUERY,
    forView,
    withView,
    searchOf: textOf,
    withSearch,
  });
  const { query, savedId, forgetSaved, goToPage } = list;
  const [answer, setAnswer] = useState<MembersPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [columns, setColumns] = useState<readonly OptionalColumn[]>(DEFAULT_COLUMNS);
  const [views, setViews] = useState<'save' | 'manage' | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const { saved, reload: loadSaved } = useSavedFilters<SavedPayload>(LIST_KEY);
  const latest = useRef(0);
  const storageKey = prefsKey('admin', marketId, accountId, 'club-members-columns');

  useEffect(() => {
    setColumns(cleanColumns(readIds(browserStorage(), storageKey)));
  }, [storageKey]);
  // A saved tab that was deleted (here or by its owner) is no longer the one on show.
  useEffect(() => {
    if (savedId !== null && saved !== null && !saved.items.some(({ id }) => id === savedId))
      forgetSaved();
  }, [saved, savedId, forgetSaved]);

  const load = useCallback(
    async (asked: Query) => {
      const ticket = ++latest.current;
      setLoading(true);
      setFailure(null);
      const result = await callApi<MembersPage>('GET', listApiPath(asked, paging));
      if (ticket !== latest.current) return;
      setLoading(false);
      if (result.ok) {
        setAnswer(result.body);
        return;
      }
      const { status, code } = result.failure;
      if (status === 401) window.location.assign('/session-ended');
      else
        setFailure(
          status === 403 ? 'denied' : code === 'validation.failed' ? 'refused' : 'unavailable',
        );
    },
    [paging],
  );
  useEffect(() => {
    void load(query);
  }, [load, query]);

  // A saved filter is a tab of its own: it does not narrow the counts of the built-in tabs.
  const counts = useBaseTabCounts<Counts>({
    savedId,
    live: answer?.counts ?? null,
    load: async () => {
      const result = await callApi<MembersPage>('GET', listApiPath(DEFAULT_QUERY, paging));
      return result.ok ? result.body.counts : null;
    },
  });

  const rows = useMemo(() => answer?.items ?? [], [answer]);
  const pageIds = useMemo(() => rows.map((row) => row.rowId), [rows]);
  // A new tab, search, filter or sort is another list: the selection does not follow it.
  const listKey = JSON.stringify([query.view, query.q, query.filters, query.sort, query.direction]);
  const selection = useRowSelection(pageIds, EXPORT_MAX_ROWS, listKey);
  const status = useListLoading(loading, answer !== null);
  useEffect(() => {
    if (!status.stalled) return;
    latest.current += 1;
    setLoading(false);
    setFailure('unavailable');
  }, [status.stalled]);
  // A page past the end (members left the list) goes back to the last one that has rows.
  useEffect(() => {
    if (answer === null || loading || failure !== null) return;
    if (answer.items.length > 0 || answer.page <= 1) return;
    const last =
      answer.total === null
        ? answer.page - 1
        : Math.max(1, Math.ceil(answer.total / answer.pageSize));
    goToPage(Math.min(last, answer.page - 1));
  }, [answer, loading, failure, goToPage]);

  if (failure === 'denied') return <p className="text-fg-muted">{t('no-access')}</p>;

  const programs = answer?.programs ?? [];
  const canGrant = permissionKeys.includes(MEMBER_GRANT_PERMISSION);
  const reload = () => void load(query);
  const dash = <span className="text-fg-muted">—</span>;

  // --- what is asked for -----------------------------------------------------------------------
  const programOf = (id: string) => programs.find((program) => program.id === id);
  const planName = (id: string) =>
    programs.flatMap(({ plans }) => plans).find((plan) => plan.id === id)?.name;
  const chipValue = (key: FilterKey, value: string): string => {
    switch (key) {
      case 'programId':
        return programOf(value)?.name ?? t('unknown');
      case 'planId':
        return planName(value) ?? t('unknown');
      case 'source':
        return text.source(value);
      case 'untilFrom':
        return dayInZone(`${fromDayOf(value, zone)}T00:00:00Z`, locale, 'UTC');
      case 'untilTo':
        return dayInZone(`${toDayOf(value, zone)}T00:00:00Z`, locale, 'UTC');
      case 'minSpend':
      case 'maxSpend':
        return formatMinor(value, answer?.currency ?? '', locale);
      case 'minOrders':
        return number(Number(value));
    }
  };
  const without = (key: FilterKey): Filters =>
    Object.fromEntries(Object.entries(query.filters).filter(([name]) => name !== key));
  const search = searchOf(query.q);
  const filterChips = FILTER_KEYS.flatMap((key) => {
    const value = query.filters[key];
    if (value === undefined) return [];
    const label = ts('chip', { field: t(`filter.chip.${key}`), value: chipValue(key, value) });
    return [{ key, label, onRemove: () => list.change({ filters: without(key) }) }];
  });
  const chips = [
    ...(search === null
      ? []
      : [
          {
            key: 'search',
            label: t('chip-search', { text: search }),
            onRemove: () => list.reset({ q: '' }),
          },
        ]),
    ...filterChips,
  ].map((chip) => ({ ...chip, removeLabel: ts('chip-remove', { filter: chip.label }) }));
  const filtered = chips.length > 0;
  const canSave = saved !== null && savedId === null && filterChips.length > 0;
  const clearAll = () => list.reset({ q: '', filters: {} });
  const draft = list.draft.trim();
  const shortSearch = draft !== '' && searchOf(draft) === null;
  const orderOf = (sort: Sort, direction: Query['direction']) =>
    t(`sort.${sortKind(sort)}.${direction === 'desc' ? 'first' : 'second'}`);
  const sortedBy = {
    field: t(`sort.field.${query.sort}`),
    order: orderOf(query.sort, query.direction),
  };

  // --- the rows --------------------------------------------------------------------------------
  const optional: Record<OptionalColumn, Omit<SuperColumn<MemberRow>, 'id'>> = {
    source: {
      header: t('col.source'),
      cell: (row) => (row.source === null ? dash : text.source(row.source)),
    },
    spend: {
      header: t('col.spend'),
      numeric: true,
      cell: ({ activity }) =>
        activity === null ? (
          dash
        ) : (
          <span className="flex flex-col">
            <span>{formatMinor(activity.spendMinor, activity.currency, locale)}</span>
            <span className="text-sm text-fg-muted">{t('in-days', { days: activity.days })}</span>
          </span>
        ),
    },
    orders: {
      header: t('col.orders'),
      numeric: true,
      cell: ({ activity }) => (activity === null ? dash : number(activity.orders)),
    },
    until: {
      header: t('col.until'),
      cell: (row) =>
        row.until === null ? dash : text.lastDay(row.until, zoneOfRow(row, programs, zone)),
    },
    since: {
      header: t('col.since'),
      cell: (row) => (row.since === null ? dash : dayInZone(row.since, locale, zone)),
    },
    program: { header: t('col.program'), cell: (row) => row.program.name },
  };
  const tableColumns: SuperColumn<MemberRow>[] = [
    {
      id: 'member',
      header: t('col.member'),
      primary: true,
      headClassName: 'min-w-52',
      cell: (row) => {
        const name = text.nameOf(row);
        return (
          <div className="flex min-w-0 flex-col">
            <a
              href={hrefOf(row)}
              className="font-medium text-fg wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-focus"
            >
              <bdi>{name}</bdi>
            </a>
            <span className="text-sm text-fg-muted wrap-anywhere">
              {row.audience === 'seller'
                ? t('seller')
                : row.email !== null && row.email !== name
                  ? row.email
                  : t('buyer')}
            </span>
          </div>
        );
      },
    },
    {
      id: 'level',
      header: t('col.level'),
      corner: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium wrap-anywhere">
            <bdi>{row.plan?.name ?? t('no-level')}</bdi>
          </span>
          {row.pause === null ? null : (
            <span title={row.pause.reason}>
              <Badge tone="attention">{t('paused')}</Badge>
            </span>
          )}
        </span>
      ),
    },
    ...columns.map((id) => ({ id, ...optional[id] })),
  ];
  const openGrant = (row: MemberRow) =>
    setOpen({
      kind: 'grant',
      target: { kind: 'one', memberId: row.memberId, name: text.nameOf(row) },
      programId: row.program.id,
    });
  const rowItems = (row: MemberRow): MenuItem[] => {
    const has = (action: string) => row.actions.includes(action);
    const go = (id: string, label: string): MenuItem => ({
      id,
      label,
      onSelect: () => window.location.assign(hrefOf(row)),
    });
    return [
      ...(has('view') ? [go('view', t(`row.view-${row.audience}`))] : []),
      ...(has('grant')
        ? [{ id: 'grant', label: t('row.grant'), onSelect: () => openGrant(row) }]
        : []),
      // A seller's plan is changed on its own page, where what it gives is shown.
      ...(has('change-plan') ? [go('change-plan', t('row.change-plan'))] : []),
      ...(has('pause')
        ? [
            {
              id: 'pause',
              label: t('row.pause'),
              tone: 'critical' as const,
              onSelect: () => setOpen({ kind: 'pause', row }),
            },
          ]
        : []),
      ...(has('resume')
        ? [
            {
              id: 'resume',
              label: t('row.resume'),
              onSelect: () => setOpen({ kind: 'pause', row }),
            },
          ]
        : []),
    ];
  };

  // --- the selection ---------------------------------------------------------------------------
  const ticked = [...selection.selected];
  // A row id is `<program>:<member>`, so rows ticked on another page are still told apart.
  const buyerIds = [
    ...new Set(
      ticked.flatMap((rowId) => {
        const [programId = '', memberId = ''] = rowId.split(':');
        return programOf(programId)?.audience === 'buyer' ? [memberId] : [];
      }),
    ),
  ];
  const total = failure === null ? (answer?.total ?? null) : null;
  const mode = answer === null || answer.total === null ? 'prev-next' : 'pages';
  const wholePage =
    rows.length > 0 &&
    !selection.allMatching &&
    rows.every((row) => selection.selected.has(row.rowId));
  const morePages =
    answer !== null && (total === null ? answer.hasNext || answer.page > 1 : total > rows.length);

  const empty = (
    <EmptyState
      size="compact"
      icon={filtered ? 'search' : 'star'}
      title={filtered ? t('empty.no-match') : t(`empty.${query.view}`)}
      body={
        filtered ? t('empty.no-match-help') : query.view === 'all' ? t('empty.help') : undefined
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
  const start = answer === null ? 0 : (answer.page - 1) * answer.pageSize;

  return (
    <SuperList
      heading={{
        actions: (
          <>
            <Button variant="secondary" onClick={() => setOpen({ kind: 'moves' })}>
              {t('moves.button')}
            </Button>
            <MembersBulk
              selection={{ rowIds: ticked, allMatching: selection.allMatching, total }}
              buyers={buyerIds.length}
              query={query}
              columns={columns}
              permissionKeys={permissionKeys}
              csrfToken={csrfToken}
              onGive={() =>
                setOpen({
                  kind: 'grant',
                  target: {
                    kind: 'many',
                    memberIds: buyerIds,
                    sellers: ticked.length - buyerIds.length,
                  },
                  programId: null,
                })
              }
            />
          </>
        ),
      }}
      notice={
        answer === null ? null : (
          <div className="flex flex-col gap-4">
            {answer.buyerNamesHidden ? <Banner tone="info">{t('names-hidden')}</Banner> : null}
            <PlanTiles
              programs={programs}
              filters={query.filters}
              onChoose={(filters) => list.reset({ ...DEFAULT_QUERY, filters })}
            />
          </div>
        )
      }
      views={{
        label: t('views'),
        activeId: savedId ?? query.view,
        onSelect: (id) => {
          const filter = saved?.items.find((item) => item.id === id);
          if (filter === undefined) list.openView(id);
          else list.openSaved(id, queryOf(filter.payload, query.pageSize));
        },
        items: [
          ...VIEWS.map((view) => ({
            id: view,
            label: `${t(`view.${view}`)}${counts === null ? '' : ` (${number(counts[view])})`}`,
          })),
          ...(saved?.items ?? []).map((item) => ({ id: item.id, label: item.name })),
        ],
        manage:
          saved === null
            ? null
            : { label: ts('saved.manage-link'), onClick: () => setViews('manage') },
      }}
      search={{
        label: t('search.label'),
        placeholder: t('search.placeholder'),
        value: list.draft,
        maxLength: SEARCH_MAX,
        onChange: list.setDraft,
        onSubmit: (value) => {
          if (value.trim() === '' || searchOf(value) !== null) list.change({ q: value });
        },
        extra: shortSearch ? (
          <p role="status" className="w-full text-sm text-fg-muted">
            {t('search.too-short', { min: SEARCH_MIN })}
          </p>
        ) : null,
      }}
      filter={{
        label: ts('filter.button'),
        count: filterChips.length,
        panel: (close) => (
          <MembersFilterPanel
            filters={query.filters}
            programs={programs}
            currency={answer?.currency ?? ''}
            zone={zone}
            onApply={(filters) => list.change({ filters })}
            close={close}
          />
        ),
      }}
      sort={{
        label: ts('sort.button'),
        panel: () => (
          <ListSortPanel
            name="club-members-sort"
            sort={query.sort}
            direction={query.direction}
            fields={SORTS.map((id) => ({ id, label: t(`sort.field.${id}`) }))}
            defaultDirection={(sort) => (sort === 'until' ? 'asc' : 'desc')}
            orderLabels={(sort) => [orderOf(sort as Sort, 'desc'), orderOf(sort as Sort, 'asc')]}
            labels={{ by: t('sort.by'), order: t('sort.order') }}
            onChange={(sort, direction) => list.change({ sort: sort as Sort, direction })}
          />
        ),
      }}
      columns={{
        label: ts('columns.button'),
        panel: (close) => (
          <ListColumnsPanel
            columns={columns}
            optional={OPTIONAL_COLUMNS}
            defaults={DEFAULT_COLUMNS}
            fixed={(['member', 'level'] as const).map((id) => ({ id, label: t(`col.${id}`) }))}
            optionalLabel={(column) => t(`col.${column}`)}
            labels={{
              title: ts('columns.title'),
              help: ts('columns.help'),
              always: ts('columns.always'),
              up: (column) => ts('columns.up', { column }),
              down: (column) => ts('columns.down', { column }),
              reset: ts('columns.reset'),
              save: ts('columns.save'),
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
      sortedLine={t('sorted', sortedBy)}
      chips={
        filtered || canSave
          ? {
              chips,
              ...(filtered ? { clearAll: { label: ts('clear-all'), onClick: clearAll } } : {}),
              ...(canSave
                ? { save: { label: ts('saved.save-link'), onClick: () => setViews('save') } }
                : {}),
              status: total === null ? '' : t('match', { count: total }),
            }
          : null
      }
      failure={
        failure === null
          ? null
          : {
              message: t(`error.${failure}`),
              ...(failure === 'unavailable'
                ? { retry: { label: tl('retry'), onClick: reload } }
                : {}),
            }
      }
      firstLoadError={answer === null && failure !== null}
      loading={loading}
      status={status}
      loadingLabel={t('loading')}
      slowLabel={tl('slow')}
      ready={answer !== null}
      table={
        <div className="flex flex-col gap-4">
          {answer?.searchCapped === true && failure === null ? (
            <Banner tone="info">{t('search.capped')}</Banner>
          ) : null}
          <SelectionBar
            active={ticked.length > 0 || selection.allMatching}
            allMatching={selection.allMatching}
            canSelectAll={wholePage && morePages && failure === null}
            labels={{
              selected: t('selection.selected', { count: ticked.length }),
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
          <SuperTable
            caption={t('title')}
            rows={rows}
            rowId={(row) => row.rowId}
            rowName={text.nameOf}
            columns={tableColumns}
            rowLink={{ href: hrefOf, primaryHasLink: true }}
            selection={{
              state: selection,
              labels: {
                page: t('select.page'),
                pageShort: t('select.page-short'),
                row: (name) => t('select.row', { name }),
              },
            }}
            actions={{
              header: t('row.header'),
              label: (name) => t('row.menu', { name }),
              // Rows kept after a failed refresh belong to another list than the query: no actions.
              items: (row) => (failure === null ? rowItems(row) : []),
            }}
            empty={empty}
            skeletonRows={
              status.skeleton && failure === null ? listSkeletonRowCount(query.pageSize) : undefined
            }
            minWidthClass="lg:min-w-220"
          />
        </div>
      }
      pagination={
        answer === null || rows.length === 0 || failure !== null
          ? null
          : {
              mode,
              page: answer.page,
              pageSize: answer.pageSize,
              pageSizes: PAGE_SIZES,
              // With no total, one row past a full page says that another page follows.
              total:
                answer.total ??
                (answer.hasNext ? answer.page * answer.pageSize + 1 : start + rows.length),
              maxRows: MAX_PAGED_ROWS,
              range:
                answer.total === null
                  ? ''
                  : t('range', {
                      from: number(start + 1),
                      to: number(start + rows.length),
                      total: number(answer.total),
                    }),
              labels: {
                rowsPerPage: ts('paging.rows-per-page'),
                previous: ts('paging.previous'),
                next: ts('paging.next'),
                pages: ts('paging.pages'),
                page: (page) => ts('paging.page', { page }),
                narrowTitle: ts('paging.narrow'),
                narrowBody: ts('paging.narrow-help'),
              },
              disabled: loading,
              onPage: goToPage,
              onPageSize: (pageSize) => list.change({ pageSize }),
            }
      }
      dialogs={
        <>
          {saved === null ? null : (
            <SalesSavedViews
              dialog={views}
              onClose={() => setViews(null)}
              listKey={LIST_KEY}
              payload={payloadOf(query)}
              summary={partsText(
                [
                  t(`view.${query.view}`),
                  ...filterChips.map(({ label }) => label),
                  ts('saved.summary-sort', {
                    field: listText([sortedBy.field, sortedBy.order], locale),
                  }),
                ],
                locale,
              )}
              saved={saved}
              csrfToken={csrfToken}
              idPrefix="club-members"
              onSaved={(filter) => {
                void loadSaved().then((items) => {
                  if (items?.some((item) => item.id === filter.id) === true)
                    list.openSaved(filter.id, queryOf(filter.payload, query.pageSize));
                });
              }}
              onChanged={() => void loadSaved()}
            />
          )}
          {open?.kind === 'grant' ? (
            <GrantDialog
              target={open.target}
              programs={programs}
              preferredProgramId={open.programId}
              csrfToken={csrfToken}
              onClose={() => setOpen(null)}
              onDone={({ moveId, moved }) => {
                if (open.target.kind === 'many') selection.clear();
                if (open.target.kind === 'many' && moveId !== null)
                  toast.success(t('moves.done', { count: moved }), {
                    id: 'member-move',
                    action: {
                      label: t('moves.undo'),
                      onClick: () => setOpen({ kind: 'undo', moveId, members: moved }),
                    },
                  });
                reload();
              }}
            />
          ) : null}
          {open?.kind === 'pause' ? (
            <PauseDialog
              row={open.row}
              csrfToken={csrfToken}
              onClose={() => setOpen(null)}
              onDone={reload}
            />
          ) : null}
          {open?.kind === 'moves' ? (
            <MovesDialog
              programs={programs}
              zone={zone}
              canUndo={canGrant}
              onUndo={({ id, members }) => setOpen({ kind: 'undo', moveId: id, members })}
              onClose={() => setOpen(null)}
            />
          ) : null}
          {open?.kind === 'undo' ? (
            <UndoMoveDialog
              moveId={open.moveId}
              members={open.members}
              csrfToken={csrfToken}
              onClose={() => setOpen(null)}
              onDone={reload}
            />
          ) : null}
        </>
      }
    />
  );
}
