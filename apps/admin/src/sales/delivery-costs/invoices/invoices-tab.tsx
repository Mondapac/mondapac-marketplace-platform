'use client';

import { LinkButton, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { callApi } from '../../../api/client.ts';
import { longDay } from '../../../dashboard/kpi-format.ts';
import { When } from '../../../shared/when.tsx';
import { PagedSuperList } from '../../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../../../shared/paged-list/types.ts';
import { useDateFilter } from '../../../shared/paged-list/use-date-filter.ts';
import { formatMinor } from '../../../shipping/money.ts';
import { signedMinor } from '../report/report-format.ts';
import { InvoiceBadge, usePeriodLabel } from './invoice-parts.tsx';
import { useFleetName } from '../use-fleet-name.ts';
import {
  API_INVOICES,
  DIFFERENCES,
  INVOICES_SAVED_KEY,
  INVOICE_TABS,
  NEW_INVOICE_PATH,
  SEARCH_MAX,
  daysOf,
  invoicePath,
  type Invoice,
  type InvoiceListAnswer,
} from './invoice-types.ts';

const ISSUED = { from: 'issuedFrom', to: 'issuedTo' } as const;

/**
 * Delivery costs › Invoices: the couriers' invoices as a super list (delivery cost report, PR 3.4).
 * Tabs with counts, search by number or courier, filters (courier, invoice day, difference), sort,
 * column picker, saved personal and shared filters, CSV and XLSX of the ticked rows or of everything
 * that matches, and the Market's List paging. A row opens the invoice's check page.
 */
export function InvoicesTab({
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  canManage,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** The IANA zone of the list's times and of "Last 7 days" (ADR-0005). */
  readonly zone: string;
  /** `shipping.courier-invoice.manage`: may add an invoice. */
  readonly canManage: boolean;
}) {
  const t = useTranslations('delivery-costs.invoices');
  const tl = useTranslations('delivery-costs.invoices.list');
  const locale = useLocale();
  const router = useRouter();
  const fleetName = useFleetName();
  const periodLabel = usePeriodLabel();
  const [fleets, setFleets] = useState<readonly string[]>([]);
  const { field: issuedField, dateRange: instantsOf } = useDateFilter({
    id: 'issued',
    label: tl('filter.name.issued'),
    range: ISSUED,
    zone,
  });
  const dateRange = useCallback(
    (preset: string) => daysOf(instantsOf(preset), zone),
    [instantsOf, zone],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<Invoice> => {
      const money = (cell: (row: Invoice) => string): SuperColumn<Invoice> => ({
        id,
        header,
        numeric: true,
        cell,
      });
      switch (id) {
        case 'invoice':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-36',
            cell: (row) => (
              <span className="font-semibold wrap-anywhere">
                <bdi>{row.number}</bdi>
              </span>
            ),
          };
        case 'courier':
          return { id, header, cell: (row) => fleetName(row.fleet) };
        case 'deliveries':
          return { id, header, cell: (row) => periodLabel(row) ?? tl('no-days') };
        case 'total':
          return money((row) => formatMinor(row.totalMinor, row.currency, locale));
        case 'difference':
          return money((row) => signedMinor(row.differenceMinor, row.currency, locale));
        case 'status':
          return { id, header, corner: true, cell: (row) => <InvoiceBadge invoice={row} /> };
        case 'issued':
          return { id, header, cell: (row) => longDay(row.issuedOn, locale) };
        case 'file-total':
          return money((row) => formatMinor(row.fileTotalMinor, row.currency, locale));
        case 'estimate':
          return money((row) => formatMinor(row.estimateMinor, row.currency, locale));
        case 'unknown-estimates':
          return money((row) => String(row.unknownEstimateCount));
        case 'lines':
          return money((row) => String(row.lineCount));
        case 'to-decide':
          return money((row) => String(row.undecidedCount));
        default:
          return {
            id,
            header,
            cell: (row) => <When iso={row.createdAt} missing="-" zone={zone} />,
          };
      }
    },
    [fleetName, periodLabel, tl, locale, zone],
  );

  const add = useMemo(
    () => (canManage ? <LinkButton href={NEW_INVOICE_PATH}>{t('add.button')}</LinkButton> : null),
    [canManage, t],
  );

  const config: PagedListConfig<Invoice> = useMemo(() => {
    const orders = (kind: 'date' | 'text' | 'amount') =>
      [tl(`sort.${kind}.first`), tl(`sort.${kind}.second`)] as const;
    return {
      ns: 'delivery-costs.invoices.list',
      endpoint: API_INVOICES,
      exportEndpoint: `${API_INVOICES}/export`,
      exportName: 'courier-invoices',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: {
        deliveries: null,
        issued: null,
        'file-total': null,
        estimate: null,
        'unknown-estimates': null,
        lines: null,
        'to-decide': null,
        added: null,
      },
      exportColumnIds: { deliveries: ['deliveries-from', 'deliveries-to'] },
      rowId: (row) => row.id,
      rowName: (row) => row.number,
      tabs: [...INVOICE_TABS],
      tabParam: 'view',
      search: { max: SEARCH_MAX },
      sorts: [
        { id: 'issued', orders: orders('date'), defaultDirection: 'desc' },
        { id: 'added', orders: orders('date'), defaultDirection: 'desc' },
        { id: 'number', orders: orders('text'), defaultDirection: 'asc' },
        { id: 'total', orders: orders('amount'), defaultDirection: 'desc' },
        { id: 'difference', orders: orders('amount'), defaultDirection: 'desc' },
      ],
      defaultSort: 'issued',
      fixedColumns: ['invoice'],
      optionalColumns: [
        'courier',
        'deliveries',
        'total',
        'difference',
        'status',
        'issued',
        'file-total',
        'estimate',
        'unknown-estimates',
        'lines',
        'to-decide',
        'added',
      ],
      defaultColumns: ['courier', 'deliveries', 'total', 'difference', 'status'],
      columnDefs,
      rowActions: (row) => [
        {
          id: 'open',
          label: tl('actions.open'),
          onSelect: () => router.push(invoicePath(row.id)),
        },
      ],
      rowLink: { href: (row) => invoicePath(row.id) },
      icon: 'search',
      ...(add === null ? {} : { emptyAction: add }),
      savedKey: INVOICES_SAVED_KEY,
      savedViews: true,
    };
  }, [tl, columnDefs, router, add]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'fleet',
        label: tl('filter.name.fleet'),
        options: fleets.map((value) => ({ value, label: fleetName(value) })),
      },
      issuedField,
      {
        id: 'difference',
        label: tl('filter.name.difference'),
        options: DIFFERENCES.map((value) => ({ value, label: tl(`filter.difference.${value}`) })),
      },
    ],
    [tl, fleets, fleetName, issuedField],
  );

  // The counts are of the whole list, whatever the filter: one small read of one row.
  const loadCounts = useCallback(async () => {
    const result = await callApi<InvoiceListAnswer>(
      'GET',
      'shipping/admin/courier-invoices?pageSize=1',
    );
    return result.ok ? result.body.counts : null;
  }, []);
  const onAnswer = useCallback((answer: PagedAnswer<Invoice>) => {
    const next = (answer as InvoiceListAnswer).fleets;
    setFleets((now) => (now.join() === next.join() ? now : next));
  }, []);

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      csrfToken={csrfToken}
      fields={fields}
      dateRange={dateRange}
      loadCounts={loadCounts}
      onAnswer={onAnswer}
      heading={add}
    />
  );
}
