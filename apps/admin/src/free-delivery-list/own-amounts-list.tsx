'use client';

import {
  Badge,
  Banner,
  LinkButton,
  type ListFilterControl,
  type MenuItem,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortId } from '../shared/short-id.ts';
import { DiscountStatus } from '../promotions-settings/discount-status.tsx';
import { PROMOTIONS_SETTINGS_HREF } from '../promotions/types.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
  PagedSelection,
} from '../shared/paged-list/types.ts';
import { formatMinor } from '../wallet/money.ts';
import { ClearAmountDialog, SetAmountDialog } from './amount-dialogs.tsx';
import { AmountFilter } from './amount-filter.tsx';
import {
  OWN_AMOUNTS_HREF,
  OWN_AMOUNTS_PATH,
  OWN_AMOUNTS_SAVED_KEY,
  UNKNOWN_VIEW,
  type OwnAmountAction,
  type OwnAmountAnswer,
  type OwnAmountKind,
  type OwnAmountRow,
  type OwnAmountSettings,
  type OwnAmountTask,
} from './types.ts';

/** The words, tabs, columns and sorts of the two lists. */
const LISTS = {
  areas: {
    ns: 'free-delivery-list.areas',
    tabs: ['all', 'own', 'default', UNKNOWN_VIEW],
    columns: ['region', 'delivers', 'amount', 'source'],
    sorts: ['name', 'region', 'amount'],
    exportName: 'free-delivery-areas',
  },
  sellers: {
    ns: 'free-delivery-list.sellers',
    tabs: ['all', 'own', 'default'],
    columns: ['amount', 'source'],
    sorts: ['name', 'amount'],
    exportName: 'free-delivery-sellers',
  },
} as const;
/** The tabs whose rows have a default to go back to. */
const KNOWN_VIEWS = ['all', 'own', 'default'];
const versionOf = (answer: PagedAnswer<OwnAmountRow>) =>
  (answer as OwnAmountAnswer).settings.version;
const AMOUNT_FILTERS = ['amountFrom', 'amountTo'] as const;

/**
 * Settings › Marketing › Free delivery by area, and the same list for the sellers: every area (or
 * approved seller) with the amount that applies to it, its own or the default, as a super list. One
 * amount is set, or taken back to the default, for one row, for the ticked rows or for everything
 * that matches; a lower amount asks for a two-step code. Over the list stands what buyers get now.
 */
