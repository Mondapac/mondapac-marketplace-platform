// What the store is doing now, and closing it for days (apps/api sellers, store-status.controller.ts;
// ADR-0064). Dates are local dates of the store. The panel reads only what this page shows.

import type { DeliveryMethod } from '../../orders/types.ts';

export const STORE_STATUS_PATH = 'sellers/store-status';
export const CLOSING_PATH = 'sellers/store-status/closing';
export const CLOSING_PREVIEW_PATH = 'sellers/store-status/closing/preview';
export const STATUS_END_PATH = 'sellers/store-status/end';
export const STORE_STATUS_MANAGE_PERMISSION = 'sellers.store-status.manage';

/** The longest message to buyers the API takes. */
export const MESSAGE_MAX = 140;

export interface StoreClosing {
  readonly id: string;
  readonly firstDate: string;
  readonly lastDate: string;
  readonly message: string | null;
}

export interface StoreStatusView {
  /** In force (its first date is today or before) or planned. */
  readonly closedDays: StoreClosing | null;
}

export interface OpenOrder {
  readonly reference: string;
  readonly deliveryMethod: DeliveryMethod;
  readonly deliveryWindow: { readonly start: string; readonly end: string } | null;
  readonly accepted: boolean;
  readonly ready: boolean;
}

/** The open orders of the days, and what to send back with the closing. */
export interface ClosingPreview {
  readonly firstDate: string;
  readonly lastDate: string;
  readonly orders: readonly OpenOrder[];
  readonly total: number;
  readonly more: boolean;
  readonly confirmation: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const text = (value: unknown): value is string => typeof value === 'string';
const METHODS: readonly unknown[] = ['pickup', 'instant', 'same_day', 'scheduled'];

/** The answer checked; null when malformed. */
export function storeStatusOf(value: unknown): StoreStatusView | null {
  if (!isRecord(value)) return null;
  const closed = value['closedDays'];
  if (closed === null) return { closedDays: null };
  if (!isRecord(closed)) return null;
  const { id, firstDate, lastDate, message } = closed;
  if (!text(id) || !text(firstDate) || !text(lastDate)) return null;
  if (message !== null && !text(message)) return null;
  return { closedDays: { id, firstDate, lastDate, message } };
}

export function closingPreviewOf(value: unknown): ClosingPreview | null {
  if (!isRecord(value)) return null;
  const whole =
    text(value['firstDate']) &&
    text(value['lastDate']) &&
    text(value['confirmation']) &&
    Number.isInteger(value['total']) &&
    typeof value['more'] === 'boolean' &&
    Array.isArray(value['orders']) &&
    value['orders'].every(
      (one: unknown) =>
        isRecord(one) &&
        text(one['reference']) &&
        METHODS.includes(one['deliveryMethod']) &&
        typeof one['accepted'] === 'boolean' &&
        typeof one['ready'] === 'boolean' &&
        (one['deliveryWindow'] === null ||
          (isRecord(one['deliveryWindow']) &&
            text(one['deliveryWindow']['start']) &&
            text(one['deliveryWindow']['end']))),
    );
  return whole ? (value as unknown as ClosingPreview) : null;
}
