import type { Id } from '@mondapac/shared-kernel';
import { moneyCell, type DailyExportCell } from './daily-export';
import {
  breakdownRows,
  courierOf,
  dailyTallies,
  tallyBy,
  type DeliveryGroup,
  type DeliveryRoute,
  type DeliveryTally,
} from './delivery-report';
import type { MarketDay } from './facts';
import type { DayRange } from './period';

// The rows of the delivery cost report's export (PR 1.4): one row per day, courier, state, method
// or store of the range, with the figures of the report and the deliveries left out of them. Money
// in minor units of the Market's currency, named in its own column. Pure: no file format here.

export const DELIVERY_BREAKDOWNS = ['day', 'courier', 'state', 'method', 'store'] as const;
export type DeliveryBreakdown = (typeof DELIVERY_BREAKDOWNS)[number];

export const isDeliveryBreakdown = (value: unknown): value is DeliveryBreakdown =>
  typeof value === 'string' && (DELIVERY_BREAKDOWNS as readonly string[]).includes(value);

const LABELS: Readonly<Record<DeliveryBreakdown, readonly string[]>> = {
  day: ['Day'],
  courier: ['Courier'],
  state: ['State'],
  method: ['Delivery method'],
  store: ['Seller ID', 'Store'],
};

const FIGURES: readonly string[] = [
  'Currency',
  'Deliveries',
  'Deliveries with a confirmed cost',
  'Delivery price (minor units)',
  'Free delivery (minor units)',
  'Refunded (minor units)',
  'Buyers paid (minor units)',
  'Courier price (minor units)',
  'Courier fees (minor units)',
  'Other invoice charges (minor units)',
  'Courier cost (minor units)',
  'Credited to stores by mistake (minor units)',
  'Delivery result (minor units)',
  'Waiting for a courier',
  'Unknown cost',
  'No courier price recorded',
  'Not counted',
  'Billed charges not counted',
  'Billed, not counted (minor units)',
];

export const deliveryExportHeader = (breakdown: DeliveryBreakdown): readonly string[] => [
  ...LABELS[breakdown],
  ...FIGURES,
];

/** The label of a delivery whose state or courier is not known. */
export const UNKNOWN_LABEL = 'Unknown';

const METHOD_LABELS: Readonly<Record<string, string>> = {
  instant: 'Instant',
  same_day: 'Same day',
  scheduled: 'Scheduled',
};

function figureCells(
  { figures, confirmed, notInResult, billedNotCounted }: DeliveryTally,
  currency: string,
): DailyExportCell[] {
  return [
    currency,
    figures.deliveries,
    confirmed,
    moneyCell(figures.price),
    moneyCell(figures.freeDelivery),
    moneyCell(figures.refunded),
    moneyCell(figures.buyersPaid),
    moneyCell(figures.courierPrice),
    moneyCell(figures.fees),
    moneyCell(figures.invoiceOther),
    moneyCell(figures.courierCost),
    moneyCell(figures.creditedByMistake),
    moneyCell(figures.result),
    notInResult.waiting,
    notInResult.unknown,
    notInResult.notRecorded,
    notInResult.notCounted,
    billedNotCounted.charges,
    moneyCell(billedNotCounted.amount),
  ];
}

/** Every Market day of the range, a day with no delivery all zeros. */
export const deliveryDayRows = (
  range: DayRange,
  currency: string,
  groups: readonly DeliveryGroup<MarketDay>[],
): DailyExportCell[][] =>
  dailyTallies(range, groups).map(({ day, tally }) => [day, ...figureCells(tally, currency)]);

const ROUTE_LABELS: Readonly<
  Record<'courier' | 'state' | 'method', (route: DeliveryRoute) => string>
> = {
  courier: (route) => courierOf(route) ?? UNKNOWN_LABEL,
  state: (route) => route.deliveryState ?? UNKNOWN_LABEL,
  method: ({ deliveryMethod: method }) =>
    method === null ? UNKNOWN_LABEL : (METHOD_LABELS[method] ?? method),
};

export const deliveryRouteRows = (
  breakdown: 'courier' | 'state' | 'method',
  currency: string,
  groups: readonly DeliveryGroup<DeliveryRoute>[],
): DailyExportCell[][] =>
  breakdownRows(tallyBy(groups, ROUTE_LABELS[breakdown])).map(({ key, tally }) => [
    key,
    ...figureCells(tally, currency),
  ]);

/** The name of the store row that holds the charges for deliveries the platform does not know. */
export const NO_STORE_LABEL = 'No known delivery';

/**
 * Every store with a delivery in the range, its name still empty ({@link withStoreNames}), then the
 * charges that belong to none (a null key), without a seller id.
 */
export const deliveryStoreRows = (
  currency: string,
  groups: readonly DeliveryGroup<Id<'Seller'> | null>[],
): DailyExportCell[][] =>
  breakdownRows(tallyBy(groups, (seller) => seller)).map(({ key, tally }) => [
    key ?? '',
    key === null ? NO_STORE_LABEL : '',
    ...figureCells(tally, currency),
  ]);

/** The store rows with the names that are known; a store without one keeps an empty name. */
export const withStoreNames = (
  rows: readonly (readonly DailyExportCell[])[],
  names: ReadonlyMap<string, string>,
): DailyExportCell[][] =>
  rows.map(([sellerId = '', name = '', ...rest]) => [
    sellerId,
    names.get(String(sellerId)) ?? name,
    ...rest,
  ]);
