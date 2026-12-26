'use client';

import { CARD_TABLE, DashboardCard, DefinitionHint, SegmentedControl } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { kpiMinor } from '../../../dashboard/kpi-format.ts';
import { numberFormat } from '../../../shared/intl.ts';
import { DELIVERY_METHODS, FLEETS, NOT_RECORDED, filtersOf } from '../delivery-costs-types.ts';
import type { ListLink } from '../list-link.ts';
import { IN_RESULT } from './report-href.ts';
import { signedMinor } from './report-format.ts';
import {
  BREAKDOWNS,
  isBreakdown,
  type Breakdown,
  type DeliveryReport,
  type RowFigures,
} from './report-types.ts';

const BreakdownChoice = createContext<{
  readonly value: Breakdown;
  readonly set: (value: Breakdown) => void;
}>({ value: 'courier', set: () => undefined });

/** The breakdown chosen on the page; the table shows it and the Export button downloads it. */
export const useBreakdown = () => useContext(BreakdownChoice);

export function BreakdownProvider({ children }: { readonly children: ReactNode }) {
  const [value, set] = useState<Breakdown>('courier');
  return <BreakdownChoice.Provider value={{ value, set }}>{children}</BreakdownChoice.Provider>;
}

interface Row {
  readonly id: string;
  readonly name: string;
  readonly figures: RowFigures;
  /** The rows it counts; null when the list has no filter for them. */
  readonly query: ListLink['query'] | null;
}

const FIGURES = [
  'deliveries',
  'buyers-paid',
  'free-delivery',
  'courier-cost',
  'average-cost',
  'result',
] as const;

/** The breakdown table: one row for each courier, state, method or store, and the total. */
export function ReportBreakdown({
  report,
  scope,
  rows: rowsHref,
}: {
  readonly report: DeliveryReport;
  readonly scope: string;
  /** The address of the deliveries a row counts; null when the session may not open them. */
  readonly rows: ((query: ListLink['query']) => string) | null;
}) {
  const t = useTranslations('delivery-costs.report.breakdown');
  const list = useTranslations('delivery-costs');
  const orders = useTranslations('orders');
  const what = useTranslations('dashboard.kpis.def');
  const locale = useLocale();
  const { value: by, set } = useBreakdown();
  const { breakdowns, currency } = report;

  const nameOf = (key: string | null): string => {
    if (key === null) return t('not-known');
    if (by === 'courier') {
      const fleet = FLEETS.find((code) => code === key);
      return fleet === undefined ? key : list(`fleet.${fleet}`);
    }
    if (by === 'method') {
      const method = DELIVERY_METHODS.find((code) => code === key);
      return method === undefined ? key : orders(`delivery-method.${method}`);
    }
    return key;
  };
  /** A code the list does not know has no filter; one that is not known is its own choice. */
  const queryOf = (key: string | null): ListLink['query'] | null => {
    const field = by === 'method' ? 'deliveryMethod' : by === 'state' ? 'state' : 'courier';
    const filters = filtersOf({ [field]: key ?? NOT_RECORDED });
    return filters[field] === undefined ? null : { filters: { ...filters, ...IN_RESULT } };
  };
  const { otherStores } = breakdowns;
  const rows: Row[] =
    by === 'store'
      ? [
          ...breakdowns.stores.map((row) => ({
            id: row.sellerId,
            name: row.storeName ?? t('unnamed-store'),
            figures: row,
            query: { sellerId: row.sellerId, filters: IN_RESULT },
          })),
          ...(otherStores === null
            ? []
            : [
                {
                  id: 'other-stores',
                  name: t('other-stores', { count: otherStores.stores }),
                  figures: otherStores,
                  query: null,
                },
              ]),
        ]
      : breakdowns[by].map((row) => ({
          id: row.key ?? 'not-known',
          name: nameOf(row.key),
          figures: row,
          query: queryOf(row.key),
        }));

  const text = (figures: RowFigures, column: (typeof FIGURES)[number]): string => {
    switch (column) {
      case 'deliveries':
        return numberFormat(locale, {}).format(figures.deliveries);
      case 'buyers-paid':
        return kpiMinor(figures.buyersPaid, currency, locale);
      case 'free-delivery':
        return kpiMinor(figures.freeDelivery, currency, locale);
      case 'courier-cost':
        return kpiMinor(figures.courierCost, currency, locale);
      case 'average-cost':
        return figures.averageCost === null ? '-' : kpiMinor(figures.averageCost, currency, locale);
      case 'result':
        return signedMinor(figures.result, currency, locale);
    }
  };
  const cells = (figures: RowFigures, name: string, query: ListLink['query'] | null) =>
    FIGURES.map((column) => (
      <td
        key={column}
        data-label={t(`col.${column}`)}
        className={`${CARD_TABLE.labelled} tabular-nums lg:text-end lg:rtl:text-start`}
      >
        {column === 'deliveries' &&
        query !== null &&
        rowsHref !== null &&
        figures.deliveries > 0 ? (
          <a
            className="inline-flex min-h-11 items-center text-link underline lg:min-h-0"
            href={rowsHref(query)}
            aria-label={t('open', { count: figures.deliveries, name })}
          >
            {text(figures, column)}
          </a>
        ) : (
          <span>{text(figures, column)}</span>
        )}
      </td>
    ));

  return (
    <DashboardCard
      id="delivery-report-breakdown"
      title={t('title')}
      titleAdornment={
        <DefinitionHint label={what('what', { name: t('title') })} definition={t('help')} />
      }
      scope={scope}
      flush
    >
      <div className="px-4 pb-3">
        <SegmentedControl
          label={t('by')}
          value={by}
          options={BREAKDOWNS.map((value) => ({ value, label: t(`option.${value}`) }))}
          onChange={(value) => {
            if (isBreakdown(value)) set(value);
          }}
        />
      </div>
      <div className="overflow-x-auto">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t(`caption.${by}`)}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t(`option.${by}`)}
              </th>
              {FIGURES.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="px-4 py-3 text-end rtl:text-start font-medium"
                >
                  {t(`col.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={`${CARD_TABLE.body} border-t border-line-row`}>
            {rows.map((row) => (
              <tr key={row.id} className={CARD_TABLE.row}>
                <th
                  scope="row"
                  className={`${CARD_TABLE.cell} break-words text-start font-medium text-fg`}
                >
                  {row.name}
                </th>
                {cells(row.figures, row.name, row.query)}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-line max-lg:block">
            <tr className={`${CARD_TABLE.row} font-semibold`}>
              <th scope="row" className={`${CARD_TABLE.cell} text-start`}>
                {t('total')}
              </th>
              {cells(report.totals, t('total'), { filters: IN_RESULT })}
            </tr>
          </tfoot>
        </table>
      </div>
    </DashboardCard>
  );
}
