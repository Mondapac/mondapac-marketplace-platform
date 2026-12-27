import type { LastChangedValue } from '@mondapac/ui';

// The payment time limit of card orders (apps/api ordering admin-payment-window.controller.ts).

export const PAYMENT_WINDOW_VIEW_PERMISSION = 'ordering.payment-window.view';
export const PAYMENT_WINDOW_MANAGE_PERMISSION = 'ordering.payment-window.manage';
export const PAYMENT_WINDOW_PATH = 'ordering/admin/payment-window';

export interface PaymentWindow {
  readonly minutes: number;
  /** 0 while never changed. */
  readonly version: number;
  readonly minMinutes: number;
  readonly maxMinutes: number;
  /** Why it was changed last. */
  readonly reason: string | null;
  /** How long the goods of an unpaid order are kept for it; null: not known. */
  readonly stockHoldMinutes: number | null;
  readonly lastChanged: LastChangedValue | null;
}

/** What the two-step code is asked for: these minutes, over the version seen. */
export const paymentWindowProof = (minutes: number, version: number) => ({
  actionKey: 'ordering.payment-window.change',
  subject: `${minutes}:${version}`,
});
