'use client';

import { ActionMenu } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useSalesExport, type ExportSelection } from '../../sales/sales-export.tsx';
import type { ListPagingMode } from '../../sales/cursor-paging.ts';
import type { OptionalColumn } from './disputes-columns.ts';
import { selectorParams } from './disputes-query.ts';
import { SELECTION_MAX, type Query } from './disputes-list-types.ts';

/**
 * The query of the export. Ticked rows go by id alone (the API ignores a filter or a sort beside
 * `ids`, so none is sent); "Select all matching" sends the list's selector keys and its sort.
 * `columns` are the optional columns shown, in the shown order (the API adds the fixed ones).
 */
export function exportParams(input: {
  readonly query: Query;
  readonly paging: ListPagingMode;
  readonly zone: string;
  readonly canSeeOrders: boolean;
  readonly format: string;
  readonly columns: readonly OptionalColumn[];
  readonly selection: ExportSelection;
  readonly now?: Date;
}): string {
  const { selection, query } = input;
  const params = new URLSearchParams();
  if (selection.allMatching) {
    for (const [key, value] of selectorParams(query, {
      paging: input.paging,
      zone: input.zone,
      now: input.now ?? new Date(),
      canSeeOrders: input.canSeeOrders,
    })) {
      params.set(key, value);
    }
    // Previous and next lists newest first only: the file keeps the order on screen.
    params.set('sort', input.paging === 'pages' ? query.sort : 'opened');
    params.set('direction', input.paging === 'pages' ? query.direction : 'desc');
  } else {
    if (selection.ids.length === 0) throw new Error('export.no-rows-selected');
    params.set('ids', selection.ids.slice(0, SELECTION_MAX).join(','));
  }
  params.set('format', input.format);
  if (input.columns.length > 0) params.set('columns', input.columns.join(','));
  return params.toString();
}

/**
 * The Bulk action menu of the Disputes list. A decision is never made in bulk (it is one seller
 * order at a time, on the case's page), so the one item is Export. The button is disabled until a
 * row is selected.
 */
export function DisputesBulk({
  selection,
  query,
  paging,
  zone,
  canSeeOrders,
  columns,
  now,
}: {
  readonly selection: ExportSelection;
  readonly query: Query;
  readonly paging: ListPagingMode;
  readonly zone: string;
  readonly canSeeOrders: boolean;
  readonly columns: readonly OptionalColumn[];
  /** When the rows on show were read; the date presets of "all matching" use this clock. */
  readonly now?: Date;
}) {
  const t = useTranslations('disputes.list.bulk');
  const count = selection.allMatching ? (selection.total ?? 0) : selection.ids.length;
  const selected = selection.allMatching || selection.ids.length > 0;
  const { item, dialog, busy } = useSalesExport({
    path: 'commission-payouts/admin/disputes/export',
    fallbackName: 'disputes',
    listQuery: '',
    columns,
    zone,
    selection,
    buildQuery: (format) =>
      exportParams({ query, paging, zone, canSeeOrders, format, columns, selection, now }),
  });
  return (
    <>
      <ActionMenu
        label={t('button')}
        title={
          selection.allMatching && selection.total === null
            ? t('all-open')
            : t('selected', { count })
        }
        items={[item]}
        disabled={!selected || busy}
      />
      {dialog}
    </>
  );
}
