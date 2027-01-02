// The columns of the Deliveries list. Order and Stage are always shown; these are the ones an
// admin can hide, show and reorder. The choice is the admin's own and lives in this browser's storage.

import { cleanColumnIds } from '../columns.ts';

/**
 * The picker's ids are saved in each admin's browser, so one that changes keeps its old name in
 * `RENAMED`. The export endpoint's ids differ for some of them (see `exportColumnIds`), and the
 * relay's `exportColumns` list in `server/bff.ts` holds the export-side ids.
 */
export const OPTIONAL_COLUMNS = [
  'store',
  'courier',
  'delivery-price',
  'free-delivery',
  'refunded',
  'buyer-paid',
  'courier-cost',
  'result',
  'paid',
  'customer',
  'delivery',
  'state',
  'free-delivery-reason',
  'fleet',
  'fleet-price',
  'margin',
  'fallback',
  'absorbed',
  'courier-price',
  'fees',
  'other-invoice-charges',
  'credited-by-mistake',
  'seller-order',
] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

export const DEFAULT_COLUMNS: readonly OptionalColumn[] = [
  'store',
  'courier',
  'delivery-price',
  'free-delivery',
  'refunded',
  'buyer-paid',
  'courier-cost',
  'result',
];

/** Columns whose cells are money, which end with their header. */
export const MONEY_COLUMNS: readonly OptionalColumn[] = [
  'delivery-price',
  'free-delivery',
  'refunded',
  'buyer-paid',
  'courier-cost',
  'result',
  'fleet-price',
  'margin',
  'absorbed',
  'courier-price',
  'fees',
  'other-invoice-charges',
  'credited-by-mistake',
];

/** Ids of an older version of the list, as browsers still hold them. */
const RENAMED: Readonly<Record<string, OptionalColumn>> = { net: 'result' };

export const cleanColumns = (saved: readonly unknown[] | undefined): readonly OptionalColumn[] =>
  cleanColumnIds(
    saved?.map((id) => (typeof id === 'string' ? (RENAMED[id] ?? id) : id)),
    OPTIONAL_COLUMNS,
    DEFAULT_COLUMNS,
  );

/** The ids the export endpoint reads, where the picker's id is another. */
const EXPORT_IDS: Readonly<Partial<Record<OptionalColumn, string>>> = {
  'delivery-price': 'deliveryPrice',
  'free-delivery': 'freeDelivery',
  'free-delivery-reason': 'freeDeliveryReason',
  'buyer-paid': 'buyerPaid',
  'courier-cost': 'courierCost',
  'courier-price': 'courierPrice',
  'other-invoice-charges': 'otherInvoiceCharges',
  'fleet-price': 'fleetPrice',
  'credited-by-mistake': 'creditedByMistake',
  'seller-order': 'sellerOrderId',
};

/** The file's columns: the reference (always on the page), then the shown ones in their order. */
export const exportColumnIds = (columns: readonly OptionalColumn[]): readonly string[] => [
  'reference',
  ...columns.flatMap((id) => {
    const column = EXPORT_IDS[id] ?? id;
    // An empty cost cell says why, and a price says where it comes from, as the page does.
    if (id === 'courier-cost') return [column, 'costStatus'];
    return id === 'courier-price' ? [column, 'priceSource'] : [column];
  }),
];

/** The columns that need the costs key: hidden while the cost figures are not available. */
export const COST_COLUMNS: readonly OptionalColumn[] = [
  'courier',
  'courier-cost',
  'result',
  'fleet-price',
  'margin',
  'fallback',
  'absorbed',
  'courier-price',
  'fees',
  'other-invoice-charges',
  'credited-by-mistake',
];
