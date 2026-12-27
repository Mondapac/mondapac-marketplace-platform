'use client';

import type { SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { kpiMinor } from '../../dashboard/kpi-format.ts';
import { numberFormat } from '../../shared/intl.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import {
  SELLER_TAX_EXPORT_PATH,
  SELLER_TAX_PATH,
  type SellerTaxRow,
  type TaxSelection,
} from './types.ts';

const SAVED_KEY = 'admin.reporting.seller-tax';
const SORTS = ['sales', 'name', 'tax', 'refunds', 'net'] as const;
const OPTIONAL = [
  ...['status', 'sales', 'taxable', 'net', 'tax', 'refunded-tax', 'refunds', 'tax-free'],
  ...['without-tax', 'unregistered', 'unrecorded'],
];
/** Net first, as a small laptop shows only three without scrolling sideways; the rest is a tick away. */
const SHOWN = ['status', 'sales', 'net', 'tax', 'refunded-tax'];
const AMOUNTS = {
  sales: 'sales',
  taxable: 'taxable',
  'tax-free': 'taxFree',
  tax: 'tax',
  refunds: 'refunds',
  'refunded-tax': 'refundedTax',
  net: 'netTax',
  unregistered: 'unregistered',
  unrecorded: 'unrecorded',
} as const;
/** What a missing tax would make wrong. */
const TAXES: readonly string[] = ['tax', 'refunded-tax', 'net'];
/** What only a registered seller has: goods with a tax in their price, and goods free of it. */
const SPLIT: readonly string[] = ['taxable', 'tax-free'];

/** The GST of each seller: a super list asked by POST, so that a store's name is never in a URL. */
export function SellersTaxList({
  selection,
  currency,
  canExport,
  csrfToken,
  accountId,
  marketId,
  paging,
  missingOnly = false,
}: {
  readonly selection: TaxSelection;
  readonly currency: string;
  readonly canExport: boolean;
  readonly csrfToken: string;
  readonly accountId: string;
  readonly marketId: string;
  readonly paging: ListPagingMode;
  /** Opens on the sellers of which a tax is not saved; read once. */
  readonly missingOnly?: boolean;
}) {
  const t = useTranslations('analytics.tax-sellers');
  const locale = useLocale();
  const nameOf = useCallback((row: SellerTaxRow) => row.name ?? t('no-name'), [t]);

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<SellerTaxRow> => {
      if (id === 'name') {
        return {
          id,
          header,
          primary: true,
          cell: (row) => <span className="font-medium text-fg">{nameOf(row)}</span>,
        };
      }
      if (id === 'status') return { id, header, cell: (row) => t(`status.${row.status}`) };
      if (id === 'without-tax') {
        return {
          id,
          header,
          numeric: true,
          cell: (row) => numberFormat(locale, {}).format(row.withoutTax),
        };
      }
      const field = AMOUNTS[id as keyof typeof AMOUNTS];
      return {
        id,
        header,
        numeric: true,
        cell: (row) => {
          const isTax = TAXES.includes(id);
          if (isTax || SPLIT.includes(id)) {
            if (row.known === 'not-registered') return t('not-applicable');
            if (row.known === 'unknown') return t('unknown');
          }
          const amount = kpiMinor(row[field], currency, locale);
          if (!isTax || row.known !== 'partial') return amount;
          return (
            <>
              {amount}
              <span className="block text-xs font-normal text-fg-muted">{t('so-far')}</span>
            </>
          );
        },
      };
    },
    [currency, locale, nameOf, t],
  );

  const periodKey = JSON.stringify(selection);
  const config = useMemo((): PagedListConfig<SellerTaxRow> => {
    const { id: period, ...range } = JSON.parse(periodKey) as TaxSelection;
    return {
      ns: 'analytics.tax-sellers',
      endpoint: SELLER_TAX_PATH,
      postBody: { period, ...range },
      ...(canExport
        ? {
            exportEndpoint: SELLER_TAX_EXPORT_PATH,
            exportName: 'seller-tax',
            exportKeepsSort: true,
            exportSelected: true,
          }
        : { readOnly: true }),
      rowId: (row) => row.id,
      rowName: nameOf,
      tabs: ['all', 'registered', 'not-registered', 'unknown'],
      tabParams: (view) => ({ view }),
      search: { max: 100 },
      sorts: SORTS.map((id) => ({
        id,
        orders: [t(`sort.${id}.first`), t(`sort.${id}.second`)] as const,
        defaultDirection: id === 'name' ? ('asc' as const) : ('desc' as const),
      })),
      defaultSort: 'sales',
      fixedColumns: ['name'],
      optionalColumns: OPTIONAL,
      defaultColumns: SHOWN,
      columnDefs,
      rowActions: () => [],
      hideEmptyActions: true,
      icon: 'search',
      savedKey: SAVED_KEY,
      savedViews: true,
    };
  }, [periodKey, canExport, columnDefs, nameOf, t]);

  const fields = useMemo(
    (): readonly PagedFilterField[] => [
      {
        id: 'taxRecord',
        label: t('filter.tax-record'),
        options: (['complete', 'missing'] as const).map((value) => ({
          value,
          label: t(`tax-record.${value}`),
        })),
      },
    ],
    [t],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      csrfToken={csrfToken}
      {...(missingOnly ? { initial: { filters: { taxRecord: 'missing' } } } : {})}
    />
  );
}
