import type { LastChangedValue } from '@mondapac/ui';
// Answers of the admin delivery-settings routes (apps/api delivery-settings.controller.ts).

/** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
export interface DeliveryReview {
  readonly reviewed: boolean;
  readonly risk: string;
}

export const DELIVERY_VIEW_PERMISSION = 'shipping.delivery-settings.view';
export const DELIVERY_MANAGE_PERMISSION = 'shipping.delivery-settings.manage';
export const DELIVERY_SETTINGS_PATH = 'shipping/admin/delivery-settings';

// The limits of the page (apps/api platform/dated-limits): two modules, each with its own routes and keys.
export const DELIVERY_LIMITS_PATH = 'shipping/admin/delivery-limits';
export const DELIVERY_LIMIT_ACTIONS = {
  change: 'shipping.delivery-limit.change',
  cancel: 'shipping.delivery-limit.cancel',
} as const;
export const MINIMUM_ORDER_VIEW_PERMISSION = 'sellers.seller.view';
export const MINIMUM_ORDER_MANAGE_PERMISSION = 'sellers.minimum-order-limit.manage';
export const MINIMUM_ORDER_LIMIT_PATH = 'sellers/admin/minimum-order-limit';
export const MINIMUM_ORDER_LIMIT_ACTIONS = {
  change: 'sellers.minimum-order-limit.change',
  cancel: 'sellers.minimum-order-limit.cancel',
} as const;

export const sellerMethodsPath = (sellerId: string): string =>
  `shipping/admin/sellers/${sellerId}/delivery-methods`;

export const METHODS = ['pickup', 'instant', 'same_day', 'scheduled'] as const;
export type Method = (typeof METHODS)[number];

export type MarginKind = 'none' | 'percent' | 'fixed';

export interface Margin {
  readonly kind: MarginKind;
  /** percent only: hundredths of a percent (1000 is 10 %). */
  readonly basisPoints?: number;
  /** fixed only: minor units of the Market currency. */
  readonly amountMinor?: number;
}

export interface DeliverySettings {
  /** The newest change, from the audit log; null while it was never changed. */
  readonly lastChanged?: LastChangedValue | null;
  readonly enabled: Readonly<Record<Method, boolean>>;
  /** HH:MM, local time. */
  readonly sameDayCutoff: string;
  readonly scheduledDaysAhead: number;
  readonly scheduledWindowMinutes: number;
  readonly margin: Margin;
  /** Round the total up to a multiple of this many minor units; 1 is no rounding. */
  readonly roundingStepMinor: number;
  /** Rises with each save; sent back as `expectedVersion`. 0 while the defaults apply. */
  readonly version: number;
  readonly currency: string;
  /** The Market's zone: the fallback for a seller without one. */
  readonly marketZone: string;
  readonly roundingSteps: readonly number[];
  readonly review?: DeliveryReview;
}

export interface SellerMethods {
  readonly sellerId: string;
  readonly supported: readonly Method[];
  /** What the Market has on. */
  readonly platformEnabled: Readonly<Record<Method, boolean>>;
  readonly review?: DeliveryReview;
}

export const MIN_DAYS = 1;
export const MAX_DAYS = 30;
/** The window lengths the page offers, in minutes (the API takes any multiple of 15 from 30 to 480). */
export const WINDOW_CHOICES = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480] as const;
