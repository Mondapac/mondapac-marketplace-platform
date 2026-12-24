'use client';

import { ActionMenu } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ListPagingMode } from '../cursor-paging.ts';
import { useSalesExport, type ExportSelection } from '../sales-export.tsx';
import { exportColumnIds, type OptionalColumn } from './delivery-costs-columns.ts';
import { queryString } from './delivery-costs-query.ts';
import type { Query } from './delivery-costs-types.ts';

/**
 * The Bulk action button of the Delivery costs header. The list is read only, so the one bulk
 * action is Export: a CSV or XLSX file of the ticked rows or, after "Select all matching", of every
 * row the filter matches, with the columns shown, in the order shown.
 */
export function DeliveryCostsBulk({
  selection,
  query,
  paging,
  zone,
  marketZone,
  columns,
}: {
  readonly selection: ExportSelection;
  readonly query: Query;
  readonly paging: ListPagingMode;
  readonly zone: string;
  readonly marketZone: string;
  readonly columns: readonly OptionalColumn[];
}) {
  const t = useTranslations('delivery-costs.bulk');
  const count = selection.allMatching ? (selection.total ?? 0) : selection.ids.length;
  const selected = selection.allMatching || selection.ids.length > 0;
  const { item, dialog, busy } = useSalesExport({
    path: 'reporting/admin/deliveries/export',
    fallbackName: 'delivery-costs',
    listQuery: queryString(query, { paging, marketZone, now: new Date() }),
    columns: exportColumnIds(columns),
    zone,
    selection,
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
