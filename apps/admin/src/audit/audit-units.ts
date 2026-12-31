// What a whole number of an audit row counts. The API declares such a field as `integer` and says no
// more, so the unit is written here, by the name of the field. A field not named here is a plain
// count or number ("12", "1,250"). `audit-value.spec.ts` reads the API's own list of fields and
// fails when a name that carries a unit (`...Bps`, `...Minor`, `...Days`) has none here.

export type AuditUnit =
  /** Hundredths of a percent: 1200 is 12.00%. */
  | 'basis-points'
  | 'percent'
  /** Minor units of the Market's currency. */
  | 'minor-units'
  | 'us-cents'
  | 'us-micro-dollars'
  | 'seconds'
  | 'minutes'
  | 'hours'
  | 'days'
  | 'weeks'
  | 'months'
  | 'years'
  | 'bytes'
  /** Minutes after midnight: 720 is 12:00 pm. */
  | 'time-of-day'
  /** The day 20261231. */
  | 'calendar-day'
  /** In a list, ISO weekdays: 1 is Monday. */
  | 'weekdays'
  /** One number of seven bits: bit 0 is Monday. */
  | 'weekday-bits'
  /** ISO weekday, then four digits each of start minute and length in minutes. */
  | 'weekly-hours'
  /** The day 20261231, then four digits each of start minute and length in minutes. */
  | 'special-hours'
  /** The colour 0xRRGGBB. */
  | 'colour'
  /** A year or a number that names something: never "2,026". */
  | 'plain'
  /** The unit follows from another field of the same side (`unitBeside`). */
  | 'beside';

const FIELDS_OF_UNIT: Readonly<Record<AuditUnit, readonly string[]>> = {
  'basis-points': [
    'categoryRatesBps',
    'commissionRateBps',
    'defaultRateBps',
    'deliveryRateBps',
    'differenceBps',
    'effectBps',
    'floorBps',
    'marketRateBps',
    'percentBps',
    'platformSplitBps',
    'rateBps',
    'reductionBps',
    'referrerRateBps',
    'rewardBps',
    'shopRateBps',
    'startingRateBps',
  ],
  percent: ['bandPercent', 'fillPercent'],
  'minor-units': [
    'gstMinor',
    'levelMinor',
    'minimumMinor',
    'pricePer100Minor',
    'roundingStepMinor',
  ],
  'us-cents': ['dailySpendCapUsdCents', 'monthlySpendCapUsdCents'],
  'us-micro-dollars': ['dailySpendCapMicroUsd', 'estimateMicroUsd', 'microUsd', 'spentMicroUsd'],
  seconds: ['lifetimeSeconds'],
  minutes: ['extraMinutes', 'minutes', 'readyPrepMinutes', 'scheduledWindowMinutes'],
  hours: ['noticeHours', 'startHours', 'stopHours'],
  days: [
    'areaDays',
    'categoryDays',
    'differenceDays',
    'goalDays',
    'holdDaysCarrier',
    'holdDaysSellerClick',
    'lastOrderOlderThanDays',
    'lastOrderWithinDays',
    'leadDays',
    'qualifyWithinDays',
    'recentOrdersDays',
    'refereeCouponDays',
    'referrerCouponDays',
    'restDays',
    'retentionDays',
    'reviewDueDays',
    'scheduledDaysAhead',
    'segmentMinDays',
    'waitingPeriodDays',
  ],
  weeks: ['leadWeeks'],
  months: [
    'expiryMonths',
    'keptMonths',
    'months',
    'referrerAmountMonths',
    'referrerRateMonths',
    'shopAmountMonths',
    'shopRateMonths',
  ],
  years: ['minimumAge'],
  bytes: ['byteSize'],
  'time-of-day': [
    'hoursFromMinute',
    'hoursUntilMinute',
    'localMinute',
    'minuteOfDay',
    'sameDayCutoffMinutes',
  ],
  'calendar-day': ['closedDates', 'firstDate', 'lastDate'],
  weekdays: ['days', 'hoursWeekdays'],
  'weekday-bits': ['weekdaysMask'],
  'weekly-hours': ['week'],
  'special-hours': ['specialPeriods'],
  colour: ['backgroundRgb'],
  plain: ['number', 'occasionYear', 'postcode', 'year'],
  beside: ['amount', 'marginValue'],
};

const UNIT_OF_FIELD: ReadonlyMap<string, AuditUnit> = new Map(
  (Object.entries(FIELDS_OF_UNIT) as [AuditUnit, readonly string[]][]).flatMap(([unit, fields]) =>
    fields.map((field): [string, AuditUnit] => [field, unit]),
  ),
);

/** The numbers of the store credit limits, by the `setting` beside them (wallet-limits.ts). */
const WALLET_LIMIT_UNITS: ReadonlyMap<string, AuditUnit> = new Map([
  ['admin-daily-cap', 'minor-units'],
  ['admin-issue-cap', 'minor-units'],
  ['balance-cap', 'minor-units'],
  ['expiring-soon-days', 'days'],
  ['promo-expiry-months', 'months'],
  ['request-expiry-days', 'days'],
  ['spend-confirm-above', 'minor-units'],
]);
export const WALLET_LIMIT_SETTING_IDS: readonly string[] = [...WALLET_LIMIT_UNITS.keys()];

/** Every other field of the entry, by name: a side that lacks the deciding field borrows the other's. */
export type AuditFieldsBeside = Readonly<Record<string, unknown>>;

function unitBeside(field: string, beside: AuditFieldsBeside): AuditUnit | undefined {
  if (field === 'marginValue') {
    const kind = beside['marginKind'];
    if (kind === 'percent') return 'basis-points';
    return kind === 'fixed' ? 'minor-units' : undefined;
  }
  const setting = beside['setting'];
  return typeof setting === 'string' ? WALLET_LIMIT_UNITS.get(setting) : undefined;
}

/** What the number of a field counts; undefined for a plain count. */
export function auditUnitOf(field: string, beside: AuditFieldsBeside = {}): AuditUnit | undefined {
  const unit = UNIT_OF_FIELD.get(field);
  return unit === 'beside' ? unitBeside(field, beside) : unit;
}

/** Whether the table above names the field, for the spec. */
export const hasAuditUnit = (field: string): boolean => UNIT_OF_FIELD.has(field);
