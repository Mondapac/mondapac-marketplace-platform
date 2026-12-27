import type { DailyExportCell } from './daily-export';
import { moneyCell } from './daily-export';
import type { DayRange } from './period';
import {
  SELLER_TAX_STATUSES,
  sellerTaxGoods,
  type SellerTaxRow,
  type SellerTaxStatus,
  type SellerTaxTotals,
} from './seller-tax';

// The sellers' table of Analytics > Tax: its words, its rows and the rows of its file. Every amount is
// what each seller owes, never Mondapac.

export const SELLER_TAX_VIEWS = ['all', ...SELLER_TAX_STATUSES] as const;
export type SellerTaxView = (typeof SELLER_TAX_VIEWS)[number];
export const SELLER_TAX_SORTS = ['sales', 'name', 'tax', 'refunds', 'net'] as const;
export type SellerTaxSort = (typeof SELLER_TAX_SORTS)[number];
export const SELLER_TAX_FILTERS = ['taxRecord'] as const;
/** `missing`: at least one document has no saved tax; `complete`: none. */
export const SELLER_TAX_RECORDS = ['complete', 'missing'] as const;
export type SellerTaxRecord = (typeof SELLER_TAX_RECORDS)[number];

/** The longest search. */
export const SELLER_TAX_SEARCH_MAX = 100;

export interface SellerTaxFilter {
  readonly view: SellerTaxView;
  /** A part of the store's name; null: every store. */
  readonly q: string | null;
  readonly taxRecord: SellerTaxRecord | null;
}

/** The one filter of the list beside its view and search, for its request and for a saved filter. */
export function readSellerTaxFilters(
  record: Readonly<Record<string, unknown>>,
  problems: { readonly path: string; readonly code: string }[],
): { readonly taxRecord: SellerTaxRecord | null } {
  const value = record['taxRecord'];
  if (value === undefined || value === null || value === '') return { taxRecord: null };
  const taxRecord = SELLER_TAX_RECORDS.find((known) => known === value) ?? null;
  if (taxRecord === null) problems.push({ path: 'taxRecord', code: 'value' });
  return { taxRecord };
}

/**
 * What the saved taxes of a row say: `not-registered` charges none; `unknown`: no document has a
 * saved tax, so there is no figure; `partial`: some have none, so the figure is too low.
 */
export type SellerTaxKnown = 'complete' | 'partial' | 'unknown' | 'not-registered';

/** Goods, tax included, and the tax in them; refunds are positive. */
export interface SellerTaxFigures {
  readonly sales: bigint;
  readonly taxable: bigint;
  readonly taxFree: bigint;
  readonly unregistered: bigint;
  /** Of documents without a saved tax: nobody can tell whether it was taxed. */
  readonly unrecorded: bigint;
  readonly tax: bigint;
  readonly refunds: bigint;
  readonly refundedTax: bigint;
  /** The tax of the sales less that of the refunds; below zero when more was refunded than sold. */
  readonly netTax: bigint;
  /** Orders and refunds, and those of them without a saved tax. */
  readonly documents: number;
  readonly withoutTax: number;
  readonly known: SellerTaxKnown;
}

export interface SellerTaxListRow extends SellerTaxFigures {
  /** `<seller>:<status>`: a seller whose status changed in the period has two rows. */
  readonly id: string;
  readonly sellerId: SellerTaxRow['sellerId'];
  /** Null: `sellers` has no name for it, or did not answer. */
  readonly name: string | null;
  readonly status: SellerTaxStatus;
}

const totalOf = (parts: readonly SellerTaxTotals[], read: (totals: SellerTaxTotals) => bigint) =>
  parts.reduce((all, totals) => all + read(totals), 0n);
const countOf = (parts: readonly SellerTaxTotals[], read: (totals: SellerTaxTotals) => number) =>
  parts.reduce((all, totals) => all + read(totals), 0);

