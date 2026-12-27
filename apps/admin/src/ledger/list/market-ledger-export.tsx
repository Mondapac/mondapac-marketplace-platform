'use client';

import { ActionMenu } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { exportColumns, type OptionalColumn } from '../../commission/ledger/ledger-columns.ts';
import { SELECTION_MAX } from '../../commission/ledger/ledger-list-types.ts';
import { useSalesExport, type ExportSelection } from '../../sales/sales-export.tsx';
import {
  pagingOf,
  selectorParams,
  sortOf,
  type MarketQueryContext,
} from './market-ledger-query.ts';
import type { MarketLedgerQuery } from './market-ledger-types.ts';

/**
 * The query of the export: the ticked rows by id alone, or "Select all matching" as the list's own
 * filters and the sort on screen. `columns` are the optional columns shown, in the shown order.
 */
export function exportParams(input: {
  readonly query: MarketLedgerQuery;
  readonly context: MarketQueryContext;
  readonly format: string;
  readonly columns: readonly OptionalColumn[];
  readonly selection: ExportSelection;
}): string {
  const { selection, query, context } = input;
  if (!selection.allMatching && selection.ids.length === 0) {
    throw new Error('export.no-rows-selected');
  }
  const params = selection.allMatching ? selectorParams(query, context) : new URLSearchParams();
  if (selection.allMatching) {
    const { sort, direction } = sortOf(
      query,
      pagingOf(query, context.paging, context.canSeeOrders),
    );
    params.set('sort', sort);
    params.set('direction', direction);
  } else {
    params.set('ids', selection.ids.slice(0, SELECTION_MAX).join(','));
  }
  params.set('format', input.format);
  const columns = exportColumns(input.columns);
  if (columns.length > 0) params.set('columns', columns.join(','));
  return params.toString();
}

/** The Bulk action menu of the Ledger page. A ledger row is never changed, so its one item is Export. */
export function MarketLedgerBulk({
  selection,
  query,
  context,
  columns,
}: {
  readonly selection: ExportSelection;
  readonly query: MarketLedgerQuery;
  /** `now` is when the rows on show were read, so the file covers the same dates as the screen. */
  readonly context: MarketQueryContext;
  readonly columns: readonly OptionalColumn[];
}) {
  const t = useTranslations('commission.ledger.list.bulk');
  const count = selection.allMatching ? (selection.total ?? 0) : selection.ids.length;
  const selected = selection.allMatching || selection.ids.length > 0;
  const { item, dialog, busy } = useSalesExport({
    path: 'commission-payouts/admin/ledger/export',
    fallbackName: 'ledger',
    listQuery: '',
    columns,
    zone: context.zone,
    selection,
    buildQuery: (format) => exportParams({ query, context, format, columns, selection }),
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
