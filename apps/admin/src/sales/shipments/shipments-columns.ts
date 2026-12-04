// The columns of the Shipments list. Order and Stage are always shown; these are the ones an admin
// can hide, show and reorder. The choice is the admin's own and lives in this browser's storage.

import { cleanColumnIds } from '../columns.ts';

/**
 * The columns of the picker. These ids are saved in each admin's browser, so they are not renamed;
 * the export endpoint's ids differ for some of them (see `exportColumnIds`), and the relay's
 * `exportColumns` list in `server/bff.ts` holds the export-side ids. A new column here needs its
 * export id in both places, and a test in `shipments.spec.tsx` that lists all of them.
 */
export const OPTIONAL_COLUMNS = [
  'store',
  'customer',
  'paid',
  'delivery',
  'carrier',
  'carrier-progress',
  'total',
  'ready',
  'shipped',
  'delivered',
  'fleet',
  'fee',
  'refunded',
  'seller-order',
  'accept-by',
  'collect-by',
  'cancelled',
] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

export const DEFAULT_COLUMNS: readonly OptionalColumn[] = [
  'store',
  'customer',
  'paid',
  'delivery',
  'carrier',
  'total',
];

/** What the Pickups list can show (a pickup has no courier, fleet, fee or carrier progress). */
export const PICKUP_COLUMNS: readonly OptionalColumn[] = [
  'store',
  'customer',
  'paid',
  'ready',
  'collect-by',
  'delivered',
  'cancelled',
  'total',
  'refunded',
  'seller-order',
];
export const PICKUP_DEFAULT_COLUMNS: readonly OptionalColumn[] = [
  'store',
  'customer',
  'ready',
  'collect-by',
  'delivered',
  'total',
];

/** The columns a list can show, and its defaults. */
export const columnsOfScope = (scope: 'courier' | 'pickups') =>
  scope === 'pickups'
    ? { optional: PICKUP_COLUMNS, defaults: PICKUP_DEFAULT_COLUMNS }
    : { optional: OPTIONAL_COLUMNS, defaults: DEFAULT_COLUMNS };

/** Columns whose cells are money, which end with their header. */
export const MONEY_COLUMNS: readonly OptionalColumn[] = ['total', 'fee', 'refunded'];

export const cleanColumns = (
  saved: readonly unknown[] | undefined,
  scope: 'courier' | 'pickups' = 'courier',
): readonly OptionalColumn[] => {
  const { optional, defaults } = columnsOfScope(scope);
  return cleanColumnIds(saved, optional, defaults);
};

/**
 * The ids the export endpoint reads, where the picker's id is another: the delivery fee is
 * `shipping` and the seller order ID is `sellerOrderId` there. The picker's ids stay as they are
 * (they are the ones saved in the admin's browser). Carrier progress is `carrierProgress` there.
 */
const EXPORT_IDS: Readonly<Partial<Record<OptionalColumn, string>>> = {
  fee: 'shipping',
  'seller-order': 'sellerOrderId',
  'carrier-progress': 'carrierProgress',
  'accept-by': 'acceptBy',
  'collect-by': 'collectBy',
  cancelled: 'cancellation',
};

export const exportColumnIds = (columns: readonly OptionalColumn[]): readonly string[] =>
  columns.map((id) => EXPORT_IDS[id] ?? id);

/**
 * The columns a tab never fills: an order awaiting its seller or cancelled before shipping has no
 * carrier, so the table leaves those out there (Reza, UI/UX, PR 1591). The picker and the export
 * keep the admin's own choice.
 */
const NEVER_FILLED: Readonly<Partial<Record<string, readonly OptionalColumn[]>>> = {
  // The courier tabs list parts that have or need a courier: every column can be filled there.
  // A pickup waiting is not handed over or cancelled; a collected one has no collect-by; an
  // uncollected one was cancelled, never handed over.
  'pickup-waiting': ['delivered', 'cancelled'],
  'pickup-collected': ['collect-by', 'cancelled'],
  'pickup-uncollected': ['collect-by', 'delivered'],
};

export const columnsOnTab = (
  columns: readonly OptionalColumn[],
  tab: string,
): readonly OptionalColumn[] => {
  const hidden = NEVER_FILLED[tab];
  return hidden === undefined ? columns : columns.filter((column) => !hidden.includes(column));
};