/** The figures of some rows together: one row, or the totals of the table. */
export function sellerTaxFigures(rows: readonly SellerTaxRow[]): SellerTaxFigures {
  const sales = rows.map((row) => row.sales);
  const refunds = rows.map((row) => row.refunds);
  const both = [...sales, ...refunds];
  const tax = totalOf(sales, (totals) => totals.tax);
  const refundedTax = totalOf(refunds, (totals) => totals.tax);
  const documents = countOf(both, (totals) => totals.documents);
  const withoutTax = countOf(both, (totals) => totals.withoutTax);
  const isUntaxed = tax === 0n && refundedTax === 0n;
  return {
    sales: totalOf(sales, sellerTaxGoods),
    taxable: totalOf(sales, (totals) => totals.taxable),
    taxFree: totalOf(sales, (totals) => totals.taxFree),
    unregistered: totalOf(sales, (totals) => totals.unregistered),
    unrecorded: totalOf(sales, (totals) => totals.unrecorded),
    tax,
    refunds: totalOf(refunds, sellerTaxGoods),
    refundedTax,
    netTax: tax - refundedTax,
    documents,
    withoutTax,
    known:
      rows.length > 0 && isUntaxed && rows.every(({ status }) => status === 'not-registered')
        ? 'not-registered'
        : withoutTax === 0
          ? 'complete'
          : withoutTax === documents
            ? 'unknown'
            : 'partial',
  };
}

const inOrder = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

/** The rows a filter keeps, in order; then by id, so that a page never repeats or skips a row. */
export function sellerTaxList(
  rows: readonly SellerTaxRow[],
  names: ReadonlyMap<string, string>,
  { view, q, taxRecord }: SellerTaxFilter,
  sort: SellerTaxSort,
  direction: 'asc' | 'desc',
): readonly SellerTaxListRow[] {
  const term = q?.toLowerCase() ?? null;
  const sign = direction === 'asc' ? 1 : -1;
  const compare = {
    sales: (a, b) => sign * inOrder(a.sales, b.sales),
    tax: (a, b) => sign * inOrder(a.tax, b.tax),
    refunds: (a, b) => sign * inOrder(a.refunds, b.refunds),
    net: (a, b) => sign * inOrder(a.netTax, b.netTax),
    // A store without a name is last either way.
    name: (a, b) =>
      a.name === null || b.name === null
        ? Number(a.name === null) - Number(b.name === null)
        : sign * a.name.localeCompare(b.name, 'en'),
  } satisfies Record<SellerTaxSort, (a: SellerTaxListRow, b: SellerTaxListRow) => number>;
  return rows
    .filter(({ status }) => view === 'all' || status === view)
    .map((row) => ({
      id: `${row.sellerId}:${row.status}`,
      sellerId: row.sellerId,
      name: names.get(row.sellerId) ?? null,
      status: row.status,
      ...sellerTaxFigures([row]),
    }))
    .filter(
      ({ name, withoutTax }) =>
        (term === null || (name?.toLowerCase().includes(term) ?? false)) &&
        (taxRecord === null || (taxRecord === 'missing') === withoutTax > 0),
    )
    .sort((a, b) => compare[sort](a, b) || (a.id < b.id ? -1 : 1));
}

export const SELLER_TAX_HEADER: readonly string[] = [
  'Seller ID',
  'Seller',
  'Tax status on the orders',
  'From',
  'To',
  'Currency',
  'Sales incl. tax (minor units)',
  'Taxable sales incl. tax (minor units)',
  'Tax-free sales (minor units)',
  'Sales while not registered (minor units)',
  'Sales without saved tax (minor units)',
  'Tax on sales (minor units)',
  'Refunds incl. tax (minor units)',
  'Tax refunded (minor units)',
  'Net tax (minor units)',
  'Orders and refunds',
  'Without saved tax',
];

/** The tax cells of a row without a saved tax, or of a seller that owes none, are empty, not 0. */
export const sellerTaxCells = (
  row: SellerTaxListRow,
  { from, to }: DayRange,
  currency: string,
): DailyExportCell[] => {
  const taxCell = (amount: bigint) =>
    row.known === 'unknown' || row.known === 'not-registered' ? '' : moneyCell(amount);
  return [
    row.sellerId,
    row.name ?? '',
    row.status,
    from,
    to,
    currency,
    moneyCell(row.sales),
    moneyCell(row.taxable),
    moneyCell(row.taxFree),
    moneyCell(row.unregistered),
    moneyCell(row.unrecorded),
    taxCell(row.tax),
    moneyCell(row.refunds),
    taxCell(row.refundedTax),
    taxCell(row.netTax),
    row.documents,
    row.withoutTax,
  ];
};
