'use client';

import { Badge, type BadgeTone, type PagedFilterField, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { useAuditExport } from '../activity-log/activity-export.tsx';
import { daysOf, START_WHEN, whenRange } from '../activity-log/address.ts';
import { ChoiceControl, WhenControl } from '../activity-log/filter-controls.tsx';
import type { AddressQuery } from '../activity-log/list-address.ts';
import { DATE_PRESETS, isDatePreset } from '../sales/date-presets.ts';
import { startOfDay } from '../sales/day-start.ts';
import { dayInZone, shortInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type { ListPagingMode, PagedListConfig } from '../shared/paged-list/types.ts';
import { isSearch } from './address.ts';
import { CHECKS_EXPORT, CHECKS_QUERY } from './checks-export.ts';
import {
  CHECK_COPIES,
  CHECK_KINDS,
  CHECK_RESULTS,
  CHECKS_ENDPOINT,
  FINDING_SEVERITIES,
  FINDING_TYPES,
  STARTED_BY,
  type CheckResult,
  type CheckRow,
} from './types.ts';

const RESULT_TONE: Readonly<Record<CheckResult, BadgeTone>> = {
  'nothing-found': 'success',
  'problem-found': 'critical',
  'not-finished': 'attention',
  running: 'info',
};

export function ResultBadge({ result }: { readonly result: CheckResult }) {
  const t = useTranslations('audit-integrity.result');
  return <Badge tone={RESULT_TONE[result]}>{t(result)}</Badge>;
}

export interface ChecksListProps {
  /** What the list opens with; another one needs a new `key`. */
  readonly start: AddressQuery;
  /** The IANA zone of the times and of the days of the filter (ADR-0005). */
  readonly zone: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** Another number reads the list again. */
  readonly refreshKey: number;
  readonly onOpen: (checkId: string) => void;
  readonly onQuery: (query: AddressQuery) => void;
}

/** Every check of the audit log, newest first: a super list (platform-audit.md 8.1). */
export function ChecksList({
  start,
  zone,
  paging,
  accountId,
  marketId,
  csrfToken,
  refreshKey,
  onOpen,
  onQuery,
}: ChecksListProps) {
  const t = useTranslations('audit-integrity.list');
  const ti = useTranslations('audit-integrity');
  const tw = useTranslations('activity-log.when');
  const tp = useTranslations('sales-lists.date-preset');
  const ts = useTranslations('sales-lists');
  const tv = useTranslations('security-centre.severity');
  const locale = useLocale();
  const { start: startExport, dialog } = useAuditExport({
    of: CHECKS_EXPORT,
    zone,
    paging,
    csrfToken,
  });
  const at = useCallback(
    (iso: string | null) =>
      iso === null ? (
        '–'
      ) : (
        <span className="whitespace-nowrap">{shortInstantInZone(iso, locale, zone, true)}</span>
      ),
    [locale, zone],
  );
  const count = useCallback(
    (value: number | null) => (value === null ? '–' : numberFormat(locale).format(value)),
    [locale],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<CheckRow> => {
      const column = { id, header };
      switch (id) {
        case 'started':
          return { ...column, corner: true, cell: (row) => at(row.startedAt) };
        case 'kind':
          return {
            ...column,
            primary: true,
            cell: (row) => (
              <span className="whitespace-nowrap font-medium text-fg">
                {ti(`kind.${row.kind}`)}
              </span>
            ),
          };
        case 'result':
          return { ...column, cell: (row) => <ResultBadge result={row.result} /> };
        case 'started-by':
          return {
            ...column,
            cell: (row) =>
              row.trigger === 'schedule' ? (
                ti('by.schedule')
              ) : (
                <bdi className="wrap-anywhere">{row.requestedByName ?? ti('by.unnamed')}</bdi>
              ),
          };
        case 'records':
          return { ...column, numeric: true, cell: (row) => count(row.sealsChecked) };
        case 'findings':
          return { ...column, numeric: true, cell: (row) => count(row.findings) };
        case 'copy':
          return {
            ...column,
            cell: ({ anchors }) => (anchors === null ? '–' : ti(`copy.${anchors}`)),
          };
        default:
          return { ...column, cell: (row) => at(row.finishedAt) };
      }
    },
    [at, count, ti],
  );

  const config = useMemo(
    (): PagedListConfig<CheckRow> => ({
      ns: 'audit-integrity.list',
      endpoint: CHECKS_ENDPOINT,
      rowId: (row) => row.id,
      rowName: (row) =>
        t('row', {
          kind: ti(`kind.${row.kind}`),
          when: shortInstantInZone(row.startedAt, locale, zone, true),
        }),
      ...CHECKS_QUERY,
      search: { ...CHECKS_QUERY.search, accepts: isSearch },
      sorts: (['started', 'records', 'findings'] as const).map((id) => ({
        id,
        orders: [t(`sort.${id}.first`), t(`sort.${id}.second`)] as const,
        defaultDirection: 'desc' as const,
      })),
      defaultSort: 'started',
      startFilters: { when: START_WHEN },
      fixedColumns: ['started', 'kind', 'result'],
      optionalColumns: ['started-by', 'records', 'findings', 'copy', 'finished'],
      defaultColumns: ['started-by', 'records', 'findings'],
      columnDefs,
      rowActions: () => [],
      hideEmptyActions: true,
      bulk: [{ id: 'export', label: ts('export.menu'), runSelection: startExport }],
      rowLink: { open: (row) => () => onOpen(row.id) },
      icon: 'search',
      savedKey: 'admin.security.audit-integrity',
      savedViews: true,
    }),
    [columnDefs, locale, onOpen, startExport, t, ti, ts, zone],
  );

  const fields = useMemo((): readonly PagedFilterField[] => {
    const chip = (field: string, value: string) =>
      ts('chip', { field: t(`field.${field}`), value });
    const whenWords = (value: string): string => {
      const days = daysOf(value);
      if (days === null) return isDatePreset(value) ? tp(value) : value;
      const day = (text: string) => dayInZone(startOfDay(text, zone), locale, zone);
      return tw('range', { from: day(days.from), to: day(days.to) });
    };
    const field = <V extends string>(
      id: string,
      values: readonly V[],
      wordOf: (value: V) => string,
    ): PagedFilterField => ({
      id,
      label: t(`field.${id}`),
      options: values.map((value) => ({ value, label: wordOf(value) })),
    });
    const findings = FINDING_TYPES.map((value) => ({ value, label: ti(`finding.${value}`) }));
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
      field('kind', CHECK_KINDS, (value) => ti(`kind.${value}`)),
      field('result', CHECK_RESULTS, (value) => ti(`result.${value}`)),
      field('startedBy', STARTED_BY, (value) => ti(`by.${value}`)),
      field('copy', CHECK_COPIES, (value) => ti(`copy.${value}`)),
      {
        id: 'finding',
        label: t('field.finding'),
        options: [],
        typed: {
          control: (control) => <ChoiceControl control={control} options={findings} />,
          chip: (value) =>
            chip('finding', findings.find((one) => one.value === value)?.label ?? value),
        },
      },
      field('severity', FINDING_SEVERITIES, (value) => tv(value)),
    ];
  }, [locale, t, ti, tp, ts, tv, tw, zone]);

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
        refreshKey={refreshKey}
        onQuery={onQuery}
      />
      {dialog}
    </>
  );
}
