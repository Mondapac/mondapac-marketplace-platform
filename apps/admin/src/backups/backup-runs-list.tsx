'use client';

import { Badge, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { numberFormat } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type { ListPagingMode, PagedListConfig } from '../shared/paged-list/types.ts';
import { useDateFilter } from '../shared/paged-list/use-date-filter.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import type { BackupRun } from './types.ts';

const COLUMNS = ['result', 'finished', 'size', 'last-change', 'started-by', 'backup', 'database'];

/** "39 MB": three digits at most, in the units people know from their computer. */
function sizeText(bytes: number, locale: string): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;
  const step = Math.min(Math.floor(Math.log10(Math.max(bytes, 1)) / 3), units.length - 1);
  return numberFormat(locale, {
    style: 'unit',
    unit: units[step]!,
    maximumSignificantDigits: 3,
  }).format(bytes / 1000 ** step);
}

/**
 * The finished backups, restore tests and restores: a super list, newest first. It has no search: a run
 * has no words but the names of its backup and database, and is found by kind, result and date.
 */
export function BackupRunsList({
  zone,
  paging,
  accountId,
  marketId,
  csrfToken,
  refreshKey,
}: {
  readonly zone: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly refreshKey: number;
}) {
  const t = useTranslations('backups.runs');
  const locale = useLocale();
  const { dateTime } = usePanelFormat();
  const at = useCallback(
    (iso: string) =>
      dateTime(Date.parse(iso), { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }),
    [dateTime, zone],
  );
  const { field, dateRange } = useDateFilter({
    id: 'started',
    label: t('col.started'),
    range: { from: 'from', to: 'to' },
    zone,
  });

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<BackupRun> => {
      const column = { id, header };
      switch (id) {
        case 'kind':
          return {
            ...column,
            primary: true,
            cell: (run) => (
              <span className="whitespace-nowrap font-medium text-fg">{t(`kind.${run.kind}`)}</span>
            ),
          };
        case 'started':
          return { ...column, cell: (run) => at(run.startedAt) };
        case 'finished':
          return { ...column, cell: (run) => at(run.finishedAt) };
        case 'result':
          return {
            ...column,
            cell: ({ failedStep }) =>
              failedStep === null ? (
                <Badge tone="success">{t('result.done')}</Badge>
              ) : (
                <>
                  <Badge tone="critical">{t('result.failed')}</Badge>
                  <span className="block text-xs text-fg-muted">
                    {t.has(`step.${failedStep}`) ? t(`step.${failedStep}`) : failedStep}
                  </span>
                </>
              ),
          };
        case 'size':
          return {
            ...column,
            numeric: true,
            cell: ({ bytes }) => (
              <span className="whitespace-nowrap">
                {bytes === null ? '–' : sizeText(bytes, locale)}
              </span>
            ),
          };
        case 'last-change':
          return {
            ...column,
            cell: ({ lastChangeAt }) => (lastChangeAt === null ? '–' : at(lastChangeAt)),
          };
        case 'started-by':
          return { ...column, cell: (run) => t(run.asked ? 'by.person' : 'by.schedule') };
        case 'backup':
          return { ...column, cell: (run) => <bdi>{run.backupName ?? '–'}</bdi> };
        default:
          return { ...column, cell: (run) => <bdi>{run.databaseName}</bdi> };
      }
    },
    [at, locale, t],
  );

  const config = useMemo(
    (): PagedListConfig<BackupRun> => ({
      ns: 'backups.runs',
      endpoint: 'security/admin/backups',
      exportEndpoint: 'security/admin/backups/export',
      exportName: 'backups',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(COLUMNS.map((id) => [id, null])),
      exportColumnIds: { result: ['step'] },
      rowId: (run) => run.id,
      rowName: (run) => t('row', { kind: t(`kind.${run.kind}`), when: at(run.startedAt) }),
      tabs: ['all', 'backup', 'drill', 'restore', 'failed'],
      tabParam: 'view',
      sorts: (['started', 'size'] as const).map((id) => ({
        id,
        orders: [t(`sort.${id}.first`), t(`sort.${id}.second`)] as const,
        defaultDirection: 'desc' as const,
      })),
      defaultSort: 'started',
      fixedColumns: ['kind', 'started'],
      optionalColumns: COLUMNS,
      defaultColumns: ['result', 'size', 'last-change', 'started-by'],
      columnDefs,
      rowActions: () => [],
      hideEmptyActions: true,
      icon: 'search',
      savedKey: 'admin.security.backups',
      savedViews: true,
    }),
    [at, columnDefs, t],
  );
  const fields = useMemo(
    () => [
      field,
      {
        id: 'outcome',
        label: t('col.result'),
        options: (['done', 'failed'] as const).map((value) => ({
          value,
          label: t(`result.${value}`),
        })),
      },
      {
        id: 'startedBy',
        label: t('col.started-by'),
        options: (['schedule', 'person'] as const).map((value) => ({
          value,
          label: t(`by.${value}`),
        })),
      },
    ],
    [field, t],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={dateRange}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
    />
  );
}
