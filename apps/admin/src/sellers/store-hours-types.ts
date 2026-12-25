// The store hours of one seller as an admin reads them (GET sellers/admin/:sellerId/store-hours;
// ADR-0064, seller panel upgrade PR 1.7). Plain module, no 'use client': the seller page (a server
// component) calls these.
export const storeHoursPath = (sellerId: string): string => `sellers/admin/${sellerId}/store-hours`;

export interface OpenPeriod {
  /** Minutes after midnight on the store's clock. */
  readonly startMinute: number;
  readonly lengthMinutes: number;
}
export interface WeeklyPeriod extends OpenPeriod {
  /** ISO weekday, 1 Monday to 7 Sunday. */
  readonly startDay: number;
}
export interface PauseReasonTotal {
  readonly reason: string;
  readonly count: number;
  readonly minutes: number;
}

export interface SellerStoreHours {
  /** The Market's switch: off, nothing here has any effect on orders. */
  readonly enabled: boolean;
  readonly zone: string;
  /** null: the store follows `marketWeek`. */
  readonly week: readonly WeeklyPeriod[] | null;
  readonly marketWeek: readonly WeeklyPeriod[];
  readonly specialDays: readonly {
    readonly date: string;
    /** Empty: closed that day. */
    readonly periods: readonly OpenPeriod[];
    readonly label: string | null;
  }[];
  readonly status: 'open' | 'busy' | 'paused' | 'closed';
  readonly openNow: boolean;
  readonly changesAt: string | null;
  readonly shortStatus: {
    readonly until: string;
    readonly extraMinutes: number | null;
    readonly reason: string | null;
  } | null;
  readonly closedDays: {
    readonly firstDate: string;
    readonly lastDate: string;
    readonly message: string | null;
  } | null;
  readonly pauses: {
    readonly count: number;
    readonly minutes: number;
    /** The part inside opening hours, by today's hours. */
    readonly openMinutes: number;
    readonly reasons: readonly PauseReasonTotal[];
    /** The totals leave some pauses out. */
    readonly more: boolean;
  };
}

/** The reasons a store can give; one the panel does not know yet reads as "Another reason". */
export const PAUSE_REASONS = [
  'too-many-orders',
  'short-staffed',
  'out-of-stock',
  'equipment',
  'other',
] as const;

const STATUSES = ['open', 'busy', 'paused', 'closed'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isPeriod = (value: unknown): value is OpenPeriod & Record<string, unknown> =>
  isRecord(value) &&
  Number.isInteger(value['startMinute']) &&
  Number.isInteger(value['lengthMinutes']);
const isWeek = (value: unknown): value is WeeklyPeriod[] =>
  Array.isArray(value) && value.every((one) => isPeriod(one) && Number.isInteger(one['startDay']));
const isText = (value: unknown): value is string => typeof value === 'string';
const textOrNull = (value: unknown): value is string | null => value === null || isText(value);
const isSpecialDays = (value: unknown): value is SellerStoreHours['specialDays'] =>
  Array.isArray(value) &&
  value.every(
    (day) =>
      isRecord(day) &&
      isText(day['date']) &&
      textOrNull(day['label']) &&
      Array.isArray(day['periods']) &&
      day['periods'].every(isPeriod),
  );
const isShortStatus = (value: unknown): value is SellerStoreHours['shortStatus'] =>
  value === null || (isRecord(value) && isText(value['until']) && textOrNull(value['reason']));
const isClosedDays = (value: unknown): value is SellerStoreHours['closedDays'] =>
  value === null ||
  (isRecord(value) &&
    isText(value['firstDate']) &&
    isText(value['lastDate']) &&
    textOrNull(value['message']));
const isTotal = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && Number.isInteger(value['count']) && Number.isInteger(value['minutes']);
const isPauses = (value: unknown): value is SellerStoreHours['pauses'] =>
  isTotal(value) &&
  Number.isInteger(value['openMinutes']) &&
  typeof value['more'] === 'boolean' &&
  Array.isArray(value['reasons']) &&
  value['reasons'].every((one) => isTotal(one) && isText(one['reason']));

/** The read checked; anything else is treated as unreadable. */
export function storeHoursOf(value: unknown): SellerStoreHours | null {
  if (!isRecord(value)) return null;
  const { enabled, zone, week, marketWeek, specialDays, status, openNow, changesAt } = value;
  const { shortStatus, closedDays, pauses } = value;
  if (
    typeof enabled !== 'boolean' ||
    typeof openNow !== 'boolean' ||
    !isText(zone) ||
    !(week === null || isWeek(week)) ||
    !isWeek(marketWeek) ||
    !isSpecialDays(specialDays) ||
    !textOrNull(changesAt) ||
    !isShortStatus(shortStatus) ||
    !isClosedDays(closedDays) ||
    !isPauses(pauses)
  ) {
    return null;
  }
  const known = STATUSES.find((one) => one === status);
  if (known === undefined) return null;
  return {
    enabled,
    zone,
    week,
    marketWeek,
    specialDays,
    status: known,
    openNow,
    changesAt,
    shortStatus,
    closedDays,
    pauses,
  };
}
