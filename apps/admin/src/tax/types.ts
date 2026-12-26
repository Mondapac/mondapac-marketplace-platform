// Answers of the admin rate version routes (apps/api tax rate-versions.controller.ts). Reading and
// "Try an amount" need `tax.strategy.view`; every change needs the protected `tax.strategy.manage`,
// and scheduling or cancelling a two-step code given for the version's `subject`.

import type { TaxCategory } from '../shared/tax-category-options.ts';

export const TAX_VIEW_PERMISSION = 'tax.strategy.view';
export const TAX_MANAGE_PERMISSION = 'tax.strategy.manage';
export const TAX_RATE_VERSIONS_PATH = 'tax/admin/rate-versions';
export const TAX_RATES_HREF = '/settings/tax/rates';
export const TAX_SCHEDULE_ACTION = 'tax.rate-version.schedule';
export const TAX_CANCEL_ACTION = 'tax.rate-version.cancel';
/** What the API accepts (rates are basis points). */
export const VERSION_NAME_MAX = 80;
export const MAX_RATE_BPS = 5000;
export const REASON_MIN = 10;
export const REASON_MAX = 500;

export interface RateTable {
  readonly categoryRatesBps: Readonly<Record<string, number>>;
  readonly deliveryRateBps: number;
  readonly commissionRateBps: number;
  readonly defaultRateBps: number;
}

export interface Decision {
  readonly at: string;
  readonly by: string | null;
  readonly reason: string;
}

export type VersionState = 'draft' | 'scheduled' | 'in-force' | 'ended' | 'cancelled' | 'retired';

export interface RateVersion {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly state: VersionState;
  readonly startsAt: string | null;
  /** The day of the start in the Market's zone. */
  readonly startsOn: string | null;
  readonly startsNow: boolean;
  /** Made before versions had a start. */
  readonly takenOver: boolean;
  readonly rates: RateTable | null;
  /** The version in force up to its start (a null id: the built-in rates). */
  readonly follows: { readonly versionId: string | null } | null;
  readonly subject: string;
  /** The code of what stops this admin from scheduling the draft; null when nothing does. */
  readonly blockedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly scheduled: Decision | null;
  readonly cancelled: Decision | null;
}

export interface RateVersionList {
  readonly now: string;
  readonly timeZone: string;
  readonly currency: string;
  readonly pricesIncludeTax: boolean;
  readonly usualCommissionBps: number | null;
  readonly categories: readonly TaxCategory[];
  readonly builtIn: RateTable;
  /** Null: the built-in rates are in force. */
  readonly inForceId: string | null;
  readonly versions: readonly RateVersion[];
}

export interface TriedAmount {
  readonly versionId: string | null;
  readonly rateBps: number;
  readonly taxMinor: string;
  readonly netMinor: string;
  readonly grossMinor: string;
  readonly commissionMinor: string;
}

export interface TryAmountAnswer {
  readonly current: TriedAmount;
  readonly chosen: TriedAmount | null;
}
