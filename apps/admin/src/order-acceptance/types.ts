// Answers and keys of the Market's Order acceptance routes (apps/api settings module; seller accept
// flow, phase 2). The panel follows what the API answers; it decides nothing.

export const ORDER_ACCEPTANCE_VIEW_PERMISSION = 'settings.order-acceptance.view';
export const ORDER_ACCEPTANCE_MANAGE_PERMISSION = 'settings.order-acceptance.manage';

export const ORDER_ACCEPTANCE_PATH = 'settings/admin/order-acceptance';

export const MODE_CODE = 'order-acceptance-mode';
export const FAST_CODE = 'order-acceptance-fast-minutes';
export const BUSINESS_CODE = 'order-acceptance-business-minutes';
/** The late-acceptance targets inside those (seller health), never longer than their times. */
export const FAST_TARGET_CODE = 'order-acceptance-fast-target-minutes';
export const BUSINESS_TARGET_CODE = 'order-acceptance-business-target-minutes';
export const DAYS_CODE = 'order-acceptance-business-days';
export const OPENS_CODE = 'order-acceptance-opens';
export const CLOSES_CODE = 'order-acceptance-closes';
export const GRACE_CODE = 'order-ready-grace-hours';
export const REMINDER_CODE = 'order-acceptance-reminder-minutes';

export const MODE_VALUES = ['manual', 'automatic'] as const;
/** ISO weekdays, Monday 1 to Sunday 7, in the order the page lists them. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export type NumberCode =
  | typeof FAST_CODE
  | typeof BUSINESS_CODE
  | typeof FAST_TARGET_CODE
  | typeof BUSINESS_TARGET_CODE
  | typeof GRACE_CODE
  | typeof REMINDER_CODE;
export type TargetCode = typeof FAST_TARGET_CODE | typeof BUSINESS_TARGET_CODE;
/** Each target and the acceptance time it may not exceed. */
export const TARGET_TIMES: Readonly<Record<TargetCode, typeof FAST_CODE | typeof BUSINESS_CODE>> = {
  [FAST_TARGET_CODE]: FAST_CODE,
  [BUSINESS_TARGET_CODE]: BUSINESS_CODE,
};
export type TimeCode = typeof OPENS_CODE | typeof CLOSES_CODE;

/** The bounds the API checks; the page checks them first so a typo never leaves the page. */
export const NUMBER_BOUNDS: Readonly<Record<NumberCode, { min: number; max: number }>> = {
  [FAST_CODE]: { min: 5, max: 1440 },
  [BUSINESS_CODE]: { min: 15, max: 2880 },
  [FAST_TARGET_CODE]: { min: 1, max: 1440 },
  [BUSINESS_TARGET_CODE]: { min: 1, max: 2880 },
  [GRACE_CODE]: { min: 1, max: 168 },
  [REMINDER_CODE]: { min: 0, max: 1439 },
};

export const NUMBER_CODES = Object.keys(NUMBER_BOUNDS) as readonly NumberCode[];
export const TIME_CODES: readonly TimeCode[] = [OPENS_CODE, CLOSES_CODE];

export interface OrderAcceptanceSetting {
  readonly code: string;
  readonly value: string;
  /** 0 while the default is in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly updatedAt: string | null;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly review?: { readonly reviewed: boolean; readonly risk: string };
}

export interface OrderAcceptanceAnswer {
  readonly settings: readonly OrderAcceptanceSetting[];
}

const DEFAULTS: Readonly<Record<string, string>> = {
  [MODE_CODE]: 'manual',
  [FAST_CODE]: '30',
  [BUSINESS_CODE]: '120',
  [FAST_TARGET_CODE]: '10',
  [BUSINESS_TARGET_CODE]: '60',
  [DAYS_CODE]: '1,2,3,4,5,6',
  [OPENS_CODE]: '09:00',
  [CLOSES_CODE]: '18:00',
  [GRACE_CODE]: '24',
  [REMINDER_CODE]: '10',
};

/** One row of an answer, or its launch default when the API did not name it. */
export function settingOf(answer: OrderAcceptanceAnswer, code: string): OrderAcceptanceSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: DEFAULTS[code] ?? '',
      version: 0,
      updatedAt: null,
    }
  );
}

/** A whole number typed in the page, within its bounds, as the API stores it; null otherwise. */
export function numberValueOf(code: NumberCode, typed: string): string | null {
  const text = typed.trim();
  if (!/^(0|[1-9][0-9]{0,8})$/.test(text)) return null;
  const value = Number(text);
  const { min, max } = NUMBER_BOUNDS[code];
  return value >= min && value <= max ? text : null;
}

/** A local time as the API stores it (`HH:MM`, 00:00 to 23:59); null otherwise. */
export function timeValueOf(typed: string): string | null {
  const text = typed.trim();
  return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(text) ? text : null;
}

/** The days stored as `1,2,3`, as a set; days outside 1 to 7 are dropped. */
export function daysOf(value: string): ReadonlySet<number> {
  return new Set(
    value
      .split(',')
      .map(Number)
      .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7),
  );
}

/** The days as the API stores them: ascending, comma-separated; null when none is chosen. */
export function daysValueOf(days: ReadonlySet<number>): string | null {
  const list = WEEKDAYS.filter((day) => days.has(day));
  return list.length === 0 ? null : list.join(',');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The row's `review` flag when it is well formed; nothing otherwise (no note is then asked). */
function reviewOf(value: unknown): Pick<OrderAcceptanceSetting, 'review'> | Record<string, never> {
  if (!isRecord(value) || typeof value['reviewed'] !== 'boolean') return {};
  return {
    review: {
      reviewed: value['reviewed'],
      risk: typeof value['risk'] === 'string' ? value['risk'] : '',
    },
  };
}

/** The settings answer checked: rows with a code, a text value and a whole version; else null. */
export function orderAcceptanceAnswerOf(value: unknown): OrderAcceptanceAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows: OrderAcceptanceSetting[] = [];
  for (const row of value['settings'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['code'] !== 'string' ||
      typeof row['value'] !== 'string' ||
      !Number.isInteger(row['version'])
    ) {
      return null;
    }
    rows.push({
      code: row['code'],
      value: row['value'],
      version: row['version'] as number,
      updatedAt: typeof row['updatedAt'] === 'string' ? row['updatedAt'] : null,
      ...reviewOf(row['review']),
    });
  }
  return { settings: rows };
}
