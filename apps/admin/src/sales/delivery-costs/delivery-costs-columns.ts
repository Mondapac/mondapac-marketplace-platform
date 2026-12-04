// The columns of the Delivery costs list. Order and Stage are always shown; these are the ones an
// admin can hide, show and reorder. The choice is the admin's own and lives in this browser's storage.

import { cleanColumnIds } from '../columns.ts';

/**
 * The picker's ids are saved in each admin's browser, so they are not renamed; the export
 * endpoint's ids differ for some of them (see `exportColumnIds`), and the relay's `exportColumns`
 * list in `server/bff.ts` holds the export-side ids.
 */
export const OPTIONAL_COLUMNS = [
  'store',
  'customer',
  'paid',
  'delivery',
  'fleet',
  'fleet-price',
  'margin',
  'buyer-paid',
  'fallback',
  'absorbed',
  'fees',
  'net',
  'seller-order',
] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

export const DEFAULT_COLUMNS: readonly OptionalColumn[] = [
  'store',
  'paid',
  'fleet',
  'fleet-price',
  'margin',
  'fallback',
  'net',
];

/** Columns whose cells are money, which end with their header. */
export const MONEY_COLUMNS: readonly OptionalColumn[] = [
  'fleet-price',
  'margin',
  'buyer-paid',
  'absorbed',
  'fees',
  'net',
];

export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OptionalColumn[] =>
  cleanColumnIds(saved, OPTIONAL_COLUMNS, DEFAULT_COLUMNS);

/** The ids the export endpoint reads, where the picker's id is another. */
const EXPORT_IDS: Readonly<Partial<Record<OptionalColumn, string>>> = {
  'fleet-price': 'fleetPrice',
  'buyer-paid': 'buyerPaid',
  'seller-order': 'sellerOrderId',
};

export const exportColumnIds = (columns: readonly OptionalColumn[]): readonly string[] =>
  columns.map((id) => EXPORT_IDS[id] ?? id);

/** The columns that need shipping's key: hidden while the cost figures are not available. */
export const COST_COLUMNS: readonly OptionalColumn[] = [
  'fleet-price',
  'margin',
  'fallback',
  'absorbed',
  'fees',
  'net',
];