export function OwnAmountsList({
  kind,
  initial,
  canOpenRules,
  csrfToken,
  paging,
  accountId,
  marketId,
}: {
  readonly kind: OwnAmountKind;
  readonly initial: Pick<OwnAmountAnswer, 'settings' | 'regions'>;
  /** Holds the view key of Promotion rules, where the default and the switch are. */
  readonly canOpenRules: boolean;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
}) {
  const list = LISTS[kind];
  // messages: free-delivery-list.areas, free-delivery-list.sellers
  const t = useTranslations(list.ns);
  const tp = useTranslations('free-delivery-list.page');
  const locale = useLocale();
  const [settings, setSettings] = useState<OwnAmountSettings>(initial.settings);
  const [regions, setRegions] = useState(initial.regions);
  const [task, setTask] = useState<OwnAmountTask | null>(null);
  // Somebody else's change: it `refused` ours, or it `cleared` the rows ticked before it.
  const [outdated, setOutdated] = useState<'refused' | 'cleared' | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (outdated !== null) notice.current?.focus();
  }, [outdated]);
  const [refresh, setRefresh] = useState(0);
  const { currency } = settings;

  const nameOf = useCallback(
    (row: OwnAmountRow) =>
      row.name ?? (kind === 'areas' ? row.id : tp('store', { id: shortId(row.id) })),
    [kind, tp],
  );
  const open = useCallback((next: OwnAmountTask) => {
    setOutdated(null);
    setTask(next);
  }, []);
  const openRow = useCallback(
    (action: OwnAmountAction, row: OwnAmountRow) => open({ action, target: { kind: 'row', row } }),
    [open],
  );

  const onAnswer = useCallback((answer: PagedAnswer<OwnAmountRow>) => {
    const read = answer as OwnAmountAnswer;
    setSettings(read.settings);
    setRegions(read.regions);
  }, []);

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<OwnAmountRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-48',
            cell: (row) => (
              <span className="flex flex-col">
                <span className="font-medium text-fg wrap-anywhere">{nameOf(row)}</span>
                {row.known ? null : (
                  <span className="text-sm text-fg-muted">{tp('not-an-area')}</span>
                )}
              </span>
            ),
          };
        case 'region':
          return { id, header, cell: (row) => row.region ?? '—' };
        case 'delivers':
          return {
            id,
            header,
            cell: (row) =>
              row.delivers === null ? (
                '—'
              ) : (
                <Badge tone={row.delivers ? 'success' : 'neutral'}>
                  {tp(row.delivers ? 'yes' : 'no')}
                </Badge>
              ),
          };
        case 'amount':
          return {
            id,
            header,
            numeric: true,
            cell: (row) => formatMinor(row.amountMinor, currency, locale),
          };
        default:
          return {
            id,
            header,
            cell: (row) =>
              row.ownMinor === null ? (
                <span className="text-fg-muted">{tp('source.default')}</span>
              ) : (
                <Badge tone="info">{tp('source.own')}</Badge>
              ),
          };
      }
    },
    [nameOf, tp, currency, locale],
  );

  const config: PagedListConfig<OwnAmountRow> = useMemo(() => {
    const rowActions = (row: OwnAmountRow): readonly MenuItem[] =>
      row.known
        ? [
            { id: 'set', label: tp('action.set'), onSelect: () => openRow('set', row) },
            ...(row.ownMinor === null
              ? []
              : [
                  {
                    id: 'default',
                    label: tp('action.default'),
                    onSelect: () => openRow('default', row),
                  },
                ]),
          ]
        : [
            {
              id: 'remove',
              label: tp('action.remove'),
              tone: 'critical' as const,
              onSelect: () => openRow('remove', row),
            },
          ];
    const bulk = (action: OwnAmountAction, tabs: readonly string[]) => ({
      id: action,
      label: tp(`action.${action}`),
      tabs,
      runSelection: (selection: PagedSelection) =>
        open({ action, target: { kind: 'selection', selection } }),
    });
    return {
      ns: list.ns,
      endpoint: OWN_AMOUNTS_PATH[kind],
      exportEndpoint: `${OWN_AMOUNTS_PATH[kind]}/export`,
      exportName: list.exportName,
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(list.columns.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: nameOf,
      tabs: list.tabs,
      tabParams: (tab) => ({ view: tab }),
      search: { max: 100 },
      sorts: list.sorts.map((id) => ({
        id,
        orders: [tp(`sort.${id}.first`), tp(`sort.${id}.second`)] as const,
        defaultDirection: 'asc' as const,
      })),
      defaultSort: 'name',
      fixedColumns: ['name'],
      optionalColumns: list.columns,
      defaultColumns: list.columns,
      columnTabs: { source: KNOWN_VIEWS, region: KNOWN_VIEWS, delivers: KNOWN_VIEWS },
      columnDefs,
      rowActions,
      bulk: [
        bulk('set', KNOWN_VIEWS),
        bulk('default', KNOWN_VIEWS),
        ...(kind === 'areas' ? [bulk('remove', [UNKNOWN_VIEW])] : []),
      ],
      bulkInBar: true,
      filterProblem: ({ amountFrom, amountTo }) =>
        amountFrom !== undefined && amountTo !== undefined && BigInt(amountFrom) > BigInt(amountTo)
          ? tp('range')
          : null,
      icon: 'search',
      savedKey: OWN_AMOUNTS_SAVED_KEY[kind],
      savedViews: true,
    };
  }, [list, kind, tp, nameOf, columnDefs, open, openRow]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      ...(kind === 'areas'
        ? [
            {
              id: 'region',
              label: tp('filter.region'),
              options: regions.map((region) => ({ value: region, label: region })),
            },
            {
              id: 'delivers',
              label: tp('filter.delivers'),
              options: (['yes', 'no'] as const).map((value) => ({ value, label: tp(value) })),
            },
          ]
        : []),
      ...AMOUNT_FILTERS.map((id) => ({
        id,
        label: tp(`filter.${id}`),
        options: [],
        typed: {
          control: (control: ListFilterControl) => (
            <AmountFilter {...control} key={id} currency={currency} />
          ),
          chip: (value: string) =>
            tp(`chip.${id}`, { amount: formatMinor(value, currency, locale) }),
        },
      })),
    ],
    [kind, tp, regions, currency, locale],
  );

  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const text = new URLSearchParams(filters).toString();
      const result = await callApi<Readonly<Record<string, number>>>(
        'GET',
        `${OWN_AMOUNTS_PATH[kind]}/counts${text === '' ? '' : `?${text}`}`,
      );
      return result.ok ? result.body : null;
    },
    [kind],
  );

  const onSelectionDropped = useCallback(() => setOutdated('cleared'), []);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  const usedMode = kind === 'areas' ? 'WHOLE_CART' : 'PER_SELLER';
  const other = kind === 'areas' ? 'sellers' : 'areas';
  const taskProps =
    task === null
      ? null
      : {
          kind,
          task,
          name: task.target.kind === 'row' ? nameOf(task.target.row) : null,
          settings,
          csrfToken,
          onClose: () => setTask(null),
          onChanged: reload,
          onOutdated: () => {
            setTask(null);
            setOutdated('refused');
            reload();
          },
        };

  return (
    <div className="flex flex-col gap-4">
      <DiscountStatus
        messages="promotionsSettings.free-delivery.status"
        enabled={settings.enabled}
        waitingFor={settings.waitingFor}
        unsaved={false}
        onState={settings.mode === 'PER_SELLER' ? 'on-per-seller' : 'on'}
        className=""
      />
      {settings.mode === usedMode ? null : (
        <Banner tone="info" title={t('not-used.title')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{t('not-used.body')}</span>
            <LinkButton variant="secondary" href={OWN_AMOUNTS_HREF[other]}>
              {t('not-used.action')}
            </LinkButton>
          </div>
        </Banner>
      )}
      {outdated === null ? null : (
        <div ref={notice} tabIndex={-1} className="outline-none">
          <Banner tone="attention" title={tp(`outdated.${outdated}`)}>
            <p className="m-0">{tp('outdated.body')}</p>
          </Banner>
        </div>
      )}
      <p className="m-0 text-sm text-fg-secondary">
        {t('default-line', { amount: formatMinor(settings.defaultMinor, currency, locale) })}{' '}
        {canOpenRules ? (
          <a className="text-link underline" href={PROMOTIONS_SETTINGS_HREF}>
            {tp('change-default')}
          </a>
        ) : null}
      </p>
      <PagedSuperList
        config={config}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        fields={fields}
        loadCounts={loadCounts}
        csrfToken={csrfToken}
        refreshKey={refresh}
        onAnswer={onAnswer}
        versionOf={versionOf}
        onSelectionDropped={onSelectionDropped}
        dialogs={
          taskProps === null ? null : taskProps.task.action === 'set' ? (
            <SetAmountDialog {...taskProps} />
          ) : (
            <ClearAmountDialog {...taskProps} />
          )
        }
      />
    </div>
  );
}
