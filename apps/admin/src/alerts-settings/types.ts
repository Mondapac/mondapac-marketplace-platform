// The sound of the panels' alerts (panel sound design, section 9): two settings pages, one row per
// setting as the API stores it.

import {
  listingAnswerOf,
  type ListingAnswer,
  type ListingSetting,
} from '../storefront-listing/types.ts';

export type AlertsAnswer = ListingAnswer;
export type AlertsSetting = ListingSetting;
/** The answer checked, as every plain settings page checks it; null when malformed. */
export const alertsAnswerOf = listingAnswerOf;

export const ORDER_ALERTS_VIEW_PERMISSION = 'settings.order-alerts.view';
export const ORDER_ALERTS_MANAGE_PERMISSION = 'settings.order-alerts.manage';
export const ORDER_ALERTS_HREF = '/settings/order-alerts';
export const ORDER_ALERTS_PATH = 'settings/admin/order-alerts';

export const ADMIN_ALERTS_VIEW_PERMISSION = 'settings.admin-alerts.view';
export const ADMIN_ALERTS_MANAGE_PERMISSION = 'settings.admin-alerts.manage';
export const ADMIN_ALERTS_HREF = '/settings/admin-alerts';
export const ADMIN_ALERTS_PATH = 'settings/admin/admin-alerts';
/** What rings in this panel now; any admin may read it. */
export const ADMIN_ALERTS_IN_FORCE_PATH = 'settings/admin/admin-alerts/in-force';

export const TONE_CODE = 'order-alerts-tone';
export const VOLUME_CODE = 'order-alerts-volume';
export const REPEAT_CODE = 'order-alerts-repeat';
export const FIRST_CODE = 'order-alerts-first-seconds';
export const LATER_CODE = 'order-alerts-later-seconds';
export const SILENCE_CODE = 'order-alerts-silence-minutes';
export const OUTSIDE_CODE = 'order-alerts-outside-hours';
export const SELLER_OFF_CODE = 'order-alerts-seller-off';
export const COUNTER_SCREEN_CODE = 'order-alerts-counter-screen';
export const PHONE_CODE = 'order-alerts-phone-notifications';
export const ORDER_ALERTS_CODES = [
  TONE_CODE,
  VOLUME_CODE,
  REPEAT_CODE,
  FIRST_CODE,
  LATER_CODE,
  SILENCE_CODE,
  OUTSIDE_CODE,
  SELLER_OFF_CODE,
  COUNTER_SCREEN_CODE,
  PHONE_CODE,
] as const;

export const URGENT_CODE = 'admin-alerts-urgent';
export const RINGS_CODE = 'admin-alerts-rings';
export const ADMIN_ALERTS_CODES = [URGENT_CODE, RINGS_CODE] as const;

export const ON = 'on';
export const OFF = 'off';
/** Stored when no alert is urgent. */
export const NO_ALERTS = 'none';

/** The launch values, for a row the API did not name. */
const DEFAULTS: Readonly<Record<string, string>> = {
  [TONE_CODE]: 'rising',
  [VOLUME_CODE]: 'maximum',
  [REPEAT_CODE]: ON,
  [FIRST_CODE]: '10',
  [LATER_CODE]: '30',
  [SILENCE_CODE]: '5',
  [OUTSIDE_CODE]: OFF,
  [SELLER_OFF_CODE]: ON,
  [COUNTER_SCREEN_CODE]: ON,
  [PHONE_CODE]: OFF,
  [URGENT_CODE]: NO_ALERTS,
  [RINGS_CODE]: '3',
};

export const NUMBER_BOUNDS: Readonly<
  Record<string, { readonly min: number; readonly max: number }>
> = {
  [FIRST_CODE]: { min: 5, max: 30 },
  [LATER_CODE]: { min: 5, max: 30 },
  [SILENCE_CODE]: { min: 1, max: 15 },
  [RINGS_CODE]: { min: 1, max: 5 },
};

export function settingOf(answer: AlertsAnswer, code: string): AlertsSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: DEFAULTS[code] ?? '',
      version: 0,
      updatedAt: null,
    }
  );
}

/** The draft's value as the API takes it, or null when it is not allowed. */
export function sentValue(code: string, typed: string): string | null {
  const bounds = NUMBER_BOUNDS[code];
  if (bounds === undefined) return typed;
  const text = typed.trim();
  if (!/^[0-9]{1,3}$/.test(text)) return null;
  const n = Number(text);
  return n >= bounds.min && n <= bounds.max ? String(n) : null;
}

/** The alerts an admin may call urgent, in the order the API keeps them; the first are so at launch. */
export const ALERT_KINDS = [
  'seller-refund-limit-reached',
  'assistant-spend-cap-reached',
  'ai-in-house-rolled-back',
  'language-turned-off',
  'page-schedule-alert',
  'push-delivery-failing',
  'wallet-books-mismatch',
  'cancels-held',
  'payout-account-reported',
  'order-credit-stuck',
  'email-code-cap',
  'system-request-overdue',
  'offer-queue-backlog',
  'price-hold-opened',
  'delivery-fallback-over-cap',
  'seller-review-alert',
  'review-reported',
  'review-held',
  'seller-file-submitted',
  'seller-certificate-submitted',
  'product-revision-submitted',
  'platform-import-finished',
  'slider-alert',
  'campaign-budget-alert',
  'mail-text-changed',
  'commission-change',
  'seller-setting-change',
  'seller-rate-change',
  'law-rule-risk',
  'wallet-limit-changed',
  'connection-changed',
  'mail-delivery-problem',
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

/** The kinds in a stored value; one this panel does not know is left out. */
export function kindsOf(value: string): readonly AlertKind[] {
  const named = new Set(value.split(','));
  return ALERT_KINDS.filter((kind) => named.has(kind));
}

export function withKind(value: string, kind: AlertKind, on: boolean): string {
  const next = ALERT_KINDS.filter((one) => (one === kind ? on : kindsOf(value).includes(one)));
  return next.length === 0 ? NO_ALERTS : next.join(',');
}

/** What rings in this panel (`GET settings/admin/admin-alerts/in-force`). */
export interface AdminAlertsInForce {
  readonly urgent: readonly AlertKind[];
  readonly rings: number;
}

/** The answer checked; null when malformed. */
export function adminAlertsInForceOf(value: unknown): AdminAlertsInForce | null {
  if (typeof value !== 'object' || value === null) return null;
  const { urgent, rings } = value as Record<string, unknown>;
  const { min, max } = NUMBER_BOUNDS[RINGS_CODE]!;
  if (!Array.isArray(urgent) || !Number.isInteger(rings)) return null;
  const times = rings as number;
  return times < min || times > max ? null : { urgent: kindsOf(urgent.join(',')), rings: times };
}
