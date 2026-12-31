'use client';

import type { PagedFilterField, PagedQuery, SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useAuditFieldWords } from '../audit/audit-field-words.ts';
import { useAuditActionWords, useAuditTargetWords } from '../audit/audit-words.ts';
import { DATE_PRESETS, isDatePreset } from '../sales/date-presets.ts';
import { startOfDay } from '../sales/day-start.ts';
import { dayInZone, shortInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type { ListPagingMode, PagedListConfig } from '../shared/paged-list/types.ts';
import { storeReads } from '../shared/picker/store-picker-field.tsx';
import { useRowLookup } from '../shared/picker/picker-lookup.ts';
import { shortId } from '../shared/short-id.ts';
import { ACTIVITY_EXPORT, LIST_QUERY, useAuditExport } from './activity-export.tsx';
import { daysOf, REQUEST, START_WHEN, TARGET, whenRange, type ActivityQuery } from './address.ts';
import { ChoiceControl, IdControl, SellerControl, WhenControl } from './filter-controls.tsx';
import { LOG_ENDPOINT, type ActivityChoices, type ActivityRow, type Person } from './types.ts';
import { recordName, useActorWords, useCodeName } from './use-activity-words.ts';

/** The changed fields a row names; the rest are a number, and all of them stand in the drawer. */
const FIELDS_SHOWN = 3;
const ACTOR_TYPES = ['account', 'anonymous', 'system'] as const;

export interface ActivityListProps {
  /** What the list opens with; another one needs a new `key`. */
  readonly start: ActivityQuery;
  /** The IANA zone of the times and of the days of the filter (ADR-0005). */
  readonly zone: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** The team, when the admin may see it. */
  readonly people: readonly Person[];
  /** The Sellers list may be searched for the seller filter. */
  readonly canPickSellers: boolean;
  /** The admin may take records out as a file. */
  readonly canExport: boolean;
  readonly onOpen: (row: ActivityRow) => void;
  readonly onQuery: (query: ActivityQuery) => void;
}

/** Everything that was done in the Market, newest first: a super list (platform-audit.md 10). */
export function ActivityList({
  start,
  zone,
  paging,
  accountId,
  marketId,
  csrfToken,
  people,
  canPickSellers,
  canExport,
  onOpen,
  onQuery,
}: ActivityListProps) {
  const t = useTranslations('activity-log.list');
  const tw = useTranslations('activity-log.when');
  const tp = useTranslations('sales-lists.date-preset');
  const ts = useTranslations('sales-lists');
  const te = useTranslations('sales-lists.export');
  const locale = useLocale();
  const actionWords = useAuditActionWords();
  const targetWords = useAuditTargetWords();
  const fieldWords = useAuditFieldWords();
  const actorWords = useActorWords();
  const codeName = useCodeName();
  const { start: startExport, dialog } = useAuditExport({
    of: ACTIVITY_EXPORT,
    zone,
    paging,
    csrfToken,
  });
  const [choices, setChoices] = useState<ActivityChoices | null>(null);
  const [filters, setFilters] = useState(start.filters);
  /** Names the rows brought along: the person and the shop of a filter chosen from a record. */
  const [seen, setSeen] = useState<Readonly<Record<string, string>>>({});

  useEffect(() => {
    let live = true;
    // Without them the panel offers the other filters; the list itself needs none.
    void callApi<ActivityChoices>('GET', `${LOG_ENDPOINT}/filters`).then((result) => {
      if (live && result.ok) setChoices(result.body);
    });
    return () => {
      live = false;
    };
  }, []);

  const seller = filters['seller'];
  const stores = useRowLookup(
    canPickSellers && seller !== undefined ? [seller] : [],
    storeReads(csrfToken),
  );
  const storeName = seller === undefined ? null : (stores.rowOf(seller)?.storeName ?? null);
  const sellerName = useCallback(
    (id: string) => (id === seller ? storeName : null) ?? seen[id] ?? shortId(id),
    [seller, storeName, seen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ActivityRow> => {
      const column = { id, header };
      switch (id) {
        case 'when':
          return {
            ...column,
            corner: true,
            cell: (row) => (
              <span className="whitespace-nowrap">
                {shortInstantInZone(row.occurredAt, locale, zone, true)}
              </span>
            ),
          };
        case 'who':
          return {
            ...column,
            cell: (row) => {
              const { name, note } = actorWords(row);
              return (
                <span className="block">
                  <span className="block wrap-anywhere">
                    <bdi>{name}</bdi>
                  </span>
                  <span className="block text-xs text-fg-muted">{note}</span>
                </span>
              );
            },
          };
        case 'action':
          return {
            ...column,
            primary: true,
            headClassName: 'lg:min-w-56',
            cell: (row) => (
              <span className="font-medium text-fg wrap-anywhere">{actionWords(row.action)}</span>
            ),
          };
        case 'on':
          return {
            ...column,
            cell: ({ target }) => {
              const name = recordName(target);
              const type = targetWords(target.type);
              return name === null ? (
                type
              ) : (
                <span className="block">
                  <span className="block wrap-anywhere">
                    <bdi>{name}</bdi>
                  </span>
                  <span className="block text-xs text-fg-muted">{type}</span>
                </span>
              );
            },
          };
        case 'changed':
          return {
            ...column,
            cell: ({ fields }) => {
              if (fields.length === 0) return '–';
              const names = fields.slice(0, FIELDS_SHOWN).map(fieldWords);
              const rest = fields.length - names.length;
              return listText(rest === 0 ? names : [...names, t('more', { count: rest })], locale);
            },
          };
        case 'area':
          return { ...column, cell: ({ area }) => (area === null ? '–' : codeName('area', area)) };
        case 'module':
          return { ...column, cell: ({ module }) => codeName('module', module) };
        default:
          return {
            ...column,
            cell: ({ request }) => <bdi className="wrap-anywhere">{request}</bdi>,
          };
      }
    },
    [actionWords, actorWords, codeName, fieldWords, locale, t, targetWords, zone],
  );

  const config = useMemo(
    (): PagedListConfig<ActivityRow> => ({
      ns: 'activity-log.list',
      endpoint: LOG_ENDPOINT,
      rowId: (row) => row.id,
      rowName: (row) =>
        t('row', {
          action: actionWords(row.action),
          when: shortInstantInZone(row.occurredAt, locale, zone, true),
        }),
      ...LIST_QUERY,
      sorts: [
        {
          id: 'occurred',
          orders: [t('sort.occurred.first'), t('sort.occurred.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'occurred',
      startFilters: { when: START_WHEN },
      fixedColumns: ['when', 'who', 'action', 'on'],
      optionalColumns: ['changed', 'area', 'module', 'request'],
      defaultColumns: ['changed', 'area'],
      columnDefs,
      rowActions: () => [],
      hideEmptyActions: true,
      ...(canExport
        ? { bulk: [{ id: 'export', label: te('menu'), runSelection: startExport }] }
        : {}),
      rowLink: { open: (row) => () => onOpen(row) },
      icon: 'search',
      savedKey: 'admin.security.audit-log',
      savedViews: true,
    }),
    [actionWords, canExport, columnDefs, locale, onOpen, startExport, t, te, zone],
  );

  const fields = useMemo((): readonly PagedFilterField[] => {
    /** The codes a filter offers: all of them, or the chosen one while the choices are not here. */
    const codesOf = (id: string, all: readonly string[] | undefined): readonly string[] =>
      all ?? keep(filters[id]);
    const offered = (id: string, codes: readonly string[], field: PagedFilterField) =>
      codes.length === 0 && filters[id] === undefined ? [] : [field];
    const areas = codesOf('area', choices?.areas);
    const modules = codesOf('module', choices?.modules);
    const actions = codesOf(
      'action',
      choices?.actions.map((one) => one.action),
    );
    const targetTypes = codesOf('targetType', choices?.targetTypes);
    const chip = (field: string, value: string) =>
      ts('chip', { field: t(`field.${field}`), value });
    const byLabel = <O extends { readonly label: string }>(options: readonly O[]): O[] =>
      [...options].sort((a, b) => a.label.localeCompare(b.label, locale));
    const whenWords = (value: string): string => {
      const days = daysOf(value);
      if (days === null) return isDatePreset(value) ? tp(value) : value;
      // The start of a day on the zone's own clock reads as that day.
      const day = (text: string) => dayInZone(startOfDay(text, zone), locale, zone);
      return tw('range', { from: day(days.from), to: day(days.to) });
    };
    const persons = new Map(people.map(({ id, name }) => [id, name]));
    const actor = filters['actor'];
    if (actor !== undefined && !persons.has(actor))
      persons.set(actor, seen[actor] ?? shortId(actor));
    const personName = (id: string) => persons.get(id) ?? shortId(id);
    /** A filter whose value is searched in a list of codes. */
    const searched = (
      id: string,
      codes: readonly string[],
      wordsOf: (code: string) => string,
    ): PagedFilterField => {
      const options = byLabel(codes.map((code) => ({ value: code, label: wordsOf(code) })));
      return {
        id,
        label: t(`field.${id}`),
        options: [],
        typed: {
          control: (control) => <ChoiceControl control={control} options={options} />,
          chip: (value) => chip(id, wordsOf(value)),
        },
      };
    };
    const byId = (id: 'target' | 'request', accepts: RegExp): PagedFilterField => ({
      id,
      label: t(`field.${id}`),
      options: [],
      typed: {
        control: (control) => (
          // Its own field: a text typed for the other one must not stay in the box.
          <IdControl
            key={id}
            control={control}
            // The list shows the last 8 characters of an ID, and they find nothing.
            accepts={(text) => accepts.test(text) && !(id === 'target' && isShortId(text))}
            error={t('id-error')}
          />
        ),
        chip: (value) => chip(id, isLongId(value) ? shortId(value) : value),
      },
    });
    return [
      {
        id: 'when',
        label: t('field.when'),
        options: DATE_PRESETS.map((preset) => ({ value: preset, label: tp(preset) })),
        range: { from: 'from', to: 'to' },
        typed: {
          control: (control) => <WhenControl {...control} />,
          chip: (value) => chip('when', whenWords(value)),
        },
      },
      ...(persons.size === 0 ? [] : [searched('actor', [...persons.keys()], personName)]),
      {
        id: 'actorType',
        label: t('field.actorType'),
        options: ACTOR_TYPES.map((value) => ({ value, label: t(`actor-type.${value}`) })),
      },
      ...offered('area', areas, {
        id: 'area',
        label: t('field.area'),
        options: byLabel(areas.map((value) => ({ value, label: codeName('area', value) }))),
      }),
      ...offered('action', actions, searched('action', actions, actionWords)),
      ...(canPickSellers || seller !== undefined
        ? [
            {
              id: 'seller',
              label: t('field.seller'),
              options: [],
              typed: {
                control: (control) =>
                  canPickSellers ? (
                    <SellerControl control={control} csrfToken={csrfToken} nameOf={sellerName} />
                  ) : (
                    <ChoiceControl
                      control={control}
                      options={keep(seller).map((id) => ({ value: id, label: sellerName(id) }))}
                    />
                  ),
                chip: (value) => chip('seller', sellerName(value)),
              },
            } satisfies PagedFilterField,
          ]
        : []),
      ...offered('targetType', targetTypes, searched('targetType', targetTypes, targetWords)),
      byId('target', TARGET),
      byId('request', REQUEST),
      ...offered('module', modules, {
        id: 'module',
        label: t('field.module'),
        options: byLabel(modules.map((value) => ({ value, label: codeName('module', value) }))),
      }),
    ];
  }, [
    actionWords,
    canPickSellers,
    choices,
    codeName,
    csrfToken,
    filters,
    locale,
    people,
    seen,
    seller,
    sellerName,
    t,
    targetWords,
    tp,
    ts,
    tw,
    zone,
  ]);

  return (
    <>
      <PagedSuperList
        config={config}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        fields={fields}
        dateRange={(when) => whenRange(when, zone, new Date())}
        csrfToken={csrfToken}
        initial={{ tab: start.tab, filters: start.filters }}
        onQuery={(query: PagedQuery) => {
          setFilters(query.filters);
          onQuery(query);
        }}
        onAnswer={({ items }) => {
          const names: Record<string, string> = {};
          for (const { actor, target } of items) {
            if (actor.id !== null && actor.name !== null) names[actor.id] = actor.name;
            if (target.type === 'sellers.seller' && target.name !== null)
              names[target.id] = target.name;
          }
          setSeen((before) => ({ ...before, ...names }));
        }}
      />
      {dialog}
    </>
  );
}

const keep = (value: string | undefined): readonly string[] => (value === undefined ? [] : [value]);
const isShortId = (text: string): boolean => /^[0-9a-f]{8}$/i.test(text);
const isLongId = (value: string): boolean => value.length > 24;
